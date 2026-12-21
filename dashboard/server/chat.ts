// The on-disk store for chats: .state/chat/<id>/meta.json. A chat belongs to
// one project. Goals attach to it and detach from it; every change is an
// event, so the attached goals are a replay of the events. The dispatches of
// a chat name it in their own meta.json (chat_id), not here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chatDispatches, dispatchDir, dispatchIds, lockState, readMeta, updateMeta, withGuard } from "./dispatch.ts";
import { isDir, now, parseTime, ValueError } from "./util.ts";

export interface ChatEvent {
  type: "attach" | "detach";
  /** project/goal */
  goal: string;
  /** "user" or a harness name */
  by: string;
  at: string;
}
export interface ChatMeta {
  chat_id: string; project: string; title: string; created_at: string; events: ChatEvent[];
  /** The title the summarizer command gave the chat; null or missing until it gives one. */
  auto_title?: string | null;
  /** "user": a rename set `title`, and automatic titles stop. Missing means "auto". */
  title_source?: "auto" | "user";
  /** The chat's number of finished turns at the last automatic title run (chat-title.ts). */
  auto_title_turns?: number;
  /** When the chat was archived (acc chat archive): it has no tab, and the Chats page lists it apart. Missing: not archived. */
  archived_at?: string;
}

/** The title to show: `title` after a rename, else the automatic title, else `title`. */
export function displayTitle(m: Pick<ChatMeta, "title" | "auto_title" | "title_source">): string {
  return m.title_source === "user" ? m.title : m.auto_title || m.title;
}

const ID_RE = /^[0-9a-f-]{36}$/;

export function chatDir(root: string, id: string): string {
  if (!ID_RE.test(id)) throw new ValueError(`bad chat id: ${id}`);
  return path.join(root, ".state", "chat", id);
}

const metaPath = (root: string, id: string) => path.join(chatDir(root, id), "meta.json");

function writeChat(root: string, m: ChatMeta): void {
  const target = metaPath(root, m.chat_id);
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  fs.renameSync(tmp, target);
}

function newChat(
  root: string, project: string, title: string, created_at: string, events: ChatEvent[], source: "auto" | "user" = "auto",
): ChatMeta {
  const m: ChatMeta = { chat_id: crypto.randomUUID(), project, title, created_at, events, auto_title: null, title_source: source };
  fs.mkdirSync(chatDir(root, m.chat_id), { recursive: true });
  writeChat(root, m);
  return m;
}

/** source "user": the title came from the user (acc chat new --title), so no automatic titles. */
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

/** Read, change, and write the chat as one step across processes. */
export function updateChat(root: string, id: string, fn: (m: ChatMeta) => void): ChatMeta {
  return withGuard(chatDir(root, id), `chat ${id}`, () => {
    const m = readChat(root, id);
    if (!m) throw new ValueError(`no chat ${id}`);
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
  return withGuard(dir, `chat ${id}`, () => {
    const ids = chatDispatches(root, id).map((v) => v.id);
    const holdAll = (rest: string[], fn: () => boolean): boolean => rest.length === 0 ? fn()
      : withGuard(dispatchDir(root, rest[0]), `dispatch ${rest[0]}`, () => holdAll(rest.slice(1), fn));
    return holdAll(ids, () => {
      if (ids.some((d) => lockState(root, d) === "running")) return false;
      // The hook's records of the dispatches' sessions (.state/sessions/<session_id>.json):
      // left alone, the status page lists them as ended sessions. A Claude
      // session's id is its dispatch id; a Codex thread's id is in the meta.
      const sessionIds = new Set<string>();
      for (const d of ids) {
        sessionIds.add(d);
        const sid = readMeta(root, d)?.session_id;
        if (sid && SESSION_ID_RE.test(sid)) sessionIds.add(sid);
      }
      for (const sid of sessionIds) fs.rmSync(path.join(root, ".state", "sessions", `${sid}.json`), { force: true });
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
    withGuard(dir, `chat ${m.chat_id}`, () => {
      // Check again under the guard: a send may have created a dispatch meanwhile.
      if (chatDispatches(root, m.chat_id).length || !old(readChat(root, m.chat_id))) return;
      fs.rmSync(dir, { recursive: true, force: true });
    }, "chat.guard");
  }
}

export function listChats(root: string): ChatMeta[] {
  const base = path.join(root, ".state", "chat");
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
  const base = path.join(root, ".state", "chat");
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
