// The on-disk store for chats: .state/sessions/<id>/meta.json. A chat belongs to
// one project, or to none when its session runs outside every project.
// A terminal session needs no stored chat to show: loadChat derives one from its
// record, with the session's id as the chat id. storeChat writes it, under the
// same id, once the user acts on it. Goals attach to it and detach from it; every change is an
// event, so the attached goals are a replay of the events. The dispatches of
// a chat name it in their own meta.json (chat_id), not here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chatDispatches, createDispatch, dispatchDir, dispatchIds, type DispatchView, lockState, readMeta, updateMeta, withGuard } from "./dispatch.ts";
import type { SessionRecord } from "./session-record.ts";
import { readRecord } from "./terminal.ts";
import { sessionsDir } from "./state-dirs.ts";
import { isDir, isFile, now, parseTime, realpath, ValueError } from "./util.ts";

export interface ChatEvent {
  type: "attach" | "detach";
  /** project/goal */
  goal: string;
  /** "user" or a harness name */
  by: string;
  at: string;
}
export interface ChatMeta {
  /** project: null for a session outside every project. */
  chat_id: string; project: string | null; title: string; created_at: string; events: ChatEvent[];
  /** The title the summarizer command gave the chat; null or missing until it gives one. */
  auto_title?: string | null;
  /** "user": a rename set `title`, and automatic titles stop. Missing means "auto". */
  title_source?: "auto" | "user";
  /** The chat's number of finished turns at the last automatic title run (chat-title.ts). */
  auto_title_turns?: number;
  /** The session this one follows up on (acc session new --follows): each agent's first turn gets its logs. Missing: none. */
  follows?: string;
  /** When the chat was archived (acc session archive): it has no tab, and the Sessions page lists it apart. A later turn brings it back (queue-state.ts). Missing: not archived. */
  archived_at?: string;
  /** The end of the snooze (acc session snooze). A turn after snoozed_at ends it early. Missing: not snoozed. */
  snoozed_until?: string;
  /** When the snooze was set. */
  snoozed_at?: string;
}

/** The title to show: `title` after a rename, else the automatic title, else `title`. */
export function displayTitle(m: Pick<ChatMeta, "title" | "auto_title" | "title_source">): string {
  return m.title_source === "user" ? m.title : m.auto_title || m.title;
}

// A chat of a terminal session has the harness's session id, so any id a record can have.
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function chatDir(root: string, id: string): string {
  if (!ID_RE.test(id)) throw new ValueError(`bad session id: ${id}`);
  return path.join(sessionsDir(root), id);
}

const metaPath = (root: string, id: string) => path.join(chatDir(root, id), "meta.json");

function writeChat(root: string, m: ChatMeta): void {
  const target = metaPath(root, m.chat_id);
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  fs.renameSync(tmp, target);
}

function newChat(
  root: string, project: string | null, title: string, created_at: string, events: ChatEvent[], source: "auto" | "user" = "auto",
  id: string = crypto.randomUUID(),
): ChatMeta {
  const m: ChatMeta = { chat_id: id, project, title, created_at, events, auto_title: null, title_source: source };
  fs.mkdirSync(chatDir(root, m.chat_id), { recursive: true });
  writeChat(root, m);
  return m;
}

/** source "user": the title came from the user (acc session new --title), so no automatic titles. */
export function createChat(root: string, project: string, title: string, source: "auto" | "user" = "auto"): ChatMeta {
  return newChat(root, project, title, new Date().toISOString().replace(/\.\d+Z$/, "Z"), [], source);
}

export function readChat(root: string, id: string): ChatMeta | null {
  try {
    return JSON.parse(fs.readFileSync(metaPath(root, id), "utf8"));
  } catch (e) {
    if (e instanceof ValueError) throw e;
    return null;
  }
}

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const SLUG_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const TITLE_MAX = 80;

/** The project of a harness session: the one its goal names, else the one its folder is in; null outside every project. */
export function recordProject(root: string, r: Pick<SessionRecord, "goal" | "cwd">): string | null {
  const projects = path.join(realpath(root), "projects") + path.sep;
  const cwd = realpath(r.cwd);
  const slug = r.goal?.split("/")[0] || (cwd.startsWith(projects) ? cwd.slice(projects.length).split(path.sep)[0] : "");
  return slug && SLUG_RE.test(slug) && isFile(path.join(root, "projects", slug, "PROJECT.md")) ? slug : null;
}

/** The title of a harness session: the agent's own name for it, else its first prompt. Text that starts with "<" is injected, not typed. */
export function recordTitle(r: Pick<SessionRecord, "title" | "first_prompt">): string {
  const line = [r.title, r.first_prompt].filter((t): t is string => !!t && !/^\s*</.test(t))
    .flatMap((t) => t.split(/\r?\n/)).map((l) => l.trim()).find(Boolean);
  return line?.slice(0, TITLE_MAX) || "Terminal session";
}

/** The chat that already resumes a harness session, or null. */
function chatOfSession(root: string, sessionId: string): ChatMeta | null {
  for (const did of dispatchIds(root)) {
    const m = readMeta(root, did);
    const chat = m?.session_id === sessionId && m.chat_id ? readChat(root, m.chat_id) : null;
    if (chat) return chat;
  }
  return null;
}

/** The attach event of a harness session's goal, when it has one in this project. */
function recordEvents(root: string, r: SessionRecord, project: string | null, at: string): ChatEvent[] {
  const [slug, name] = r.goal?.split("/") ?? [];
  if (!r.goal || slug !== project || !SLUG_RE.test(name ?? "") || !isFile(path.join(root, "projects", slug, "goals", `${name}.md`))) return [];
  return [{ type: "attach", goal: r.goal, by: "user", at }];
}

/**
 * A chat and its dispatches, newest activity first. For the id of a harness
 * session that no chat stores, both are derived from its record and nothing is
 * written. An id of a session that another chat resumes gives that chat.
 */
export function loadChat(root: string, id: string): { chat: ChatMeta; views: DispatchView[] } | null {
  if (!ID_RE.test(id)) return null;
  const chat = readChat(root, id) ?? chatOfSession(root, id);
  if (chat) return { chat, views: chatDispatches(root, chat.chat_id) };
  const r = readRecord(root, id);
  if (!r) return null;
  const project = recordProject(root, r);
  const at = r.started_at ?? r.last_activity ?? stamp();
  return {
    chat: { chat_id: id, project, title: recordTitle(r), created_at: at, events: recordEvents(root, r, project, at), auto_title: null, title_source: "auto" },
    views: [{
      id, running: false, failed: false, stale: false, last_at: r.last_activity ?? at, tokens: { input: 0, output: 0, cache_read: 0 }, turns: 0,
      meta: {
        dispatch_id: id, agent: r.agent, model: null, chat_id: id, cwd: r.cwd, session_id: r.session_id, created_at: at,
        ...(r.transcript_path ? { transcript_path: r.transcript_path } : {}),
      },
    }],
  };
}

/**
 * The stored chat of an id. A harness session with no chat gets one now, with
 * the same id, so that links to it stay valid. Null when the id names nothing.
 */
export function storeChat(root: string, id: string): ChatMeta | null {
  if (!ID_RE.test(id)) return null;
  const have = () => readChat(root, id) ?? chatOfSession(root, id);
  const found = have();
  if (found) return found;
  const r = readRecord(root, id);
  if (!r) return null;
  const base = sessionsDir(root);
  fs.mkdirSync(base, { recursive: true });
  // Under a guard and checked again inside it, so that two commands never store it twice.
  return withGuard(base, "the session store", () => {
    const again = have();
    if (again) return again;
    // The record's own times: storing a session is not activity in it.
    const at = r.started_at ?? r.last_activity ?? stamp();
    const project = recordProject(root, r);
    const chat = newChat(root, project, recordTitle(r), at, recordEvents(root, r, project, at), "auto", id);
    createDispatch(root, {
      dispatch_id: crypto.randomUUID(), agent: r.agent, model: null, chat_id: id, cwd: r.cwd,
      session_id: r.session_id, created_at: r.last_activity ?? at, adopted_at: stamp(),
      ...(r.transcript_path ? { transcript_path: r.transcript_path } : {}),
    });
    return chat;
  }, "store.guard");
}

/** Read, change, and write the chat as one step across processes. */
export function updateChat(root: string, id: string, fn: (m: ChatMeta) => void): ChatMeta {
  return withGuard(chatDir(root, id), `session ${id}`, () => {
    const m = readChat(root, id);
    if (!m) throw new ValueError(`no session ${id}`);
    fn(m);
    writeChat(root, m);
    return m;
  }, "chat.guard");
}

/** The goals now attached, oldest attach first. A re-attach moves a goal to the end. */
export function attachedGoals(m: ChatMeta): { goal: string; by: string; at: string }[] {
  const now = new Map<string, { goal: string; by: string; at: string }>();
  for (const e of m.events) {
    now.delete(e.goal);
    if (e.type === "attach") now.set(e.goal, { goal: e.goal, by: e.by, at: e.at });
  }
  return [...now.values()];
}

const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Delete the chat, all its dispatches, and their session records, under the
 * chat's guard. Returns false, and deletes nothing, when a turn runs in one
 * of its dispatches. Each dispatch's turn.guard is held too, the guard that
 * takeLock holds, so no turn can start between the check and the delete.
 */
export function deleteChat(root: string, id: string): boolean {
  const dir = chatDir(root, id);
  return withGuard(dir, `session ${id}`, () => {
    const ids = chatDispatches(root, id).map((v) => v.id);
    const holdAll = (rest: string[], fn: () => boolean): boolean => rest.length === 0 ? fn()
      : withGuard(dispatchDir(root, rest[0]), `dispatch ${rest[0]}`, () => holdAll(rest.slice(1), fn));
    return holdAll(ids, () => {
      if (ids.some((d) => lockState(root, d) === "running")) return false;
      // The hook's records of the dispatches' sessions (.state/harness-sessions/<session_id>.json):
      // left alone, the status page lists them as ended sessions. A Claude
      // session's id is its dispatch id; a Codex thread's id is in the meta.
      const sessionIds = new Set<string>();
      for (const d of ids) {
        sessionIds.add(d);
        const sid = readMeta(root, d)?.session_id;
        if (sid && SESSION_ID_RE.test(sid)) sessionIds.add(sid);
      }
      // The harness's own transcript stays: the session can still be resumed.
      for (const sid of sessionIds) {
        for (const f of [["harness-sessions", `${sid}.json`], ["session-context", `${sid}.txt`], ["session-summaries", `${sid}.json`]]) {
          fs.rmSync(path.join(root, ".state", ...f), { force: true });
        }
      }
      // The dispatches before the chat: a dispatch must never name a chat that is gone.
      for (const d of ids) fs.rmSync(dispatchDir(root, d), { recursive: true, force: true });
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    });
  }, "chat.guard");
}

/** The time of the chat's newest event, else of its creation, in seconds; null when no time reads. */
function lastActivity(m: ChatMeta): number | null {
  const times = (m.events ?? []).map((e) => parseTime(e.at)).filter((t): t is number => t !== null);
  return times.length ? Math.max(...times) : parseTime(m.created_at);
}

/**
 * Delete each chat that has no dispatch and no activity in the last `days`
 * days. Run it after pruneDispatches: a chat whose dispatches it removed
 * then goes too. A chat with a dispatch always stays.
 */
export function pruneChats(root: string, days: number): void {
  const cutoff = now() - days * 86400;
  const old = (m: ChatMeta | null) => {
    const t = m ? lastActivity(m) : null;
    return t !== null && t < cutoff;
  };
  const inUse = new Set(dispatchIds(root).map((id) => readMeta(root, id)?.chat_id).filter(Boolean));
  for (const m of listChats(root)) {
    if (inUse.has(m.chat_id) || !old(m)) continue;
    const dir = chatDir(root, m.chat_id);
    withGuard(dir, `session ${m.chat_id}`, () => {
      // Check again under the guard: a send may have created a dispatch meanwhile.
      if (chatDispatches(root, m.chat_id).length || !old(readChat(root, m.chat_id))) return;
      fs.rmSync(dir, { recursive: true, force: true });
    }, "chat.guard");
  }
}

export function listChats(root: string): ChatMeta[] {
  const base = sessionsDir(root);
  if (!isDir(base)) return [];
  return fs.readdirSync(base)
    .filter((n) => ID_RE.test(n))
    .map((n) => readChat(root, n))
    .filter((m): m is ChatMeta => m !== null)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}

/**
 * Give every dispatch that has a goal and no chat a chat: one chat per goal.
 * Returns the number of chats created. A second run finds nothing to do.
 * Commands call this at start, so it runs under a guard and reads the metas
 * inside it: a second process then finds nothing left to do.
 */
export function migrateDispatches(root: string): number {
  const base = sessionsDir(root);
  fs.mkdirSync(base, { recursive: true });
  return withGuard(base, "the dispatch migration", () => {
    const groups = new Map<string, { id: string; created_at: string }[]>();
    for (const id of dispatchIds(root)) {
      const meta = readMeta(root, id);
      if (!meta || !meta.goal || meta.chat_id) continue;
      groups.set(meta.goal, [...(groups.get(meta.goal) ?? []), { id, created_at: meta.created_at }]);
    }
    for (const [goal, members] of groups) {
      const first = members.map((d) => d.created_at).sort()[0];
      const [project, slug] = goal.split("/");
      const chat = newChat(root, project, slug, first, [{ type: "attach", goal, by: "user", at: first }]);
      // The runner writes session_id to the same file, so update under the dispatch's meta guard.
      for (const { id } of members) updateMeta(root, id, (meta) => ({ ...meta, chat_id: chat.chat_id }));
    }
    return groups.size;
  }, "migrate.guard");
}
