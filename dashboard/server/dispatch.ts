// The on-disk store for one dispatched chat: .state/dispatch/<id>/ holds
// meta.json, turns.jsonl (one ChatItem per line), turn.lock (present while a
// turn runs), and isolated (present while the session gets no notes).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startsTurn, type ChatItem, type Tokens } from "./dispatch-types.ts";
import { isDir, iso, mtime, now, parseTime, ValueError } from "./util.ts";

export interface DispatchMeta {
  dispatch_id: string; agent: string; model: string | null; cwd: string;
  // project/goal. Missing on a dispatch that belongs to a chat only.
  goal?: string;
  chat_id?: string;
  session_id: string | null; created_at: string;
  // True: the turns of this dispatch get no notes about other sessions. Missing means false.
  // The `isolated` file holds this switch; only old folders have it in meta.json.
  // Views and the status page report the result of isIsolated here.
  isolated?: boolean;
  // Set when the chat adopted a session that started in a terminal (acc session adopt):
  // the session exists already, so the first turn of the chat resumes it.
  adopted_at?: string;
  // When the page took the session over from its terminal (Take over here). A
  // terminal record from before this time no longer says the state.
  taken_at?: string;
  // The harness transcript of that session, for its earlier turns (chat-transcript.ts).
  transcript_path?: string;
  // The model of the newest turn, as the harness reports it while the turn runs.
  // `at` is the time of that turn's user item. turn_end records it for good.
  turn_model?: { at: string; model: string };
}
export interface Lock { pid: number; started: string; at: string }
export interface DispatchView {
  id: string; meta: DispatchMeta; running: boolean; failed: boolean; stale: boolean; last_at: string; tokens: Tokens;
  /** Finished turns: one turn_end or stopped item each. */
  turns: number;
  /** When the newest finished turn ended; null before one did. */
  last_end_at: string | null;
  /** When the newest user message went in: the start of the turn that runs. Null without one. */
  turn_at: string | null;
  /** The agent asked a question (a question item) and no message came after it. */
  asks: boolean;
}

export const STALE_TURN_ERROR = "The turn stopped without finishing";

// A lock file that exists but cannot be parsed is a writer in mid-write for
// this long; after that it is a damaged lock.
const PARTIAL_LOCK_SECONDS = 5;

const ID_RE = /^[0-9a-f-]{36}$/;

export function dispatchDir(root: string, id: string): string {
  if (!ID_RE.test(id)) throw new ValueError(`bad dispatch id: ${id}`);
  return path.join(root, ".state", "dispatch", id);
}

const file = (root: string, id: string, name: string) => path.join(dispatchDir(root, id), name);

export function createDispatch(root: string, meta: DispatchMeta): void {
  fs.mkdirSync(dispatchDir(root, meta.dispatch_id), { recursive: true });
  writeMeta(root, meta);
}

export function readMeta(root: string, id: string): DispatchMeta | null {
  try {
    return JSON.parse(fs.readFileSync(file(root, id, "meta.json"), "utf8"));
  } catch (e) {
    if (e instanceof ValueError) throw e;
    return null;
  }
}

export function writeMeta(root: string, meta: DispatchMeta): void {
  const target = file(root, meta.dispatch_id, "meta.json");
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2) + "\n");
  fs.renameSync(tmp, target);
}

/**
 * Read meta.json, change it, and write it back under meta.guard, so that two
 * writers (the runner, the chat migration) never lose each other's change.
 * Does nothing when the dispatch has no meta.json.
 */
export function updateMeta(root: string, id: string, fn: (m: DispatchMeta) => DispatchMeta): void {
  withGuard(dispatchDir(root, id), `meta of dispatch ${id}`, () => {
    const m = readMeta(root, id);
    if (m) writeMeta(root, fn(m));
  }, "meta.guard");
}

/**
 * True when the turns of the dispatch get no notes. The switch is its own
 * file, so that `acc dispatch --isolate` and the runner, which writes the
 * Codex thread id to meta.json, never write the same file.
 */
export function isIsolated(root: string, id: string, meta: DispatchMeta): boolean {
  return fs.existsSync(file(root, id, "isolated")) || meta.isolated === true;
}

export function setIsolated(root: string, id: string, on: boolean): void {
  const p = file(root, id, "isolated");
  if (on) {
    fs.writeFileSync(p, "");
    return;
  }
  fs.rmSync(p, { force: true });
  // An old folder keeps the switch in meta.json. Clearing it there can race
  // with the runner, but only once per old folder.
  updateMeta(root, id, (meta) => {
    if (!("isolated" in meta)) return meta;
    const { isolated: _, ...rest } = meta;
    return rest;
  });
}

export function appendItems(root: string, id: string, items: ChatItem[]): void {
  if (!items.length) return;
  const p = file(root, id, "turns.jsonl");
  const text = items.map((i) => JSON.stringify(i) + "\n").join("");
  // A writer that died in mid-write leaves a last line without a newline.
  // Start on a new line, so that only the torn line is lost.
  fs.appendFileSync(p, endsTorn(p) ? "\n" + text : text);
}

/** True when the file is not empty and does not end with a newline. */
function endsTorn(p: string): boolean {
  let fd: number;
  try {
    fd = fs.openSync(p, "r");
  } catch (e: any) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    fs.closeSync(fd);
  }
}

/** The stored items; none for an id that no dispatch can have (a chat derived from a harness session, whose id can have any form). */
export function readItems(root: string, id: string): ChatItem[] {
  if (!ID_RE.test(id)) return [];
  let text: string;
  try {
    text = fs.readFileSync(file(root, id, "turns.jsonl"), "utf8");
  } catch {
    return [];
  }
  const items: ChatItem[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === "object" && typeof v.type === "string") items.push(v);
    } catch {
      // a torn or damaged line: skip it
    }
  }
  return items;
}

/** The process start time, in the form session records store; null when the process is gone. */
export function processStart(pid: number): string | null {
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const out = r.stdout.replace(/\s+$/, "");
  return out === "" ? null : out;
}

export function readLock(root: string, id: string): Lock | null {
  try {
    const v = JSON.parse(fs.readFileSync(file(root, id, "turn.lock"), "utf8"));
    return v && typeof v.pid === "number" ? v : null;
  } catch (e) {
    if (e instanceof ValueError) throw e;
    return null;
  }
}

/** True when a process with this pid exists, even one that this user cannot signal. */
function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e.code === "EPERM";
  }
}

export function lockState(root: string, id: string): "free" | "running" | "stale" {
  const p = file(root, id, "turn.lock");
  const at = mtime(p);
  if (at === null) return "free";
  const lock = readLock(root, id);
  if (!lock) return now() - at < PARTIAL_LOCK_SECONDS ? "running" : "stale";
  const started = processStart(lock.pid);
  // ps can fail for a short time. A pid that still exists then counts as the
  // runner: a false "stale" would start a second turn on the same session.
  if (started === null) return pidExists(lock.pid) ? "running" : "stale";
  return started === lock.started ? "running" : "stale";
}

/** The lock content for pid. Throws when ps gives no start time, after one retry. */
function lockText(pid: number): string {
  const started = processStart(pid) ?? processStart(pid);
  if (started === null) throw new Error(`cannot read the start time of process ${pid}`);
  const lock: Lock = { pid, started, at: iso(now()) as string };
  return JSON.stringify(lock);
}

const GUARD_WAIT_SECONDS = 3;
const GUARD_BREAK_SECONDS = 5;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Run fn while holding turn.guard, so that checking a lock and then changing
 * it is one step across processes. A guard older than GUARD_BREAK_SECONDS
 * belongs to a holder that died, and the next caller may break it.
 */
export function withGuard<T>(dir: string, what: string, fn: () => T, name = "turn.guard"): T {
  const g = path.join(dir, name);
  const deadline = now() + GUARD_WAIT_SECONDS;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(g, "wx"));
      break;
    } catch (e: any) {
      // The folder is gone: a delete or a prune removed it meanwhile.
      if (e.code === "ENOENT") throw new ValueError(`no ${what}`);
      if (e.code !== "EEXIST") throw e;
      const at = mtime(g);
      if (at !== null && now() - at > GUARD_BREAK_SECONDS) fs.rmSync(g, { force: true });
      else if (now() > deadline) throw new Error(`the guard for ${what} stays held`);
      else sleepSync(5);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(g, { force: true });
  }
}

/**
 * Take the turn lock. False when a turn is running. A stale lock is replaced.
 * Throws, and takes nothing, when ps gives no start time for pid.
 */
export function takeLock(root: string, id: string, pid: number): boolean {
  const p = file(root, id, "turn.lock");
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = fs.openSync(p, "wx");
        try {
          fs.writeSync(fd, lockText(pid));
        } catch (e) {
          fs.closeSync(fd);
          fs.rmSync(p, { force: true });
          throw e;
        }
        fs.closeSync(fd);
        return true;
      } catch (e: any) {
        if (e.code !== "EEXIST") throw e;
        if (lockState(root, id) !== "stale") return false;
        fs.rmSync(p, { force: true });
      }
    }
    return false;
  });
}

/** Replace the lock content, for example to name the harness pid after the spawn. */
export function writeLock(root: string, id: string, pid: number): void {
  const p = file(root, id, "turn.lock");
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, lockText(pid));
  fs.renameSync(tmp, p);
}

export function releaseLock(root: string, id: string, pid: number): void {
  if (readLock(root, id)?.pid === pid) fs.rmSync(file(root, id, "turn.lock"), { force: true });
}

/** End a turn whose runner died: record the failure and remove the lock. True if it did. */
export function closeStale(root: string, id: string): boolean {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    if (lockState(root, id) !== "stale") return false;
    appendItems(root, id, [{
      type: "turn_end", at: iso(now()) as string, ok: false, exit_code: null, tokens: null, error: STALE_TURN_ERROR,
    }]);
    unmarkQueue(root, id);
    fs.rmSync(file(root, id, "turn.lock"), { force: true });
    return true;
  });
}

export function viewDispatch(root: string, id: string): DispatchView | null {
  const raw = readMeta(root, id);
  if (!raw) return null;
  const meta = { ...raw, isolated: isIsolated(root, id, raw) };
  const state = lockState(root, id);
  const items = readItems(root, id);
  const ends = items.filter((i): i is Extract<ChatItem, { type: "turn_end" }> => i.type === "turn_end");
  const finished = items.filter((i): i is Extract<ChatItem, { type: "turn_end" | "stopped" }> =>
    i.type === "turn_end" || i.type === "stopped");
  const tokens: Tokens = { input: 0, output: 0, cache_read: 0 };
  for (const e of ends) {
    if (!e.tokens) continue;
    tokens.input += e.tokens.input;
    tokens.output += e.tokens.output;
    tokens.cache_read += e.tokens.cache_read;
  }
  const times = [
    mtime(file(root, id, "turns.jsonl")), mtime(file(root, id, "turn.lock")), parseTime(meta.created_at),
  ].filter((t): t is number => t !== null);
  return {
    id, meta,
    running: state === "running",
    failed: state !== "running" && (state === "stale" || ends[ends.length - 1]?.ok === false),
    stale: state === "stale",
    last_at: iso(Math.max(...times, 0)) as string,
    tokens,
    turns: finished.length,
    last_end_at: finished.length ? finished[finished.length - 1].at : null,
    turn_at: items.findLast(startsTurn)?.at ?? null,
    asks: state !== "running" && items.findLast((i) => i.type === "user" || i.type === "question")?.type === "question",
  };
}

export function dispatchIds(root: string): string[] {
  const base = path.join(root, ".state", "dispatch");
  if (!isDir(base)) return [];
  return fs.readdirSync(base).filter((n) => ID_RE.test(n));
}

const newestFirst = (views: DispatchView[]) =>
  views.sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0));

export function listDispatches(root: string): DispatchView[] {
  return newestFirst(dispatchIds(root).map((id) => viewDispatch(root, id)).filter((v): v is DispatchView => v !== null));
}

/** The dispatches of one goal, newest activity first. Reads only meta.json of the other goals' dispatches. */
export function goalDispatches(root: string, goal: string): DispatchView[] {
  if (!goal) return [];
  return newestFirst(dispatchIds(root)
    .filter((id) => readMeta(root, id)?.goal === goal)
    .map((id) => viewDispatch(root, id))
    .filter((v): v is DispatchView => v !== null));
}

/** The dispatches of one chat, newest activity first. */
export function chatDispatches(root: string, chatId: string): DispatchView[] {
  return newestFirst(dispatchIds(root)
    .filter((id) => readMeta(root, id)?.chat_id === chatId)
    .map((id) => viewDispatch(root, id))
    .filter((v): v is DispatchView => v !== null));
}

export function pruneDispatches(root: string, days: number): void {
  const cutoff = iso(now() - days * 86400) as string;
  for (const v of listDispatches(root)) {
    if (!v.running && v.last_at < cutoff) fs.rmSync(dispatchDir(root, v.id), { recursive: true, force: true });
  }
}

// --- The queue ---------------------------------------------------------------
// A message sent while a turn runs waits in queue.jsonl, one JSON line each.
// When the turn ends, the runner takes every queued message and runs them as
// the next turn (finishTurn). Both sides decide under the dispatch's guard,
// so a message is never queued just after the runner found the queue empty.
//
// A message for a harness that takes one during a turn is marked (now). The runner
// gives it to the harness (takeNow, sent), and removes it when the agent has it
// (removeReceived). Until then you can take it back (takeBack), and it waits for the
// next turn. One that the agent never got stays in the queue too, so it is not lost.
export interface QueuedMessage {
  qid: string; message: string; model: string | null; at: string;
  /** The agent gets it during the running turn. */
  now?: true;
  /** The runner gave it to the harness; the agent does not have it yet. */
  sent?: true;
  /** You want it back from the harness (takeBack). */
  back?: true;
}

function readQueueFile(root: string, id: string): QueuedMessage[] {
  if (!ID_RE.test(id)) return [];
  let text: string;
  try {
    text = fs.readFileSync(file(root, id, "queue.jsonl"), "utf8");
  } catch {
    return [];
  }
  const out: QueuedMessage[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const q = JSON.parse(line);
      if (typeof q?.qid === "string" && typeof q?.message === "string") {
        out.push({ qid: q.qid, message: q.message, model: typeof q.model === "string" ? q.model : null, at: String(q.at ?? ""),
          ...(q.now === true ? { now: true } : {}), ...(q.sent === true ? { sent: true } : {}), ...(q.back === true ? { back: true } : {}) });
      }
    } catch {
      // a torn line: skip it
    }
  }
  return out;
}

function writeQueueFile(root: string, id: string, queue: QueuedMessage[]): void {
  const p = file(root, id, "queue.jsonl");
  if (!queue.length) return fs.rmSync(p, { force: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, queue.map((q) => JSON.stringify(q)).join("\n") + "\n");
  fs.renameSync(tmp, p);
}

/** The queued messages, oldest first. */
export function readQueue(root: string, id: string): QueuedMessage[] {
  return readQueueFile(root, id);
}

/**
 * Queues the message when a turn runs and returns it; returns null, and
 * queues nothing, when no turn runs (the caller starts a turn instead).
 */
export function enqueueIfRunning(root: string, id: string, message: string, model: string | null, qid: string, at: string, now = false): QueuedMessage | null {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    if (lockState(root, id) !== "running") return null;
    const q: QueuedMessage = { qid, message, model, at, ...(now ? { now: true } : {}) };
    writeQueueFile(root, id, [...readQueueFile(root, id), q]);
    return q;
  });
}

/**
 * The marked messages that the harness does not have yet, oldest first. Marks them as sent.
 * model: the model of the running turn. A message that names another one waits for the next turn.
 */
export function takeNow(root: string, id: string, model: string | null): QueuedMessage[] {
  const isNew = (q: QueuedMessage) => q.now && !q.sent;
  if (!readQueueFile(root, id).some(isNew)) return []; // the usual case, without the guard
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = readQueueFile(root, id);
    const out: QueuedMessage[] = [];
    for (const q of queue.filter(isNew)) {
      if (q.model && q.model !== model) {
        delete q.now;
      } else {
        q.sent = true;
        out.push(q);
      }
    }
    writeQueueFile(root, id, queue);
    return out;
  });
}

/**
 * Gives the marked messages to the agent of the running turn, oldest first: they go into
 * the log and out of the queue in one step. For a harness whose hook asks for them.
 * sessionId: the harness session that asks. Another one, such as a Codex that the agent
 * started in its shell, gets nothing.
 */
export function handOver(root: string, id: string, sessionId: string, at: string): string[] {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    if (lockState(root, id) !== "running" || readMeta(root, id)?.session_id !== sessionId) return [];
    const model = readItems(root, id).findLast(startsTurn)?.model ?? null;
    const queue = readQueueFile(root, id);
    const fits = (q: QueuedMessage) => q.now && (!q.model || q.model === model);
    const out = queue.filter(fits);
    appendItems(root, id, out.map((q) => ({ type: "user", text: q.message, at, model, during: true, qid: q.qid })));
    // A message for another model waits for the next turn.
    writeQueueFile(root, id, queue.filter((q) => !fits(q)).map(({ now: _n, ...q }) => q));
    return out.map((q) => q.message);
  });
}

const TAKE_BACK_MS = 4000;

/**
 * Makes a message wait for the next turn. When the harness has it, the runner asks for it
 * back, and this waits for the answer. False: the agent has it, or it is not in the queue.
 * Null: no answer came in time.
 */
export async function takeBack(root: string, id: string, qid: string): Promise<boolean | null> {
  const asked = withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = readQueueFile(root, id);
    const q = queue.find((x) => x.qid === qid);
    if (!q) return false;
    if (q.sent) q.back = true;
    else delete q.now;
    writeQueueFile(root, id, queue);
    return !!q.sent;
  });
  for (const end = Date.now() + TAKE_BACK_MS; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const q = readQueueFile(root, id).find((x) => x.qid === qid);
    // Gone: the agent has it, or the turn ended meanwhile and the message is in the next one.
    if (!q) return asked && !readItems(root, id).some((i) => i.type === "user" && i.qid === qid);
    if (!q.sent) return true;
    if (!asked || !q.back) return false; // the harness said no
  }
  return null;
}

/** The harness's answer about a message that you want back. ok: the agent will not get it during this turn. */
export function tookBack(root: string, id: string, qid: string, ok: boolean): void {
  withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = readQueueFile(root, id);
    const q = queue.find((x) => x.qid === qid);
    if (!q) return;
    delete q.back;
    if (ok) {
      delete q.now;
      delete q.sent;
    }
    writeQueueFile(root, id, queue);
  });
}

/** Removes a sent message that the agent has now. */
export function removeReceived(root: string, id: string, qid: string): void {
  withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    writeQueueFile(root, id, readQueueFile(root, id).filter((q) => q.qid !== qid));
  });
}

/** A queue that no turn works on: its messages wait for the next turn, so no message is marked. */
function unmarkQueue(root: string, id: string): void {
  const queue = readQueueFile(root, id);
  if (queue.some((q) => q.now)) writeQueueFile(root, id, queue.map(({ now: _n, sent: _s, back: _b, ...q }) => q));
}

/** Removes one queued message. False when it is not in the queue (it ran, or was removed), or the harness has it. */
export function dequeue(root: string, id: string, qid: string): boolean {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = readQueueFile(root, id);
    const rest = queue.filter((q) => q.qid !== qid);
    if (rest.length === queue.length || queue.some((q) => q.qid === qid && q.sent)) return false;
    writeQueueFile(root, id, rest);
    return true;
  });
}

/** Removes every queued message and returns them. */
export function clearQueue(root: string, id: string): QueuedMessage[] {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = readQueueFile(root, id);
    writeQueueFile(root, id, []);
    return queue;
  });
}

/**
 * The runner's step at the end of a turn. With queued messages, it takes them
 * all and returns them as one next turn: the messages joined by a blank line,
 * with the model of the newest one; the lock stays. With none, it releases the
 * lock and returns null.
 */
// An attachment line that the server puts at the end of a message (chat-images.ts withAttachments).
const ATTACHMENT_LINE = /^\[(Image|File) #(\d+)\]: .+$/;

/**
 * Queued messages as one message for one turn. Each message numbers its own
 * attachments from 1 and lists them at its end, so each message's numbers
 * move up past the ones before it, and every attachment line goes to the
 * end: the agent gets one list, as for a single message.
 */
export function joinQueued(messages: string[]): string {
  const texts: string[] = [];
  const lines: string[] = [];
  let offset = 0;
  for (const m of messages) {
    const all = m.split("\n");
    let end = all.length;
    while (end > 0 && ATTACHMENT_LINE.test(all[end - 1])) end--;
    const own = all.slice(end);
    const max = Math.max(0, ...own.map((l) => Number(ATTACHMENT_LINE.exec(l)![2])));
    const shift = (t: string) => t.replace(/\[(Image|File) #(\d+)\]/g, (_, k: string, n: string) => `[${k} #${Number(n) + offset}]`);
    texts.push(shift(all.slice(0, end).join("\n").replace(/\s+$/, "")));
    lines.push(...own.map(shift));
    offset += max;
  }
  const text = texts.filter((t) => t.trim()).join("\n\n");
  return lines.length ? `${text}\n\n${lines.join("\n")}` : text;
}

/** keepQueue: leave the queued messages for the turn after the next send, and release the lock. */
export function finishTurn(root: string, id: string, pid: number, keepQueue = false): { message: string; model: string | null } | null {
  return withGuard(dispatchDir(root, id), `dispatch ${id}`, () => {
    const queue = keepQueue ? [] : readQueueFile(root, id);
    if (queue.length) {
      writeQueueFile(root, id, []);
      return { message: joinQueued(queue.map((q) => q.message)), model: queue[queue.length - 1].model };
    }
    unmarkQueue(root, id);
    releaseLock(root, id, pid);
    return null;
  });
}
