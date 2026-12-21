// Write actions for the dashboard. Each one re-checks state right before it acts.
//
// Data-loss rules (shared by every action that deletes):
//   - never delete uncommitted or untracked files;
//   - never delete a commit that exists only on this machine;
//   - never delete ignored files (such as .env) without the user seeing the
//     exact list first: the caller passes the list it showed, and the action
//     refuses if the list changed;
//   - never act on a worktree or project with an open agent session;
//   - delete a branch only if it still points where it was checked.
import fs from "node:fs";
import path from "node:path";
import type { Obj } from "./util.ts";
import type { Center } from "./scan.ts";
import {
  RuntimeError, ValueError, exists, get, git, gitLimit, isDir, isFile, pyInt, pySlice, pySplitLines, pyStr, pyStrip,
  readTextStrict, realpath, runRaw, sameList, sortedStrs, subdirs, today, truthy,
} from "./util.ts";
import { iconExists } from "./icons.ts";

export const GOAL_STATUSES = ["active", "paused", "done", "abandoned"];
export const PROJECT_STATUSES = ["active", "paused", "done"];
const SLUG = /^[a-z0-9][a-z0-9._-]*$/;
// Only regenerable dependency and tool caches are left out of the confirmation
// list. Build output, .tmp scratch files, and logs can hold hand-made work, so
// the user sees them before they are deleted.
const CACHE_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
  ".vite", ".turbo", ".next", ".nuxt", ".parcel-cache", ".tox", ".DS_Store", ".eslintcache"]);

/** The action would lose data or cannot verify that it would not. Carries the reasons. */
export class Refused extends ValueError {
  blockers: string[];
  ignored: string[] | null; // set when the only problem is ignored files the user has not confirmed
  constructor(message: string, blockers: string[] | null = null, ignored: string[] | null = null) {
    super(message);
    this.blockers = blockers ?? [];
    this.ignored = ignored;
  }
}

// ---------------------------------------------------------------------------
// frontmatter edits (line-level; the rest of the file is untouched)

function writeAtomic(p: string, text: string): void {
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

export function setFrontmatter(p: string, values: Record<string, string>, addMissing = true): void {
  const lines = pySplitLines(readTextStrict(p), true);
  const name = path.basename(p);
  if (!lines.length || pyStrip(lines[0]) !== "---") throw new ValueError(`${name} has no frontmatter`);
  let end: number | null = null;
  for (let i = 1; i < lines.length; i++) {
    if (pyStrip(lines[i]) === "---") {
      end = i;
      break;
    }
  }
  if (end === null) throw new ValueError(`${name} frontmatter is not closed`);
  const seen = new Set<string>();
  for (let i = 1; i < end; i++) {
    for (const [k, v] of Object.entries(values)) {
      if (lines[i].startsWith(`${k}:`)) {
        lines[i] = `${k}: ${v}\n`;
        seen.add(k);
      }
    }
  }
  if (addMissing) {
    lines.splice(end, 0, ...Object.entries(values).filter(([k]) => !seen.has(k)).map(([k, v]) => `${k}: ${v}\n`));
  }
  writeAtomic(p, lines.join(""));
}

/** restore=true puts back an earlier value (the page's Undo), which may be nonstandard. */
export function setGoalStatus(goalFile: string, status: string, restore = false): void {
  if (!GOAL_STATUSES.includes(status) && !(restore && /^[a-z][a-z-]{0,30}$/.test(status))) {
    throw new ValueError(`Status must be one of: ${GOAL_STATUSES.join(", ")}`);
  }
  setFrontmatter(goalFile, { status, updated: today() });
}

export function setProjectStatus(center: Center, slug: string, status: string): string {
  if (!PROJECT_STATUSES.includes(status)) throw new ValueError(`Status must be one of: ${PROJECT_STATUSES.join(", ")}`);
  const pdir = projectDir(center, slug);
  setFrontmatter(path.join(pdir, "PROJECT.md"), { status }, true);
  updateRegistry(center, slug, status);
  return `set project ${slug} to ${status}`;
}

// Project colors are names, not values: the page maps each to a theme token
// (--project-<name>), so a hand-authored theme restyles them all at once.
export const PROJECT_COLORS = ["gray", "red", "orange", "amber", "lime", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];
const ICON_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Set a project's icon (a Lucide icon name or <category>/<name> from icons/) and color in PROJECT.md. */
export function setProjectAppearance(center: Center, slug: string, icon: string, color: string): string {
  if (icon.includes("/")) {
    if (!iconExists(center.root, icon)) throw new ValueError(`No custom icon ${icon} in icons/`);
  } else if (!ICON_NAME.test(icon) || icon.length > 64) {
    throw new ValueError("Icon must be a Lucide icon name, such as folder-git-2, or a custom icon, such as brands/github");
  }
  if (!PROJECT_COLORS.includes(color)) throw new ValueError(`Color must be one of: ${PROJECT_COLORS.join(", ")}`);
  const pdir = projectDir(center, slug);
  setFrontmatter(path.join(pdir, "PROJECT.md"), { icon, color }, true);
  return `Set the icon and color of ${slug}.`;
}

/**
 * Remove a session from the status page: its record and the files the
 * summaries keep. The agent's own transcript stays, so the session can still
 * be resumed. If it runs again, its hook writes a new record.
 */
export function removeSession(center: Center, id: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new ValueError("bad session id");
  const st = path.join(center.root, ".state");
  const rec = path.join(st, "sessions", `${id}.json`);
  if (!isFile(rec)) throw new ValueError("no such session");
  fs.rmSync(rec);
  for (const f of [path.join(st, "session-context", `${id}.txt`), path.join(st, "session-summaries", `${id}.json`)]) {
    fs.rmSync(f, { force: true });
  }
  return `removed session ${id}`;
}

/** The control center's own icon and color: icon= and color= lines in .control-center. */
export function setCenterAppearance(center: Center, icon: string, color: string): string {
  if (icon.includes("/")) {
    if (!iconExists(center.root, icon)) throw new ValueError(`No custom icon ${icon} in icons/`);
  } else if (!ICON_NAME.test(icon) || icon.length > 64) {
    throw new ValueError("Icon must be a Lucide icon name, such as folder-git-2, or a custom icon, such as brands/github");
  }
  if (!PROJECT_COLORS.includes(color)) throw new ValueError(`Color must be one of: ${PROJECT_COLORS.join(", ")}`);
  const file = path.join(center.root, ".control-center");
  if (!isFile(file)) throw new ValueError("This control center has no .control-center file; run bin/bootstrap.sh");
  const want: Record<string, string> = { icon, color };
  const lines = pySplitLines(readTextStrict(file)).filter((ln) => !/^(icon|color)=/.test(ln));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  for (const [k, v] of Object.entries(want)) lines.push(`${k}=${v}`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return "Set the control center's icon and color.";
}

/** Flip the project's row in projects/INDEX.md: | [slug](...) | status | repos | updated |. */
export function updateRegistry(center: Center, slug: string, status: string): void {
  const idx = path.join(center.root, "projects", "INDEX.md");
  if (!isFile(idx)) return;
  const out: string[] = [];
  let changed = false;
  for (let ln of pySplitLines(readTextStrict(idx), true)) {
    if (ln.startsWith(`| [${slug}](`)) {
      const cells = ln.replace(/\n+$/, "").split("|");
      if (cells.length >= 6) {
        cells[2] = ` ${status} `;
        cells[4] = ` ${today()} `;
        ln = cells.join("|") + "\n";
        changed = true;
      }
    }
    out.push(ln);
  }
  if (changed) {
    const tmp = idx.replace(/\.md$/, ".md.tmp");
    fs.writeFileSync(tmp, out.join(""));
    fs.renameSync(tmp, idx);
  }
}

export function projectDir(center: Center, slug: string): string {
  if (!SLUG.test(slug || "")) throw new ValueError("bad project slug");
  const p = path.join(center.root, "projects", slug);
  if (!isFile(path.join(p, "PROJECT.md"))) throw new ValueError("no such project");
  return p;
}

// ---------------------------------------------------------------------------
// what a deletion would lose

/** Ignored files under path that are not caches. null means the check failed. */
export async function ignoredFiles(p: string): Promise<string[] | null> {
  const r = await runRaw(["git", "-C", p, "status", "--porcelain=v1", "--ignored", "-z"], { timeout: 60, limit: gitLimit });
  if (r.error !== null || r.code !== 0) return null;
  const out: string[] = [];
  for (const ent of r.stdout.toString("utf8").split("\0")) {
    if (!ent.startsWith("!! ")) continue;
    const rel = ent.slice(3);
    const parts = rel.replace(/\/+$/, "").split("/").filter((x) => x);
    if (parts.some((x) => CACHE_DIRS.has(x) || x.endsWith(".pyc"))) continue;
    out.push(rel);
  }
  return out;
}

/**
 * Ignored files a worktree removal would delete that main does not also hold.
 *
 * Env files copied by wt-new are fine when main holds an identical copy.
 */
export async function ignoredAtRisk(p: string, main: string): Promise<string[] | null> {
  const files = await ignoredFiles(p);
  if (files === null) return null;
  const risky: string[] = [];
  for (const rel of files) {
    const mine = path.join(p, rel);
    const theirs = path.join(main, rel);
    if (isFile(mine) && isFile(theirs)) {
      try {
        if (fs.readFileSync(mine).equals(fs.readFileSync(theirs))) continue;
      } catch {
        // unreadable: count it as at risk
      }
    }
    risky.push(rel);
  }
  return risky;
}

/** Reasons a code/<repo>/main clone cannot be deleted without losing work. */
export async function cloneBlockers(main: string): Promise<string[]> {
  const out: string[] = [];
  const [[okS, st], [okN, n], [okT, stash]] = await Promise.all([
    git(main, ["--no-optional-locks", "status", "--porcelain=v1"]),
    git(main, ["rev-list", "--count", "--branches", "--not", "--remotes=origin"]),
    git(main, ["stash", "list"]),
  ]);
  if (!okS) out.push("could not read git status");
  else if (st) out.push(`${pySplitLines(st).length} uncommitted or untracked files`);
  if (!okN) out.push("could not check for unpushed commits");
  else if (pyInt(n || "0")) out.push(`${n} commits on local branches are not on origin`);
  if (okT && stash) out.push(`${pySplitLines(stash).length} stash entries`);
  return out;
}

export function openSessions(snap: Obj, worktreeId: string | null = null, project: string | null = null): Obj[] {
  return snap.sessions.filter((s: Obj) => s.state !== "ended" && s.state !== "lost"
    && ((truthy(worktreeId) && get(s, "worktree_id") === worktreeId) || (truthy(project) && get(s, "project") === project)));
}

export function defaultBranch(snap: Obj, w: Obj): string {
  for (const r of snap.repos) {
    if (r.name === w.repo && r.projects.includes(w.project)) return truthy(r.default_branch) ? r.default_branch : "main";
  }
  return "main";
}

// ---------------------------------------------------------------------------
// worktrees

async function removeWorktreeChecked(center: Center, snap: Obj, w: Obj, allowIgnored: string[] | null = null): Promise<string> {
  const cl: Obj = w.cleanup || {};
  if (w.is_main || !truthy(cl.safe)) throw new Refused(`not safe to remove: ${pyStr(get(cl, "reason"))}`);
  const codeDir = realpath(path.join(center.root, "projects", w.project, "code", w.repo));
  const main = path.join(codeDir, "main");
  if (path.dirname(realpath(w.path)) !== codeDir) {
    throw new Refused(`only worktrees directly under projects/${w.project}/code/${w.repo}/ can be removed here`);
  }
  const live = openSessions(snap, w.id);
  if (live.length) throw new Refused(`a session is still open in this worktree (${pySlice(pyStr(live[0].id), 8)}); end it first`);
  const branch: string | null = get(w, "branch");
  const expect: string | null = get(w.head, "sha");
  if (w.missing) {
    // drops this worktree's record only (prune would drop every missing one)
    const [ok, out] = await git(main, ["worktree", "remove", w.path]);
    if (!ok) throw new RuntimeError(out);
  } else {
    const risky = await ignoredAtRisk(w.path, main);
    if (risky === null) throw new Refused("could not list ignored files; not removing");
    if (risky.length && !sameList(risky, allowIgnored ?? [])) {
      const more = risky.length > 3 ? ` and ${risky.length - 3} more` : "";
      throw new Refused("this would delete ignored files that main does not have: "
        + risky.slice(0, 3).join(", ") + more, null, risky);
    }
    const [ok, nowHead] = await git(w.path, ["rev-parse", "HEAD"]);
    if (!ok || (truthy(expect) && nowHead !== expect)) {
      throw new Refused("the worktree changed since it was checked; refresh and try again");
    }
    // no --force: git refuses modified or untracked files; ignored files go with the folder
    const [ok2, out] = await git(main, ["worktree", "remove", w.path]);
    if (!ok2) throw new RuntimeError(out);
  }
  let msg = `removed ${w.rel}`;
  if (truthy(branch) && truthy(expect) && !["main", "master", defaultBranch(snap, w)].includes(branch!)) {
    const [ok] = await git(main, ["update-ref", "-d", `refs/heads/${branch}`, expect!]); // only if unmoved
    if (ok) msg += ` and deleted local branch ${branch}`;
  }
  return msg;
}

/** Remove one worktree after re-checking, from fresh local state, that nothing is lost. */
export async function removeWorktree(center: Center, wtId: string, allowIgnored: string[] | null = null): Promise<string> {
  const snap = await center.scan(wtId.split("/")[0]);
  const found = snap.worktrees.filter((x: Obj) => x.id === wtId);
  if (!found.length) throw new Refused("worktree not found");
  if (found.length > 1) throw new Refused("two worktrees share this id; remove it with git worktree remove");
  return removeWorktreeChecked(center, snap, found[0], allowIgnored);
}

// ---------------------------------------------------------------------------
// clones and projects

/**
 * Reasons a code/<repo> folder cannot be deleted. Git only knows about its
 * registered worktrees, so anything else in the folder (a goal folder whose
 * record was pruned, a copy, a failed clone without main) is unknown work.
 * `expected` names the worktree folders that will be removed first.
 */
async function folderBlockers(rdir: string, label: string, expected: string[] = []): Promise<string[]> {
  const main = path.join(rdir, "main");
  const out = folderLayoutBlockers(rdir, label, expected);
  if (exists(path.join(main, ".git"))) out.push(...(await cloneBlockers(main)).map((x) => `${label}/main: ${x}`));
  return out;
}

/** The folder part of folderBlockers: a git clone in main, and nothing else but the expected worktrees. */
function folderLayoutBlockers(rdir: string, label: string, expected: string[] = []): string[] {
  const out: string[] = [];
  const main = path.join(rdir, "main");
  if (!exists(path.join(main, ".git"))) {
    out.push(`${label}/main is not a git clone, so its contents cannot be checked; remove it by hand`);
  }
  let entries: string[] = [];
  try { entries = fs.readdirSync(rdir); } catch { out.push(`${label}: could not list the folder`); }
  const extra = entries.filter((e) => e !== "main" && !expected.includes(e) && e !== ".DS_Store");
  if (extra.length) out.push(`${label} holds folders git does not track as worktrees: ${extra.slice(0, 4).join(", ")}${extra.length > 4 ? ", and more" : ""}`);
  return out;
}

/**
 * Progress of a check, one call per step as it starts and ends, so the page
 * can show each step. Step ids are fixed per check; the page names them.
 * clone:   scan, worktrees, folder, commits, ignored
 * project: scan, sessions, worktrees, clones
 */
export type Progress = (step: string, state: "running" | "done" | "blocked", detail?: string[]) => void;
const noProgress: Progress = () => {};
/** Run one step: report it running, then done, or blocked with the blockers it found. */
async function step(progress: Progress, id: string, f: () => Promise<string[]> | string[]): Promise<string[]> {
  progress(id, "running");
  const found = await f();
  progress(id, found.length ? "blocked" : "done", found.length ? found : undefined);
  return found;
}

/** The last check right before a clone folder is deleted: nothing may have changed since the user confirmed. */
async function recheckBeforeDelete(rdir: string, label: string, prefix: string, confirmed: string[]): Promise<void> {
  const blockers = await folderBlockers(rdir, label);
  if (blockers.length) throw new Refused(`stopped before deleting ${label}: ` + blockers.join("; "), blockers);
  const ig = await ignoredFiles(path.join(rdir, "main"));
  if (ig === null) throw new Refused(`stopped before deleting ${label}: could not list ignored files`);
  const now = ig.map((x) => `${prefix}${x}`);
  const want = confirmed.filter((x) => x.startsWith(prefix));
  if (!sameList(now, want)) throw new Refused(`stopped before deleting ${label}: its ignored files changed; review them again`, null, now);
}

export async function cloneCheck(center: Center, slug: string, repo: string, snap: Obj | null = null, progress: Progress = noProgress): Promise<Obj> {
  const pdir = projectDir(center, slug);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(repo || "")) throw new ValueError("bad repo name");
  const rdir = realpath(path.join(pdir, "code", repo));
  if (path.dirname(rdir) !== realpath(path.join(pdir, "code")) || !isDir(rdir)) throw new ValueError("no such clone");
  const blockers: string[] = [];
  let ignored: string[] = [];
  let s0: Obj = snap;
  await step(progress, "scan", async () => { s0 = snap ?? await center.scan(slug); return []; });
  const others = s0.worktrees.filter((w: Obj) => w.repo === repo && !w.is_main);
  blockers.push(...await step(progress, "worktrees", () => (others.length
    ? [`${others.length} ${others.length === 1 ? "worktree still exists" : "worktrees still exist"}: ` + others.slice(0, 4).map((w: Obj) => w.name).join(", ")]
    : [])));
  const main = path.join(rdir, "main");
  blockers.push(...await step(progress, "folder", () => folderLayoutBlockers(rdir, `code/${repo}`, others.map((w: Obj) => path.basename(w.path)))));
  const isGit = exists(path.join(main, ".git"));
  blockers.push(...await step(progress, "commits", async () => (isGit ? (await cloneBlockers(main)).map((x) => `code/${repo}/main: ${x}`) : [])));
  blockers.push(...await step(progress, "ignored", async () => {
    if (!isGit) return [];
    const ig = await ignoredFiles(main);
    if (ig === null) return ["could not list ignored files"];
    ignored = ig.map((x) => `${repo}/main/${x}`);
    return [];
  }));
  return { project: slug, repo, path: rdir, blockers, ignored };
}

export async function removeClone(center: Center, slug: string, repo: string, allowIgnored: string[] | null = null): Promise<string> {
  const chk = await cloneCheck(center, slug, repo);
  if (chk.blockers.length) throw new Refused("clone cannot be removed: " + chk.blockers.join("; "), chk.blockers);
  if (!sameList(chk.ignored, allowIgnored ?? [])) {
    throw new Refused("ignored files would be deleted; review them and confirm", null, chk.ignored);
  }
  await recheckBeforeDelete(chk.path, `code/${repo}`, `${repo}/main/`, chk.ignored);
  fs.rmSync(chk.path, { recursive: true });
  try {
    fs.rmdirSync(path.dirname(chk.path)); // only if now empty
  } catch {
    // not empty
  }
  return `Removed projects/${slug}/code/${repo}.`;
}

/** Everything archiving would do, and everything that blocks it. */
export async function projectCheck(center: Center, slug: string, progress: Progress = noProgress): Promise<Obj> {
  const pdir = projectDir(center, slug);
  let snap: Obj = null;
  await step(progress, "scan", async () => { snap = await center.scan(slug); return []; });
  const blockers: string[] = [];
  let ignored: string[] = [];
  blockers.push(...await step(progress, "sessions", () => openSessions(snap, null, slug).map((s: Obj) =>
    `a session is open in this project (${pySlice(pyStr(s.id), 8)}, ${pyStr(truthy(s.worktree_id) ? s.worktree_id : s.cwd)})`)));
  const wts = snap.worktrees.filter((w: Obj) => !w.is_main && w.project === slug);
  blockers.push(...await step(progress, "worktrees", async () => {
    const out: string[] = [];
    for (const w of wts) {
      const cl: Obj = w.cleanup || {};
      if (!truthy(cl.safe)) {
        out.push(`${w.rel}: ${pyStr(get(cl, "reason"))}`);
      } else if (!w.missing) {
        const risky = await ignoredAtRisk(w.path, path.join(path.dirname(w.path), "main"));
        if (risky === null) out.push(`${w.rel}: could not list ignored files`);
        else ignored.push(...risky.map((x) => `${w.repo}/${w.name}/${x}`));
      }
    }
    return out;
  }));
  const clones: string[] = [];
  const code = path.join(pdir, "code");
  blockers.push(...await step(progress, "clones", async () => {
    const out: string[] = [];
    if (!isDir(code)) return out;
    for (const r of sortedStrs(subdirs(code))) {
      const main = path.join(code, r, "main");
      const expected = wts.filter((w: Obj) => w.repo === r).map((w: Obj) => path.basename(w.path));
      out.push(...await folderBlockers(path.join(code, r), `code/${r}`, expected));
      if (exists(path.join(main, ".git"))) {
        const ig = await ignoredFiles(main);
        if (ig === null) out.push(`code/${r}/main: could not list ignored files`);
        else ignored.push(...ig.map((x) => `${r}/main/${x}`));
      }
      clones.push(r);
    }
    return out;
  }));
  const goalFiles = snap.goals.filter((t: Obj) => truthy(t.goal) && t.project === slug);
  const openGoals = goalFiles.filter((t: Obj) => t.status !== "done" && t.status !== "abandoned").map((t: Obj) => t.goal);
  const text = readTextStrict(path.join(pdir, "PROJECT.md"));
  const m = /^##\s+Outcome\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text);
  const outcome = m ? pyStrip(m[1].replace(/<!--[\s\S]*?-->/g, "")) : "";
  ignored = sortedStrs(ignored);
  return {
    project: slug, blockers, ignored,
    worktrees: wts.map((w: Obj) => w.id), clones, open_goals: openGoals,
    outcome_missing: !outcome, _snap: snap,
  };
}

/**
 * The mechanical half of /finish-project: remove code, mark docs done.
 *
 * It does not write the Outcome, promote learnings, or touch the tracker;
 * /finish-project does those with an agent.
 */
export async function archiveProject(center: Center, slug: string, allowIgnored: string[] | null = null): Promise<string> {
  const chk = await projectCheck(center, slug);
  if (chk.blockers.length) throw new Refused("project cannot be finished yet", chk.blockers);
  if (!sameList(chk.ignored, allowIgnored ?? [])) {
    throw new Refused("ignored files would be deleted; review them and confirm", null, chk.ignored);
  }
  const snap = chk._snap;
  const pdir = projectDir(center, slug);
  const done: string[] = [];
  for (const w of snap.worktrees.filter((x: Obj) => chk.worktrees.includes(x.id))) {
    const prefix = `${w.repo}/${w.name}/`;
    const rel = chk.ignored.filter((x: string) => x.startsWith(prefix)).map((x: string) => x.slice(prefix.length));
    const risky = w.missing ? [] : await ignoredAtRisk(w.path, path.join(path.dirname(w.path), "main"));
    done.push(await removeWorktreeChecked(center, snap, w, sameList(risky ?? [], rel) ? risky : rel));
  }
  for (const r of chk.clones) {
    const rdir = path.join(pdir, "code", r);
    const main = path.join(rdir, "main");
    const [ok, out] = await git(main, ["worktree", "list", "--porcelain"]);
    if (!ok || pySplitLines(out).filter((ln) => ln.startsWith("worktree ")).length > 1) {
      throw new RuntimeError(`code/${r} still has worktrees; stopped before deleting it`);
    }
    await recheckBeforeDelete(rdir, `code/${r}`, `${r}/main/`, chk.ignored);
    fs.rmSync(rdir, { recursive: true });
    done.push(`removed code/${r}`);
  }
  try {
    fs.rmdirSync(path.join(pdir, "code"));
  } catch {
    // not empty, or already gone
  }
  const date = today();
  let marked = 0;
  for (const t of snap.goals) {
    if (truthy(t.goal) && t.project === slug && t.status !== "done" && t.status !== "abandoned") {
      setFrontmatter(t.goal_path, { status: "done", updated: date });
      marked++;
    }
  }
  setFrontmatter(path.join(pdir, "PROJECT.md"), { status: "done" });
  updateRegistry(center, slug, "done");
  let msg = `Finished ${slug}. Removed ${done.length} folders and marked ${marked} goals done.`;
  if (chk.outcome_missing) msg += " The Outcome section is empty. Run /finish-project to write it.";
  return msg;
}
