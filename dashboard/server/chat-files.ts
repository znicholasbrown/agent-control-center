// Files for a chat: which project files the agents touched, which ones to
// offer, and safe read and save paths. Every path here is relative to the
// center root, for example projects/demo/goals/t1.md. A path is usable
// only when its real location (symlinks resolved) is inside the chat's
// project, so neither ".." nor a symlink can reach another project.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { attachedGoals, readChat } from "./chat.ts";
import type { ChatMeta } from "./chat.ts";
import { chatDispatches, readItems } from "./dispatch.ts";
import { goalWorktrees, isDir, isFile, parseFrontmatter, realpath } from "./util.ts";

const SLUG = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_RESULTS = 50;
const GIT_TIMEOUT_MS = 10_000;

const inside = (dir: string, f: string) => f === dir || f.startsWith(dir + path.sep);

function projectDir(root: string, project: string): string | null {
  if (!SLUG.test(project)) return null;
  try {
    return fs.realpathSync.native(path.join(root, "projects", project));
  } catch {
    return null;
  }
}

/**
 * The real path of a file in the project, or null. `rel` is relative to the
 * center root. A write also needs an existing regular file that is not in a
 * code/<repo>/main reference checkout and not in a .git folder.
 */
export function resolveProjectPath(root: string, project: string, rel: string, forWrite: boolean): string | null {
  if (typeof rel !== "string" || !rel || rel.includes("\0") || path.isAbsolute(rel)) return null;
  const parts = rel.split(/[\\/]+/);
  if (parts.includes("..")) return null;
  if (parts[0] !== "projects" || parts[1] !== project) return null;
  const proj = projectDir(root, project);
  if (!proj) return null;
  let real: string;
  try {
    // native: on a case-insensitive disk it returns the on-disk letter case
    real = fs.realpathSync.native(path.join(root, ...parts));
  } catch {
    return null;
  }
  if (!inside(proj, real) || real === proj) return null;
  if (!isFile(real)) return null;
  if (forWrite) {
    const within = path.relative(proj, real).split(path.sep);
    const lower = within.map((x) => x.toLowerCase());
    if (lower[0] === "code" && lower[2] === "main") return null;
    if (lower.includes(".git")) return null;
  }
  return real;
}

const toRel = (root: string, f: string): string => path.relative(root, f).split(path.sep).join("/");

/** The path as a center-relative path inside projects/<project>/, or null. */
function projectRel(root: string, project: string, f: string): string | null {
  const prefix = `projects/${project}/`;
  const lexical = toRel(root, f);
  if (lexical.startsWith(prefix)) return lexical;
  const real = toRel(realpath(root), realpath(f));
  return real.startsWith(prefix) ? real : null;
}

export interface RecentFile { path: string; action: "read" | "edit"; agent: string; at: string }

/** Files the chat's agents read or edited: newest first, the newest action per path, at most 50. */
export function recentFiles(root: string, chatId: string): RecentFile[] {
  const chat = readChat(root, chatId);
  if (!chat) return [];
  const rows: RecentFile[] = [];
  for (const view of chatDispatches(root, chatId)) {
    for (const item of readItems(root, view.id)) {
      if (item.type !== "tool" || !item.paths || !item.action) continue;
      for (const p of item.paths) {
        const rel = projectRel(root, chat.project, path.resolve(view.meta.cwd || root, p));
        if (rel) rows.push({ path: rel, action: item.action, agent: view.meta.agent, at: item.at });
      }
    }
  }
  rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const seen = new Set<string>();
  const out: RecentFile[] = [];
  for (const r of rows) {
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    out.push(r);
    if (out.length === MAX_RESULTS) break;
  }
  return out;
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

export interface ChatWorktree { id: string; path: string; dirty: number }

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** The worktrees of the attached goals (from each goal file's `worktrees:`) that exist on disk. */
function worktreeDirs(root: string, chat: ChatMeta): { dir: string; rel: string; id: string }[] {
  const proj = projectDir(root, chat.project);
  if (!proj) return [];
  const out: { dir: string; rel: string; id: string }[] = [];
  const seen = new Set<string>();
  for (const { goal } of attachedGoals(chat)) {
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
      if (!inside(proj, real) || !isDir(real) || seen.has(real)) continue;
      const parts = path.relative(proj, real).split(path.sep);
      if (parts[0] !== "code" || parts.length !== 3) continue;
      seen.add(real);
      out.push({ dir: real, rel: `projects/${project}/${parts.join("/")}`, id: `${project}/${parts[1]}/${parts[2]}` });
    }
  }
  return out;
}

export function chatWorktrees(root: string, chat: ChatMeta): ChatWorktree[] {
  return worktreeDirs(root, chat).map(({ dir, rel, id }) => {
    const status = git(dir, ["status", "--porcelain"]);
    // Like the status page: untracked files are not counted.
    return { id, path: rel, dirty: status ? status.split("\n").filter((l) => l && !l.startsWith("??")).length : 0 };
  });
}

/**
 * Case-insensitive substring match on the files (tracked and new) of each
 * attached worktree, plus the project docs. With `within` (a worktree's
 * center-relative path, as chatWorktrees gives it), only that worktree's
 * files: the page lists one worktree this way.
 */
export function searchFiles(root: string, chat: ChatMeta, q: string, within?: string): string[] {
  const needle = q.toLowerCase();
  const out: string[] = [];
  const add = (p: string, shown: string) => {
    if (out.length < MAX_RESULTS && shown.toLowerCase().includes(needle)) out.push(p);
  };
  const prefix = `projects/${chat.project}/`;
  if (within === undefined) for (const d of projectDocs(root, chat)) add(d, d.slice(prefix.length));
  for (const wt of worktreeDirs(root, chat)) {
    if (within !== undefined && wt.rel !== within) continue;
    const listed = git(wt.dir, ["ls-files", "--cached", "--others", "--exclude-standard"]);
    if (listed === null) continue;
    for (const f of listed.split("\n")) if (f) add(`${wt.rel}/${f}`, f);
  }
  return out;
}
