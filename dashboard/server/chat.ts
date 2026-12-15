// The on-disk store for chats: .state/chat/<id>/meta.json. A chat belongs to
// one project. Tasks attach to it and detach from it; every change is an
// event, so the attached tasks are a replay of the events. The dispatches of
// a chat name it in their own meta.json (chat_id), not here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dispatchIds, readMeta, updateMeta, withGuard } from "./dispatch.ts";
import { isDir, ValueError } from "./util.ts";

export interface ChatEvent {
  type: "attach" | "detach";
  /** project/task */
  task: string;
  /** "user" or a harness name */
  by: string;
  at: string;
}
export interface ChatMeta {
  chat_id: string; project: string; title: string; created_at: string; events: ChatEvent[];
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

function newChat(root: string, project: string, title: string, created_at: string, events: ChatEvent[]): ChatMeta {
  const m: ChatMeta = { chat_id: crypto.randomUUID(), project, title, created_at, events };
  fs.mkdirSync(chatDir(root, m.chat_id), { recursive: true });
  writeChat(root, m);
  return m;
}

export function createChat(root: string, project: string, title: string): ChatMeta {
  return newChat(root, project, title, new Date().toISOString().replace(/\.\d+Z$/, "Z"), []);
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
    if (!m) throw new ValueError(`no chat: ${id}`);
    fn(m);
    writeChat(root, m);
    return m;
  }, "chat.guard");
}

/** The tasks now attached, oldest attach first. A re-attach moves a task to the end. */
export function attachedTasks(m: ChatMeta): { task: string; by: string; at: string }[] {
  const now = new Map<string, { task: string; by: string; at: string }>();
  for (const e of m.events) {
    now.delete(e.task);
    if (e.type === "attach") now.set(e.task, { task: e.task, by: e.by, at: e.at });
  }
  return [...now.values()];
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
 * Give every dispatch that has a task and no chat a chat: one chat per task.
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
      if (!meta || !meta.task || meta.chat_id) continue;
      groups.set(meta.task, [...(groups.get(meta.task) ?? []), { id, created_at: meta.created_at }]);
    }
    for (const [task, members] of groups) {
      const first = members.map((d) => d.created_at).sort()[0];
      const [project, slug] = task.split("/");
      const chat = newChat(root, project, slug, first, [{ type: "attach", task, by: "user", at: first }]);
      // The runner writes session_id to the same file, so update under the dispatch's meta guard.
      for (const { id } of members) updateMeta(root, id, (meta) => ({ ...meta, chat_id: chat.chat_id }));
    }
    return groups.size;
  }, "migrate.guard");
}
