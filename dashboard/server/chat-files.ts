// Files for a chat: which files its sessions wrote (by worktree, with line
// counts), which ones to offer, and safe read and save paths. Every path here is relative to the
// center root, for example projects/demo/goals/t1.md. A path is usable
// only when its real location (symlinks resolved) is inside the chat's
// project or, for a read, inside a worktree the chat's sessions wrote to
// (sessionRoots), so neither ".." nor a symlink can reach anything else.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { attachedGoals, loadChat } from "./chat.ts";
import type { ChatMeta } from "./chat.ts";
import { readIndex } from "./transcript-index.ts";
import { goalWorktrees, isDir, isFile, parseFrontmatter, realpath } from "./util.ts";
import type { Obj } from "./util.ts";
import { orderWorktrees, stageOf } from "../web-src/src/lib/worktree-stage.ts";

const SLUG = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_RESULTS = 50;
const GIT_TIMEOUT_MS = 10_000;

const inside = (dir: string, f: string) => f === dir || f.startsWith(dir + path.sep);

function projectDir(root: string, project: string | null): string | null {
  if (project === null || !SLUG.test(project)) return null;
  try {
    return fs.realpathSync.native(path.join(root, "projects", project));
  } catch {
    return null;
  }
}

/** The snapshot's records of the worktrees the chat's sessions wrote to (Session.worktrees), never a main checkout. */
function writtenRecords(root: string, snap: Obj | null, chatId: string): { dir: string; w: Obj }[] {
  const ids: string[] = snap?.sessions?.find((c: Obj) => c.id === chatId)?.worktrees ?? [];
  const byId = new Map<string, Obj>((snap?.worktrees ?? []).map((w: Obj) => [w.id, w]));
  const out: { dir: string; w: Obj }[] = [];
  for (const id of ids) {
    const w = byId.get(id);
    if (!w || w.is_main || w.missing) continue;
    let dir: string;
    try {
      dir = fs.realpathSync.native(w.path);
    } catch {
      continue;
    }
    // Only projects/<project>/code/<repo>/<worktree> of this center.
    const parts = path.relative(fs.realpathSync.native(root), dir).split(path.sep);
    if (parts.length !== 5 || parts[0] !== "projects" || parts[2] !== "code" || parts[4].toLowerCase() === "main" || !isDir(dir)) continue;
    out.push({ dir, w });
  }
  return out;
}

/** The read roots a chat has beyond its project: its sessions' worktrees, in any project. */
export function sessionRoots(root: string, snap: Obj | null, chatId: string): string[] {
  return writtenRecords(root, snap, chatId).map((r) => r.dir);
}

/** Whether a real path is inside the project, or inside one of the read roots. */
function readable(proj: string | null, roots: string[], real: string): boolean {
  return [...(proj ? [proj] : []), ...roots].some((d) => real !== d && inside(d, real));
}

/** `rel` split into its parts, or null unless it is a relative path under projects/ without "..". */
function relParts(rel: string): string[] | null {
  if (typeof rel !== "string" || !rel || rel.includes("\0") || path.isAbsolute(rel)) return null;
  const parts = rel.split(/[\\/]+/);
  return parts.includes("..") || parts[0] !== "projects" ? null : parts;
}

/**
 * The real path of a file the chat may use, or null. `rel` is relative to the
 * center root. A read may be in the project or in one of `roots`
 * (sessionRoots). A write must be in the project, and also needs a file that
 * is not in a code/<repo>/main reference checkout and not in a .git folder.
 */
export function resolveProjectPath(root: string, project: string | null, rel: string, forWrite: boolean, roots: string[] = []): string | null {
  const parts = relParts(rel);
  if (!parts) return null;
  const proj = projectDir(root, project);
  if (forWrite && (!proj || parts[1] !== project)) return null;
  let real: string;
  try {
    // native: on a case-insensitive disk it returns the on-disk letter case
    real = fs.realpathSync.native(path.join(root, ...parts));
  } catch {
    return null;
  }
  // By name, a path is under the chat's project or under a root; by real location too.
  const byName = parts[1] === project || roots.some((d) => inside(d, path.join(fs.realpathSync.native(root), ...parts)));
  if (!byName || !readable(proj, forWrite ? [] : roots, real) || !isFile(real)) return null;
  if (forWrite) {
    const within = path.relative(proj!, real).split(path.sep);
    const lower = within.map((x) => x.toLowerCase());
    if (lower[0] === "code" && lower[2] === "main") return null;
    if (lower.includes(".git")) return null;
  }
  return real;
}

/** Like resolveProjectPath for a read, but also for a file that was deleted: its diff shows what it held. */
function resolveDiffPath(root: string, project: string | null, rel: string, roots: string[]): string | null {
  const found = resolveProjectPath(root, project, rel, false, roots);
  if (found) return found;
  const parts = relParts(rel);
  if (!parts) return null;
  const full = path.join(root, ...parts);
  if (fs.lstatSync(full, { throwIfNoEntry: false })) return null;
  const real = realpath(full);
  return readable(projectDir(root, project), roots, real) ? real : null;
}

const toRel = (root: string, f: string): string => path.relative(root, f).split(path.sep).join("/");

/** The path as a center-relative path inside projects/<project>/, or null. */
function projectRel(root: string, project: string | null, f: string): string | null {
  const prefix = `projects/${project}/`;
  const lexical = toRel(root, f);
  if (lexical.startsWith(prefix)) return lexical;
  const real = toRel(realpath(root), realpath(f));
  return real.startsWith(prefix) ? real : null;
}

/** The center-relative path of an absolute path the chat may read, or null. */
function readRel(root: string, project: string | null, roots: string[], f: string): string | null {
  const own = projectRel(root, project, f);
  if (own) return own;
  const real = realpath(f);
  return roots.some((d) => inside(d, real)) ? toRel(realpath(root), real) : null;
}

/** Attached goals' goal files, then the project's notes (newest first), then PROJECT.md. */
export function projectDocs(root: string, chat: ChatMeta): string[] {
  const base = `projects/${chat.project}`;
  const out: string[] = [];
  for (const { goal } of attachedGoals(chat)) {
    const [project, name] = goal.split("/");
    if (project !== chat.project || !SLUG.test(name ?? "")) continue;
    if (isFile(path.join(root, base, "goals", `${name}.md`))) out.push(`${base}/goals/${name}.md`);
  }
  const notesDir = path.join(root, base, "notes");
  if (isDir(notesDir)) {
    const notes = fs.readdirSync(notesDir)
      .filter((n) => n.endsWith(".md") && isFile(path.join(notesDir, n)))
      .map((n) => ({ n, t: fs.statSync(path.join(notesDir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t || (a.n < b.n ? -1 : 1));
    for (const { n } of notes) out.push(`${base}/notes/${n}`);
  }
  if (isFile(path.join(root, base, "PROJECT.md"))) out.push(`${base}/PROJECT.md`);
  return out;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** The worktrees of the attached goals (from each goal file's `worktrees:`) that exist on disk. */
function worktreeDirs(root: string, chat: ChatMeta, roots: string[] = []): { dir: string; rel: string; id: string }[] {
  const proj = projectDir(root, chat.project);
  const out: { dir: string; rel: string; id: string }[] = [];
  const seen = new Set<string>();
  for (const { goal } of proj ? attachedGoals(chat) : []) {
    const [project, name] = goal.split("/");
    if (project !== chat.project || !SLUG.test(name ?? "")) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(root, "projects", project, "goals", `${name}.md`), "utf8");
    } catch {
      continue;
    }
    for (const key of goalWorktrees(parseFrontmatter(text))) {
      if (path.isAbsolute(key)) continue;
      const dir = path.join(root, "projects", project, key);
      let real: string;
      try {
        real = fs.realpathSync.native(dir);
      } catch {
        continue;
      }
      if (!inside(proj!, real) || !isDir(real) || seen.has(real)) continue;
      const parts = path.relative(proj!, real).split(path.sep);
      if (parts[0] !== "code" || parts.length !== 3) continue;
      seen.add(real);
      out.push({ dir: real, rel: `projects/${project}/${parts.join("/")}`, id: `${project}/${parts[1]}/${parts[2]}` });
    }
  }
  for (const real of roots) {
    if (seen.has(real)) continue;
    seen.add(real);
    const rel = toRel(realpath(root), real);
    const [, project, , repo, name] = rel.split("/");
    out.push({ dir: real, rel, id: `${project}/${repo}/${name}` });
  }
  return out;
}

/**
 * Case-insensitive substring match on the files (tracked and new) of each
 * attached worktree and each of `roots` (sessionRoots), plus the project docs.
 */
export function searchFiles(root: string, chat: ChatMeta, q: string, roots: string[] = []): string[] {
  const needle = q.toLowerCase();
  const out: string[] = [];
  const add = (p: string, shown: string) => {
    if (out.length < MAX_RESULTS && shown.toLowerCase().includes(needle)) out.push(p);
  };
  const prefix = `projects/${chat.project}/`;
  for (const d of projectDocs(root, chat)) add(d, d.slice(prefix.length));
  for (const wt of worktreeDirs(root, chat, roots)) {
    const listed = git(wt.dir, ["ls-files", "--cached", "--others", "--exclude-standard"]);
    if (listed === null) continue;
    for (const f of listed.split("\n")) if (f) add(`${wt.rel}/${f}`, f);
  }
  return out;
}

/**
 * The center-relative path of the file that a path in the chat names, or null.
 * Agents write absolute paths, or paths relative to a repo or to the project.
 * A ":<line>" or ":<line>:<col>" end is dropped. A relative path is tried in
 * each attached worktree first, then in the project folder, then as a
 * center-relative path. Only files the chat may read count (its project and
 * `roots`, sessionRoots).
 */
export function resolveChatPath(root: string, chat: ChatMeta, p: string, roots: string[] = []): string | null {
  const bare = p.trim().replace(/:\d+(?::\d+)?$/, "");
  if (!bare || bare.includes("\0")) return null;
  const ok = (rel: string) => (resolveProjectPath(root, chat.project, rel, false, roots) ? rel : null);
  if (path.isAbsolute(bare)) {
    const rel = readRel(root, chat.project, roots, bare);
    return rel ? ok(rel) : null;
  }
  const rel = bare.replace(/^\.\//, "");
  for (const wt of worktreeDirs(root, chat, roots)) {
    const found = ok(`${wt.rel}/${rel}`);
    if (found) return found;
  }
  return ok(`projects/${chat.project}/${rel}`) ?? ok(rel);
}

/**
 * The file's changes against its repo's last commit, as a unified diff; an
 * untracked file shows as all added. "" when the file has no changes, null
 * when it is not in a git checkout.
 */
export function fileDiff(root: string, project: string | null, rel: string, roots: string[] = []): string | null {
  const real = resolveDiffPath(root, project, rel, roots);
  if (!real) return null;
  let dir = path.dirname(real);
  while (!isDir(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
  const top = git(dir, ["rev-parse", "--show-toplevel"])?.trim();
  if (!top) return null;
  const inRepo = path.relative(fs.realpathSync.native(top), real).split(path.sep).join("/");
  // A file removed with git rm is out of the index but still in the last commit.
  const tracked = git(top, ["ls-files", "--error-unmatch", "--", inRepo]) !== null
    || git(top, ["cat-file", "-e", `HEAD:${inRepo}`]) !== null;
  if (tracked) return git(top, ["diff", "HEAD", "--no-color", "--no-ext-diff", "--", inRepo]);
  if (git(top, ["check-ignore", "-q", "--", inRepo]) !== null) return "";
  // git diff --no-index exits 1 when the files differ, so read its output from the error.
  try {
    execFileSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--", "/dev/null", inRepo],
      { cwd: top, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
    return "";
  } catch (e: any) {
    return typeof e?.stdout === "string" && e.status === 1 ? e.stdout : null;
  }
}

export interface ChangedFile { path: string; added: number | null; removed: number | null; deleted?: true }
export interface FileGroup { worktree: string | null; repo: string | null; branch: string | null; files: ChangedFile[] }

// Above this an untracked file's lines are not counted.
const COUNT_MAX = 10 << 20;

/** The lines of a new file as git counts them; null for a binary file (a NUL byte near the start) or a very large one. */
function newLines(file: string): number | null {
  try {
    if (fs.statSync(file).size > COUNT_MAX) return null;
    const b = fs.readFileSync(file);
    if (b.subarray(0, 8000).includes(0)) return null;
    let n = 0;
    for (const c of b) if (c === 0x0a) n++;
    return b.length && b[b.length - 1] !== 0x0a ? n + 1 : n;
  } catch {
    return null;
  }
}

/**
 * The files of `paths` (real paths under `dir`) that still exist or still show
 * in git status, with their line counts against the last commit. An untracked
 * file counts as all added; a binary or ignored file has no counts.
 */
function countChanges(root: string, dir: string, paths: string[]): ChangedFile[] {
  if (!paths.length) return [];
  const found = git(dir, ["rev-parse", "--show-toplevel"])?.trim();
  const top = found ? fs.realpathSync.native(found) : null;
  const inRepo = (f: string) => path.relative(top!, f).split(path.sep).join("/");
  const status = new Map<string, string>();
  const tracked = new Set<string>();
  const counts = new Map<string, [number | null, number | null]>();
  if (top) {
    const args = ["--", ...paths.map(inRepo)];
    const run = (a: string[]) => (git(top, ["--literal-pathspecs", ...a, ...args]) ?? "").split("\0").filter(Boolean);
    for (const l of run(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"])) status.set(l.slice(3), l.slice(0, 2));
    for (const f of run(["ls-files", "-z"])) tracked.add(f);
    for (const l of run(["diff", "HEAD", "--numstat", "-z", "--no-renames", "--no-ext-diff"])) {
      const [added, removed, name] = l.split("\t");
      counts.set(name, added === "-" ? [null, null] : [Number(added), Number(removed)]);
    }
  }
  const hasHead = top !== null && git(top, ["rev-parse", "--verify", "-q", "HEAD"]) !== null;
  const out: ChangedFile[] = [];
  for (const f of paths) {
    const name = top ? inRepo(f) : "";
    const state = status.get(name);
    const st = fs.statSync(f, { throwIfNoEntry: false });
    if (st ? !st.isFile() : state === undefined) continue;
    let count = counts.get(name);
    if (!count && st && state === "??") count = [newLines(f), 0];
    else if (!count && tracked.has(name) && state === undefined && hasHead) count = [0, 0];
    const [added, removed] = count ?? [null, null];
    out.push({ path: toRel(realpath(root), f), added, removed: added === null ? null : removed, ...(st ? {} : { deleted: true as const }) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * The files the chat's sessions wrote (their transcript indexes), by worktree
 * in stage order (spec 8.2), then the ones in the project outside any
 * worktree (worktree null). A group without files is left out.
 */
export function changedFiles(root: string, chat: ChatMeta, snap: Obj | null): FileGroup[] {
  const written = new Set<string>();
  for (const row of snap?.harness_sessions ?? []) {
    if (row.chat_id !== chat.chat_id || !SLUG.test(String(row.id))) continue;
    for (const p of Object.keys(readIndex(root, String(row.id))?.writes ?? {})) written.add(realpath(p));
  }
  const records = orderWorktrees(writtenRecords(root, snap, chat.chat_id), (r) => stageOf(r.w as any, (r.w.pr ?? null) as any))
    .map((r) => ({ ...r, paths: [] as string[] }));
  const proj = projectDir(root, chat.project);
  const rest: string[] = [];
  for (const f of written) {
    const record = records.find((r) => inside(r.dir, f));
    if (record) record.paths.push(f);
    // Under code/ but in none of the session's worktrees: a removed worktree or a main checkout.
    else if (proj && inside(proj, f) && f !== proj && path.relative(proj, f).split(path.sep)[0] !== "code") rest.push(f);
  }
  const groups: FileGroup[] = records.map((r) => ({
    worktree: r.w.id, repo: r.w.repo, branch: r.w.branch ?? null, files: countChanges(root, r.dir, r.paths),
  }));
  if (proj) groups.push({ worktree: null, repo: null, branch: null, files: countChanges(root, proj, rest) });
  return groups.filter((g) => g.files.length);
}

/**
 * A file's bytes as text, and the encoding they were read with, or null for a
 * file that is not text. UTF-8 first; then UTF-16 with a byte order mark;
 * then Windows-1252 (a superset of Latin-1) for bytes with no NUL and few
 * control characters. Only plain UTF-8 can be saved back as it was read: a
 * UTF-8 byte order mark ("utf-8-bom") would be lost.
 */
export function decodeText(buf: Uint8Array): { text: string; encoding: string } | null {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) {
    const encoding = b[0] === 0xff ? "utf-16le" : "utf-16be";
    try {
      return { text: new TextDecoder(encoding, { fatal: true }).decode(b), encoding };
    } catch {
      return null;
    }
  }
  if (b.includes(0)) return null;
  try {
    const bom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: bom ? "utf-8-bom" : "utf-8" };
  } catch {
    // not UTF-8: a legacy single-byte text, unless it is mostly control bytes
  }
  let control = 0;
  for (const c of b) if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0x0c && c !== 0x1b) control++;
  if (control > b.length / 20) return null;
  return { text: new TextDecoder("windows-1252").decode(b), encoding: "windows-1252" };
}

/** The type the page may show a binary file as: an image the browser draws, or null (a download). */
export function imageType(file: string): string | null {
  const ext = path.extname(file).slice(1).toLowerCase();
  return ({
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml",
  } as Record<string, string>)[ext] ?? null;
}
