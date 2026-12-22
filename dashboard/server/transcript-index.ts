// An index of one Claude Code session's transcripts, kept in
// .state/session-index/<harness id>.json: the files the session wrote and
// when its log last moved. Each pass reads a file only from where the last
// pass stopped, so a long transcript is read once.
import fs from "node:fs";
import path from "node:path";
import { shellWriteTargets } from "./shell-writes.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

export type SubagentRecord = Obj;

export interface WriteCount { count: number; last_at: string }

export interface SessionIndex {
  v: 1;
  // writes and last_item_at per file, so that one file can start over alone.
  files: Record<string, { ino: number; offset: number; last_item_at: string | null; writes: Record<string, WriteCount> }>;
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
const CHUNK = 1 << 20;

const indexDir = (root: string) => path.join(root, ".state", "session-index");
const indexFile = (root: string, id: string) => path.join(indexDir(root), `${id}.json`);
// The hook adapters accept only these ids, so an id never names another folder.
const safeId = (id: string) => /^[A-Za-z0-9-]+$/.test(id);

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

function readLines(entry: FileEntry, text: string): void {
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
  }
}

/**
 * Reads the file from the entry's offset to its last complete line, within the
 * budget. A file that shrank or was replaced starts over. `done` is false when
 * the budget stopped the read before the end of the file.
 */
function readFile(file: string, prev: FileEntry | undefined, budget: ReadBudget): { entry: FileEntry | undefined; done: boolean } {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return { entry: prev, done: true };
  }
  try {
    const st = fs.fstatSync(fd);
    const entry: FileEntry = prev && prev.ino === st.ino && st.size >= prev.offset
      ? prev : { ino: st.ino, offset: 0, last_item_at: null, writes: {} };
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
      readLines(entry, data.subarray(0, nl).toString("utf8"));
      entry.offset += nl + 1;
      carry = data.subarray(nl + 1);
    }
    return { entry, done: pos >= st.size };
  } finally {
    fs.closeSync(fd);
  }
}

export function readIndex(root: string, harnessId: string): SessionIndex | null {
  if (!safeId(harnessId)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile(root, harnessId), "utf8"));
    return isObj(raw) && raw.v === 1 && isObj(raw.files) ? (raw as unknown as SessionIndex) : null;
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
  const idx: SessionIndex = { v: 1, files: { ...old?.files }, last_item_at: null, writes: {}, subagents: [], complete: true };
  let changed = old === null;
  for (const f of files) {
    const was = idx.files[f];
    const before = was ? `${was.ino}:${was.offset}` : null;
    const { entry, done } = readFile(f, was, budget);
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
  if (changed && safeId(harnessId)) {
    fs.mkdirSync(indexDir(root), { recursive: true });
    const dest = indexFile(root, harnessId);
    const tmp = `${dest}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(idx));
    fs.renameSync(tmp, dest);
  }
  return idx;
}
