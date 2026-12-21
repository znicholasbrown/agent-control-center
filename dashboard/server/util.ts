// Helpers shared by the scanner, the actions, and the server.
//
// Several helpers copy Python semantics on purpose (str.strip, splitlines,
// truthiness, str()): this scanner was ported from a Python version, and the
// page and tests depend on its JSON staying the same, field for field.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = Record<string, any>;

// ---------------------------------------------------------------------------
// Python compatibility

const PY_WS = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP_RE = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
const LSTRIP_RE = new RegExp(`^[${PY_WS}]+`);
const RSTRIP_RE = new RegExp(`[${PY_WS}]+$`);
const SPLIT_WS_RE = new RegExp(`[${PY_WS}]+`);

/** Python str.strip(): also strips \x1c-\x1f, which JS trim() keeps. */
export function pyStrip(s: string): string {
  return s.replace(STRIP_RE, "");
}
export function pyLstrip(s: string): string {
  return s.replace(LSTRIP_RE, "");
}
export function pyRstrip(s: string): string {
  return s.replace(RSTRIP_RE, "");
}
/** Python str.split() with no separator. */
export function pySplitWs(s: string): string[] {
  return pyStrip(s).split(SPLIT_WS_RE).filter((x) => x !== "");
}

const LINE_BREAKS = "\n\r\v\f\x1c\x1d\x1e\x85  ";

/** Python str.splitlines(keepends). */
export function pySplitLines(s: string, keepends = false): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (LINE_BREAKS.includes(ch)) {
      let end = i + 1;
      if (ch === "\r" && s[i + 1] === "\n") end = i + 2;
      out.push(keepends ? s.slice(start, end) : s.slice(start, i));
      start = i = end;
    } else {
      i++;
    }
  }
  if (start < s.length) out.push(s.slice(start));
  return out;
}

/** Python truthiness: empty strings, lists, and dicts are false. */
export function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return !!v;
}

/** Python `a or b`. */
export function or<T, U>(a: T, b: U): T | U {
  return truthy(a) ? a : b;
}

function pyRepr(v: unknown): string {
  if (typeof v === "string") {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    const body = v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
    return q + (q === "'" ? body.replace(/'/g, "\\'") : body) + q;
  }
  return pyStr(v);
}

/** Python str() of a JSON-ish value. */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
  if (typeof v === "object") {
    return "{" + Object.entries(v as Obj).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(", ") + "}";
  }
  return String(v);
}

/** Python s[:n], by code point. */
export function pySlice(s: string, n: number): string {
  return Array.from(s).slice(0, n).join("");
}

/** Python f"{s:<n}". */
export function pyLjust(s: string, n: number): string {
  const len = Array.from(s).length;
  return len >= n ? s : s + " ".repeat(n - len);
}

/** Python int() of a string; throws on anything else. */
export function pyInt(v: unknown): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("cannot convert to int");
    return Math.trunc(v);
  }
  if (typeof v === "string") {
    const s = pyStrip(v);
    if (/^[+-]?\d+(_\d+)*$/.test(s)) return parseInt(s.replace(/_/g, ""), 10);
  }
  throw new Error(`invalid literal for int(): ${pyStr(v)}`);
}

/** Python sorted() order for strings (code points). */
export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortedStrs(xs: string[]): string[] {
  return [...xs].sort(cmpStr);
}

export function sameList(a: string[], b: string[]): boolean {
  const x = sortedStrs(a);
  const y = sortedStrs(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Python dict(zip(keys, values)). */
export function zipObj(keys: string[], values: string[]): Obj {
  const o: Obj = {};
  for (let i = 0; i < Math.min(keys.length, values.length); i++) o[keys[i]] = values[i];
  return o;
}

export function get(o: Obj | null | undefined, k: string, dflt: any = null): any {
  if (!o || typeof o !== "object" || Array.isArray(o)) return dflt;
  return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : dflt;
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
}

/** json.dumps(ensure_ascii=True) escapes everything outside ASCII. */
export function asciiJson(text: string): string {
  return text.replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

// ---------------------------------------------------------------------------
// time: epoch seconds with microsecond precision, like Python datetimes

export function now(): number {
  return Date.now() / 1000;
}

/** isoformat(timespec="seconds") in UTC: 2026-12-01T10:00:00+00:00. */
export function iso(t: number | null | undefined): string | null {
  if (t === null || t === undefined) return null;
  const d = new Date(Math.floor(t) * 1000);
  return d.toISOString().slice(0, 19) + "+00:00";
}

function validDate(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1 || y < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function utc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, us = 0): number {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, s, 0);
  return dt.getTime() / 1000 + us / 1e6;
}

const ISO_RE = new RegExp(
  "^(\\d{4})-(\\d{2})-(\\d{2})" +
    "(?:[^](\\d{2})(?::(\\d{2})(?::(\\d{2})(?:[.,](\\d+))?)?)?)?" +
    "(Z|[+-]\\d{2}(?::\\d{2}(?::\\d{2}(?:\\.\\d{1,6})?)?)?)?$",
  "u",
);
const ISO_BASIC_RE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(?:(\d{2})(?:(\d{2})(?:[.,](\d+))?)?)?)?(Z|[+-]\d{2}(?:\d{2})?)?$/;

function fromIso(s: string): number | null {
  const m = ISO_RE.exec(s) || ISO_BASIC_RE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (!validDate(y, mo, d)) return null;
  const h = m[4] ? +m[4] : 0;
  const mi = m[5] ? +m[5] : 0;
  const se = m[6] ? +m[6] : 0;
  if (h > 23 || mi > 59 || se > 59) return null;
  const us = m[7] ? Math.floor(+("0." + m[7]) * 1e6 + 1e-9) : 0;
  let off = 0;
  const z = m[8];
  if (z && z !== "Z") {
    const sign = z[0] === "-" ? -1 : 1;
    const digits = z.slice(1).replace(/:/g, "");
    const oh = +digits.slice(0, 2);
    const om = digits.length >= 4 ? +digits.slice(2, 4) : 0;
    const os = digits.length >= 6 ? +digits.slice(4, 6) : 0;
    if (oh > 23 || om > 59 || os > 59) return null;
    off = sign * (oh * 3600 + om * 60 + os);
  }
  return utc(y, mo, d, h, mi, se, us) - off;
}

/** Time parsing: naive times are UTC; a bad time falls back to its date. */
export function parseTime(v: unknown): number | null {
  if (!truthy(v)) return null;
  const s = pyStrip(pyStr(v));
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return validDate(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10))
      ? utc(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)) : null;
  }
  const t = fromIso(s);
  if (t !== null) return t;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m && validDate(+m[1], +m[2], +m[3])) return utc(+m[1], +m[2], +m[3]);
  return null;
}

/** Local date as YYYY-MM-DD (Python date.today()). */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// files

/** File mtime as epoch seconds (microsecond precision), or null. */
export function mtime(p: string | null | undefined): number | null {
  if (!p) return null;
  try {
    const st = fs.statSync(p, { bigint: true });
    return Number(st.mtimeNs / 1000n) / 1e6;
  } catch {
    return null;
  }
}

export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function exists(p: string): boolean {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

/** os.path.realpath (non-strict): resolve what exists, keep the rest. */
export function realpath(p: string): string {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    const dir = path.dirname(abs);
    if (dir === abs) return abs;
    return path.join(realpath(dir), path.basename(abs));
  }
}

/** Entry names of a directory in the order the OS returns them (like os.scandir). */
export function listDir(dir: string): string[] {
  const out: string[] = [];
  let d: fs.Dir;
  try {
    d = fs.opendirSync(dir);
  } catch {
    return out;
  }
  try {
    let e: fs.Dirent | null;
    while ((e = d.readSync()) !== null) out.push(e.name);
  } finally {
    d.closeSync();
  }
  return out;
}

/** Subdirectory names (following symlinks), unsorted. */
export function subdirs(dir: string): string[] {
  return listDir(dir).filter((n) => isDir(path.join(dir, n)));
}

/** pathlib glob of "*<suffix>" in one directory, sorted by name. */
export function globSuffix(dir: string, suffix: string): string[] {
  return listDir(dir).filter((n) => n.endsWith(suffix)).sort(cmpStr).map((n) => path.join(dir, n));
}

export function readText(p: string): string {
  return fs.readFileSync(p, "utf8");
}

/** Strict UTF-8 read, as Python's read_text() raises on bad bytes. */
export function readTextStrict(p: string): string {
  const buf = fs.readFileSync(p);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    throw new ValueError(`${path.basename(p)} is not valid UTF-8`);
  }
}

export function stem(p: string): string {
  const b = path.basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(0, i) : b;
}

// ---------------------------------------------------------------------------
// errors that map to the Python exception classes the server distinguishes

export class ValueError extends Error {}
export class RuntimeError extends Error {}

// ---------------------------------------------------------------------------
// concurrency

/** At most `n` tasks at once. */
export class Limiter {
  private active = 0;
  private queue: (() => void)[] = [];
  private n: number;
  constructor(n: number) {
    this.n = n;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.n) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/** Map with at most `n` items in flight; results keep the input order. */
export async function pmap<T, U>(items: T[], n: number, fn: (x: T, i: number) => Promise<U>): Promise<U[]> {
  const out: U[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// processes

export const gitLimit = new Limiter(8);
export const netLimit = new Limiter(6);

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
const MAX_BUFFER = 512 * 1024 * 1024;

export interface RawResult {
  code: number | null;        // exit code; null when the command did not run or timed out
  stdout: Buffer;
  stderr: Buffer;
  error: string | null;       // why it did not run (Python's OSError / TimeoutExpired text)
}

export interface RunOpts {
  cwd?: string;
  timeout?: number;           // seconds
  input?: Buffer;
  env?: Record<string, string | undefined>;
  limit?: Limiter;
}

/** Run a command without a shell. Never throws. */
export async function runRaw(cmd: string[], o: RunOpts = {}): Promise<RawResult> {
  const timeout = o.timeout ?? 30;
  const exec = async (): Promise<RawResult> => {
    const p = execFileP(cmd[0], cmd.slice(1), {
      cwd: o.cwd, env: o.env ?? ENV, encoding: "buffer", maxBuffer: MAX_BUFFER,
      timeout: timeout * 1000, killSignal: "SIGKILL",
    });
    p.child.stdin?.on("error", () => {});
    p.child.stdin?.end(o.input ?? undefined);
    try {
      const r = await p;
      return { code: 0, stdout: r.stdout, stderr: r.stderr, error: null };
    } catch (e: any) {
      const stdout: Buffer = e.stdout ?? Buffer.alloc(0);
      const stderr: Buffer = e.stderr ?? Buffer.alloc(0);
      if (e.killed || (e.signal && e.code === null)) {
        return { code: null, stdout, stderr, error: `Command '${pyStr(cmd)}' timed out after ${timeout} seconds` };
      }
      if (typeof e.code === "number") return { code: e.code, stdout, stderr, error: null };
      if (e.code === "ENOENT") {
        return { code: null, stdout, stderr, error: `[Errno 2] No such file or directory: '${cmd[0]}'` };
      }
      return { code: null, stdout, stderr, error: String(e.message || e) };
    }
  };
  return o.limit ? o.limit.run(exec) : exec();
}

/** run: [ok, stripped stdout] or [false, the error text]. */
export async function run(cmd: string[], o: RunOpts = {}): Promise<[boolean, string]> {
  const r = await runRaw(cmd, o);
  if (r.error !== null) return [false, r.error];
  if (r.code === 0) return [true, pyStrip(r.stdout.toString("utf8"))];
  const msg = pyStrip(r.stderr.length ? r.stderr.toString("utf8") : r.stdout.toString("utf8"));
  return [false, msg || `exit ${r.code} with no output`];
}

export function git(repo: string, args: string[], timeout = 30): Promise<[boolean, string]> {
  return run(["git", "-C", repo, ...args], { timeout, limit: gitLimit });
}

/**
 * Turn off git's automatic maintenance in a clone. Clones here are partial
 * (blob:none). There, a `git fetch` ends with `maintenance run --auto`, whose
 * commit-graph write can need a missing commit and fetch it on demand. That
 * fetch ends with another auto maintenance run, so one fetch can grow into
 * hundreds of parallel full-history downloads. The dashboard runs maintenance
 * itself instead: see Center.maintainClones.
 */
export async function noAutoMaintenance(repo: string): Promise<void> {
  const [, cur] = await git(repo, ["config", "--local", "--get", "maintenance.auto"]);
  if (cur !== "false") await git(repo, ["config", "--local", "maintenance.auto", "false"]);
}

/** git without on-demand fetches: a missing object is an error, not a download. */
export const GIT_OFFLINE_ENV = { ...ENV, GIT_NO_LAZY_FETCH: "1" };

/** git() for reads: never downloads a missing object. The scan uses this, so a
 * missing cache or object shows as an error instead of a fetch from GitHub. */
export function gitOffline(repo: string, args: string[], timeout = 30): Promise<[boolean, string]> {
  return run(["git", "-C", repo, ...args], { timeout, limit: gitLimit, env: GIT_OFFLINE_ENV });
}

/** gh with one retry: GitHub returns transient 502s under load. */
export async function gh(args: string[], timeout = 90): Promise<[boolean, string]> {
  let [ok, out] = await run(["gh", ...args], { timeout, limit: netLimit });
  if (!ok && /\b50[234]\b|timeout|timed out/i.test(out)) {
    await sleep(2000);
    [ok, out] = await run(["gh", ...args], { timeout, limit: netLimit });
  }
  return [ok, out];
}

export function githubSlug(remote: unknown): string | null {
  if (!truthy(remote) || typeof remote !== "string") return null;
  const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote);
  return m ? `${m[1]}/${m[2]}` : null;
}

// ---------------------------------------------------------------------------
// frontmatter: the small YAML subset PROJECT.md and goal files use

function scalar(v: string): any {
  v = pyStrip(v.replace(/\s+#.*$/, ""));
  if (v === "" || v === "null" || v === "~") return null;
  if (v === "[]") return [];
  if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) return v.slice(1, -1);
  return v;
}

const KEY_RE = /^([A-Za-z0-9_-]+):\s*(.*)$/;

export function parseFrontmatter(text: string): Obj {
  const lines = pySplitLines(text);
  if (!lines.length || pyStrip(lines[0]) !== "---") return {};
  const body: string[] = [];
  for (const ln of lines.slice(1)) {
    if (pyStrip(ln) === "---") break;
    if (pyStrip(ln) && !pyLstrip(ln).startsWith("#")) body.push(pyRstrip(ln));
  }
  const out: Obj = {};
  let i = 0;
  while (i < body.length) {
    const ln = body[i];
    const m = KEY_RE.exec(ln);
    if (!m || ln.startsWith(" ")) {
      i++;
      continue;
    }
    const [key, val] = [m[1], m[2]];
    i++;
    if (pyStrip(val)) {
      out[key] = scalar(val);
      continue;
    }
    const block: string[] = [];
    while (i < body.length && body[i].startsWith(" ")) block.push(body[i++]);
    if (block.length && pyLstrip(block[0]).startsWith("- ")) {
      const items: any[] = [];
      for (const b of block) {
        let s = pyLstrip(b);
        if (s.startsWith("- ")) {
          s = s.slice(2);
          const mm = KEY_RE.exec(s);
          items.push(mm ? { [mm[1]]: scalar(mm[2]) } : scalar(s));
        } else {
          const mm = KEY_RE.exec(s);
          const last = items[items.length - 1];
          if (mm && items.length && last && typeof last === "object" && !Array.isArray(last)) {
            last[mm[1]] = scalar(mm[2]);
          }
        }
      }
      out[key] = items;
    } else {
      const sub: Obj = {};
      for (const b of block) {
        const mm = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(b);
        if (mm) sub[mm[1]] = scalar(mm[2]);
      }
      out[key] = truthy(sub) ? sub : null;
    }
  }
  return out;
}

/**
 * The worktrees a goal file lists under `worktrees:`, as written (paths
 * relative to the project folder), without empty items and duplicates. The old
 * single key `worktree:` is not read: oldDataErrors reports it.
 */
export function goalWorktrees(fm: Obj): string[] {
  const v = fm.worktrees;
  const items = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  const out: string[] = [];
  for (const it of items) {
    if (typeof it !== "string" || !it || it === "none" || out.includes(it)) continue;
    out.push(it);
  }
  return out;
}

/** Body of a '## heading' section, without HTML comments. */
export function section(text: string, heading: string, ignoreCase = true): string {
  const re = new RegExp(`^##\\s+${escapeRe(heading)}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, ignoreCase ? "mi" : "m");
  const m = re.exec(text);
  if (!m) return "";
  return pyStrip(m[1].replace(/<!--[\s\S]*?-->/g, ""));
}

export function firstLine(text: string): string {
  for (let ln of pySplitLines(text)) {
    ln = pyStrip(ln);
    if (ln) return ln.replace(/^(\d+\.|[-*])\s+/, "");
  }
  return "";
}

/**
 * The first paragraph, or the first list item with its continuation lines,
 * joined into one line. Goal files wrap sentences across lines, so the first
 * line alone often stops mid-sentence.
 */
export function firstParagraph(text: string): string {
  const out: string[] = [];
  let inItem = false;
  for (const raw of pySplitLines(text)) {
    const ln = pyStrip(raw);
    if (!ln) { if (out.length) break; continue; }
    const item = /^(\d+\.|[-*])\s+/.test(ln);
    if (out.length && item) break;           // the next list item starts
    if (!out.length) inItem = item;
    else if (inItem && !/^\s/.test(raw)) break; // a list item ends at an unindented line
    out.push(ln.replace(/^(\d+\.|[-*])\s+/, ""));
  }
  return out.join(" ");
}

export function normalizeStatus(raw: unknown): string {
  const m = /^[a-z][a-z-]*/.exec(pyStrip(pyStr(truthy(raw) ? raw : "")).toLowerCase());
  return m ? m[0] : "unknown";
}
