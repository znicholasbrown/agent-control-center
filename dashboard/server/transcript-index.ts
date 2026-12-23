// An index of one Claude Code session's transcripts, kept in
// .state/session-index/<harness id>.json: the files the session wrote and
// when its log last moved, and the subagents it ran. Each pass reads a file
// only from where the last pass stopped, so a long transcript is read once.
// A subagent's full result text goes to <harness id>.subagents/<id>.txt beside it.
import fs from "node:fs";
import path from "node:path";
import { shellWriteTargets } from "./shell-writes.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** One subagent the session started; `id` is the id of the tool call that started it. */
export interface SubagentRecord {
  id: string;
  description: string | null;
  type: string | null;
  background: boolean;
  started_at: string;
  ended_at: string | null;
  // The index holds done, failed or unknown; subagentView makes an unknown one
  // that has not ended running while its session is live.
  state: "running" | "done" | "failed" | "unknown";
  result_chars: number | null;
}

interface AgentStart { description: string | null; type: string | null; background: boolean; started_at: string }
interface AgentEnd { at: string; state: "done" | "failed" | "unknown"; chars: number | null }
interface FileAgents {
  starts: Record<string, AgentStart>;
  // agent id to the id of the tool call that started it
  launched: Record<string, string>;
  // by tool call id, or by "agent:<agent id>" when the end names only the agent
  ends: Record<string, AgentEnd>;
  // A background subagent's report can come in its own message; then the
  // notification's result only points to it. Keyed as `ends`.
  handbacks: Record<string, { at: string; chars: number }>;
}

export interface WriteCount { count: number; last_at: string }

export interface SessionIndex {
  v: 2;
  // writes, last_item_at and subagent facts per file, so that one file can start over alone.
  files: Record<string, { ino: number; offset: number; last_item_at: string | null; writes: Record<string, WriteCount>; agents: FileAgents }>;
  last_item_at: string | null;
  writes: Record<string, WriteCount>;
  subagents: SubagentRecord[];
  // false while a file has bytes the budget left unread; the next pass goes on from the offsets.
  complete: boolean;
}

/** Bytes a pass may still read, shared by every refresh in that pass. */
export interface ReadBudget { left: number }

type FileEntry = SessionIndex["files"][string];

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const AGENT_TOOLS = new Set(["Agent", "Task"]);
// Harness row states in which the session process still runs its subagents.
const LIVE = new Set(["working", "waiting", "needs-you", "idle"]);
const CHUNK = 1 << 20;

const indexDir = (root: string) => path.join(root, ".state", "session-index");
export const indexFile = (root: string, id: string) => path.join(indexDir(root), `${id}.json`);
const resultDir = (root: string, id: string) => path.join(indexDir(root), `${id}.subagents`);
// The hook adapters accept only these ids, so an id never names another folder.
const safeId = (id: string) => /^[A-Za-z0-9-]+$/.test(id);
const safeKey = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : Date.parse(b) > Date.parse(a) ? b : a);

function iso(v: unknown): string | null {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function addWrite(writes: Record<string, WriteCount>, file: string, at: string): void {
  const w = writes[file];
  if (w) {
    w.count++;
    w.last_at = later(w.last_at, at)!;
  } else {
    writes[file] = { count: 1, last_at: at };
  }
}

/** The paths one transcript entry's tool calls write. */
function entryWrites(ev: Obj): string[] {
  if (ev.type !== "assistant" || !isObj(ev.message) || !Array.isArray(ev.message.content)) return [];
  const cwd = str(ev.cwd);
  const out: string[] = [];
  for (const b of ev.message.content) {
    if (!isObj(b) || b.type !== "tool_use" || !isObj(b.input)) continue;
    const name = str(b.name) ?? "";
    if (FILE_TOOLS.has(name)) {
      const p = str(b.input.file_path) ?? str(b.input.notebook_path);
      if (p && (path.isAbsolute(p) || cwd)) out.push(path.isAbsolute(p) ? p : path.resolve(cwd!, p));
    } else if (name === "Bash" && cwd) {
      const cmd = str(b.input.command);
      if (cmd) out.push(...shellWriteTargets(cmd, cwd));
    }
  }
  return out;
}

/** What a pass knows across files while it reads: where result texts go and the newest end per key. */
interface ReadContext { dir: string | null; newest: Map<string, string>; handed: Map<string, string>; launched: Map<string, string> }

const tag = (t: string, name: string): string | null => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(t);
  return m ? m[1] : null;
};

function resultText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.filter((b) => isObj(b) && b.type === "text" && typeof b.text === "string").map((b) => (b as Obj).text as string);
  return parts.length ? parts.join("\n") : null;
}

// The file a result text goes to: an "agent:<agent id>" key is saved as agent-<agent id>.txt.
const textFile = (dir: string, key: string): string | null => {
  const stem = key.startsWith("agent:") ? `agent-${key.slice("agent:".length)}` : key;
  return safeKey(stem) ? path.join(dir, `${stem}.txt`) : null;
};

function saveText(ctx: ReadContext, key: string, text: string): void {
  const dest = ctx.dir === null ? null : textFile(ctx.dir, key);
  if (dest === null) return;
  fs.mkdirSync(ctx.dir!, { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, dest);
}

/** Keeps the newer of two dated values in `map` and says whether `at` was it. */
function newer(map: Map<string, string>, key: string, at: string): boolean {
  const best = map.get(key);
  if (best !== undefined && Date.parse(best) > Date.parse(at)) return false;
  map.set(key, at);
  return true;
}

function addEnd(entry: FileEntry, ctx: ReadContext, key: string, end: AgentEnd, text: string | null): void {
  const was = entry.agents.ends[key];
  if (was && Date.parse(was.at) > Date.parse(end.at)) return;
  entry.agents.ends[key] = end;
  if (newer(ctx.newest, key, end.at) && text !== null && !ctx.handed.has(key)) saveText(ctx, key, text);
}

function addHandback(entry: FileEntry, ctx: ReadContext, key: string, at: string, text: string): void {
  const was = entry.agents.handbacks[key];
  if (was && Date.parse(was.at) > Date.parse(at)) return;
  entry.agents.handbacks[key] = { at, chars: text.length };
  if (newer(ctx.handed, key, at)) saveText(ctx, key, text);
}

/** Background subagent ends: the task notifications a transcript entry carries. */
function notifications(ev: Obj): string[] {
  let text: string | undefined;
  if (ev.type === "queue-operation" && ev.operation === "enqueue") text = str(ev.content);
  else if (ev.type === "user" && isObj(ev.message)) text = str(ev.message.content);
  return text?.includes("<task-notification>") ? text.match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? [] : [];
}

function entryAgents(entry: FileEntry, ctx: ReadContext, ev: Obj, at: string): void {
  const a = entry.agents;
  // A handback is a user message, or a queued command when it arrives during a turn.
  const carrier = ev.type === "user" ? ev : ev.type === "attachment" && isObj(ev.attachment) && ev.attachment.type === "queued_command" ? ev.attachment : null;
  const origin = carrier && isObj(carrier.origin) ? carrier.origin : {};
  const from = str(origin.from);
  if (origin.handback === true && from && typeof origin.handbackReportText === "string") {
    addHandback(entry, ctx, ctx.launched.get(from) ?? `agent:${from}`, at, origin.handbackReportText);
    return;
  }
  for (const n of notifications(ev)) {
    const agent = tag(n, "task-id")?.trim() ?? "";
    const tool = tag(n, "tool-use-id")?.trim();
    if (agent && tool) {
      a.launched[agent] = tool;
      ctx.launched.set(agent, tool);
    }
    const key = tool || ctx.launched.get(agent) || (agent ? `agent:${agent}` : "");
    if (!key) continue;
    const status = tag(n, "status")?.trim();
    const text = tag(n, "result");
    // Any end other than completed (failed, killed, stopped) did not finish.
    addEnd(entry, ctx, key, { at, state: status === "completed" ? "done" : "failed", chars: text?.length ?? null }, text);
  }
  if (!isObj(ev.message) || !Array.isArray(ev.message.content)) return;
  for (const b of ev.message.content) {
    if (!isObj(b)) continue;
    if (ev.type === "assistant" && b.type === "tool_use" && AGENT_TOOLS.has(str(b.name) ?? "") && str(b.id)) {
      const input = isObj(b.input) ? b.input : {};
      a.starts[b.id as string] ??= { description: str(input.description) ?? null, type: str(input.subagent_type) ?? null,
        background: input.run_in_background === true, started_at: at };
    } else if (ev.type === "user" && b.type === "tool_result" && str(b.tool_use_id)) {
      const id = b.tool_use_id as string;
      // A tool result follows its start in the same file.
      if (!a.starts[id]) continue;
      const tur = isObj(ev.toolUseResult) ? ev.toolUseResult : {};
      const text = resultText(b.content);
      // A background launch answers at once; its result comes later in a task notification.
      // In a subagent's transcript the answer has only its text.
      const launch = tur.isAsync === true || tur.status === "async_launched" || text?.startsWith("Async agent launched") === true;
      const agent = str(tur.agentId) ?? (launch ? /agentId: ([A-Za-z0-9]+)/.exec(text ?? "")?.[1] : undefined);
      if (agent) {
        a.launched[agent] = id;
        ctx.launched.set(agent, id);
      }
      if (launch) {
        a.starts[id].background = true;
        continue;
      }
      addEnd(entry, ctx, id, { at, state: b.is_error === true ? "failed" : "done", chars: text?.length ?? null }, text);
    }
  }
}

function readLines(entry: FileEntry, ctx: ReadContext, text: string): void {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(ev)) continue;
    const at = iso(ev.timestamp);
    if (at === null) continue;
    entry.last_item_at = later(entry.last_item_at, at);
    for (const p of entryWrites(ev)) addWrite(entry.writes, p, at);
    entryAgents(entry, ctx, ev, at);
  }
}

/**
 * Reads the file from the entry's offset to its last complete line, within the
 * budget. A file that shrank or was replaced starts over. `done` is false when
 * the budget stopped the read before the end of the file.
 */
function readFile(file: string, prev: FileEntry | undefined, budget: ReadBudget, ctx: ReadContext): { entry: FileEntry | undefined; done: boolean } {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return { entry: prev, done: true };
  }
  try {
    const st = fs.fstatSync(fd);
    const entry: FileEntry = prev && prev.ino === st.ino && st.size >= prev.offset
      ? prev : { ino: st.ino, offset: 0, last_item_at: null, writes: {}, agents: { starts: {}, launched: {}, ends: {}, handbacks: {} } };
    let carry = Buffer.alloc(0);
    let pos = entry.offset;
    const start = entry.offset;
    while (pos < st.size) {
      // Past the budget only inside a line this pass began to read: a line
      // longer than the budget must still be read once, or the file never moves on.
      if (budget.left <= 0 && (pos === start || entry.offset > start)) break;
      const want = budget.left > 0 ? Math.min(CHUNK, budget.left) : CHUNK;
      const buf = Buffer.allocUnsafe(Math.min(want, st.size - pos));
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      pos += n;
      budget.left -= n;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      const nl = data.lastIndexOf(0x0a);
      if (nl < 0) {
        carry = data;
        continue;
      }
      readLines(entry, ctx, data.subarray(0, nl).toString("utf8"));
      entry.offset += nl + 1;
      carry = data.subarray(nl + 1);
    }
    return { entry, done: pos >= st.size };
  } finally {
    fs.closeSync(fd);
  }
}

/** The subagent records of a session's files: each start with its newest end, oldest start first. */
function subagents(entries: FileEntry[]): SubagentRecord[] {
  const starts = new Map<string, AgentStart>();
  const ends = new Map<string, AgentEnd>();
  const handbacks = new Map<string, { at: string; chars: number }>();
  const toolOf = new Map<string, string>();
  for (const e of entries) {
    for (const [id, s] of Object.entries(e.agents.starts)) {
      const was = starts.get(id);
      starts.set(id, was ? { ...was, background: was.background || s.background } : s);
    }
    for (const [agent, id] of Object.entries(e.agents.launched)) toolOf.set(agent, id);
  }
  const toolId = (key: string) => {
    const id = key.startsWith("agent:") ? toolOf.get(key.slice("agent:".length)) : key;
    return id !== undefined && starts.has(id) ? id : undefined;
  };
  const keepNewest = <T extends { at: string }>(map: Map<string, T>, key: string, v: T) => {
    const id = toolId(key);
    const was = id === undefined ? undefined : map.get(id);
    if (id !== undefined && (!was || Date.parse(v.at) > Date.parse(was.at))) map.set(id, v);
  };
  for (const e of entries) {
    for (const [key, end] of Object.entries(e.agents.ends)) keepNewest(ends, key, end);
    for (const [key, hb] of Object.entries(e.agents.handbacks)) keepNewest(handbacks, key, hb);
  }
  return [...starts].map(([id, s]): SubagentRecord => {
    const end = ends.get(id);
    const hb = handbacks.get(id);
    return { id, description: s.description, type: s.type, background: s.background, started_at: s.started_at,
      ended_at: end?.at ?? hb?.at ?? null, state: end?.state ?? (hb ? "done" : "unknown"), result_chars: hb?.chars ?? end?.chars ?? null };
  }).sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

/** The record as the page shows it, given the state of its session's harness row (null when the row is gone). */
export function subagentView(rec: SubagentRecord, sessionState: string | null): SubagentRecord {
  const running = rec.state === "unknown" && rec.ended_at === null && sessionState !== null && LIVE.has(sessionState);
  return running ? { ...rec, state: "running" } : rec;
}

// The file with one subagent's full result text, or null when the index holds none.
function resultFile(root: string, harnessId: string, idx: SessionIndex, rec: SubagentRecord): { path: string; size: number; mtimeMs: number } | null {
  if (rec.result_chars === null) return null;
  // The text is under the tool call id, or under the agent id when its end was read
  // before the agent id was known to belong to this tool call: the newer file wins.
  const dir = resultDir(root, harnessId);
  const keys = [rec.id];
  for (const e of Object.values(idx.files)) {
    for (const [agent, tool] of Object.entries(e.agents.launched)) if (tool === rec.id) keys.push(`agent:${agent}`);
  }
  let newest: { path: string; size: number; mtimeMs: number } | null = null;
  for (const key of keys) {
    const f = textFile(dir, key);
    const st = f === null ? undefined : fs.statSync(f, { throwIfNoEntry: false });
    if (f !== null && st && (!newest || st.mtimeMs > newest.mtimeMs)) newest = { path: f, size: st.size, mtimeMs: st.mtimeMs };
  }
  return newest;
}

// null: no file, or one that went with a pruned index.
function readText(file: string | undefined): string | null {
  if (file === undefined) return null;
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

// The first line of each result file, by path: the list is read again on every
// move of a running session, and most of its files do not change.
const FIRST_LINES = 2000;
const firstLines = new Map<string, { size: number; mtimeMs: number; line: string | null }>();

type FirstLine = (text: string) => string | null;

function resultLine(file: { path: string; size: number; mtimeMs: number } | null, firstLine: FirstLine): string | null {
  if (!file) return null;
  const hit = firstLines.get(file.path);
  if (hit && hit.size === file.size && hit.mtimeMs === file.mtimeMs) return hit.line;
  const text = readText(file.path);
  if (text === null) return null;
  const line = firstLine(text);
  if (firstLines.size >= FIRST_LINES) firstLines.delete(firstLines.keys().next().value!);
  firstLines.set(file.path, { size: file.size, mtimeMs: file.mtimeMs, line });
  return line;
}

/** One subagent's record and its full result text, or null when the session or the subagent is unknown. */
export function readSubagent(root: string, harnessId: string, id: string, sessionState: string | null): { record: SubagentRecord; result: string | null } | null {
  if (!safeKey(id)) return null;
  const idx = readIndex(root, harnessId);
  const rec = idx?.subagents.find((r) => r.id === id);
  if (!idx || !rec) return null;
  return { record: subagentView(rec, sessionState), result: readText(resultFile(root, harnessId, idx, rec)?.path) };
}

/**
 * A session's subagent records, each with the first line of its result; [] when the session has no index.
 * The caller gives firstLine (web-src lib/subagents.ts): the CLI loads this file, and runs without web-src.
 */
export function listSubagents(root: string, harnessId: string, sessionState: string | null, firstLine: FirstLine): (SubagentRecord & { first_line: string | null })[] {
  const idx = readIndex(root, harnessId);
  if (!idx) return [];
  return idx.subagents.map((rec) => ({ ...subagentView(rec, sessionState), first_line: resultLine(resultFile(root, harnessId, idx, rec), firstLine) }));
}

export function readIndex(root: string, harnessId: string): SessionIndex | null {
  if (!safeId(harnessId)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile(root, harnessId), "utf8"));
    return isObj(raw) && raw.v === 2 && isObj(raw.files) ? (raw as unknown as SessionIndex) : null;
  } catch {
    return null;
  }
}

/**
 * Brings the session's index up to date with its files (the transcript and its
 * subagents' transcripts), reading at most about `budget.left` bytes, saves it
 * when it changed, and returns it.
 */
export function refreshIndex(root: string, harnessId: string, files: string[], budget: ReadBudget = { left: Infinity }): SessionIndex {
  const old = readIndex(root, harnessId);
  const idx: SessionIndex = { v: 2, files: { ...old?.files }, last_item_at: null, writes: {}, subagents: [], complete: true };
  let changed = old === null;
  const ctx: ReadContext = { dir: safeId(harnessId) ? resultDir(root, harnessId) : null, newest: new Map(), handed: new Map(), launched: new Map() };
  for (const e of Object.values(idx.files)) {
    for (const [agent, id] of Object.entries(e.agents.launched)) ctx.launched.set(agent, id);
    for (const [key, end] of Object.entries(e.agents.ends)) newer(ctx.newest, key, end.at);
    for (const [key, hb] of Object.entries(e.agents.handbacks)) newer(ctx.handed, key, hb.at);
  }
  for (const f of files) {
    const was = idx.files[f];
    const before = was ? `${was.ino}:${was.offset}` : null;
    const { entry, done } = readFile(f, was, budget, ctx);
    if (!done) idx.complete = false;
    if (!entry) continue;
    idx.files[f] = entry;
    if (`${entry.ino}:${entry.offset}` !== before) changed = true;
  }
  if (old?.complete !== idx.complete) changed = true;
  for (const e of Object.values(idx.files)) {
    idx.last_item_at = later(idx.last_item_at, e.last_item_at);
    for (const [p, w] of Object.entries(e.writes)) {
      const sum = idx.writes[p];
      if (sum) idx.writes[p] = { count: sum.count + w.count, last_at: later(sum.last_at, w.last_at)! };
      else idx.writes[p] = { ...w };
    }
  }
  idx.subagents = subagents(Object.values(idx.files));
  if (changed && safeId(harnessId)) {
    fs.mkdirSync(indexDir(root), { recursive: true });
    const dest = indexFile(root, harnessId);
    const tmp = `${dest}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(idx));
    fs.renameSync(tmp, dest);
  }
  return idx;
}
