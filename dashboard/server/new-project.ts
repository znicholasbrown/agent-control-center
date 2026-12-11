// Create a project from the status page: the same steps as the
// /start-project skill (skills/start-project/SKILL.md). Write PROJECT.md,
// notes/INDEX.md, and a project-setup handoff from templates/, add the row to
// projects/INDEX.md, clone each repo blobless into code/<repo>/main, then
// push the new docs with bin/sync.sh push.
//
// A failed clone does not stop the rest: its manifest entry stays, and the
// next /resume-project clones it. A failed push is reported; the next agent
// session pushes the docs when it ends.
import fs from "node:fs";
import path from "node:path";
import type { Center } from "./scan.ts";
import type { Progress } from "./actions.ts";
import { PROJECT_COLORS } from "./actions.ts";
import { iconExists } from "./icons.ts";
import { ValueError, git, isDir, isFile, netLimit, parseFrontmatter, readText, run, subdirs, today } from "./util.ts";

const SLUG = /^[a-z0-9][a-z0-9._-]*$/;
const REPO_NAME = /^[A-Za-z0-9._-]+$/;
const ICON_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CLONE_TIMEOUT = 900;   // seconds; a large repo on a slow link

export interface NewProject {
  name: string;
  slug: string;
  goal: string;
  repos: { name: string; remote: string }[];
  extends: string | null;
  tracker: string | null;    // a URL or id; null leaves the question for an agent to ask
  icon: string;
  color: string;
}

export interface Created { slug: string; cloned: string[]; failed: { repo: string; error: string }[]; pushed: boolean; push_error: string | null }

/** The repo name a remote suggests: the last path part, without .git. */
export function repoName(remote: string): string {
  return remote.replace(/\/+$/, "").split(/[/:]/).pop()!.replace(/\.git$/, "");
}

/** Check and normalize what the form sent. Throws ValueError with a message for the form. */
export function validate(center: Center, body: any): NewProject {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = text(body.name);
  if (!name) throw new ValueError("Enter a project name.");
  if (name.length > 100 || /["\\\n\r]/.test(name)) throw new ValueError("The name must be one line, at most 100 characters, with no quotes or backslashes.");
  const slug = text(body.slug);
  if (!SLUG.test(slug) || slug.length > 64) throw new ValueError("The slug must use lowercase letters, digits, dots, dashes, or underscores.");
  if (fs.existsSync(path.join(center.root, "projects", slug))) throw new ValueError(`A project named ${slug} exists. Choose another slug.`);
  const goal = text(body.goal);
  if (goal.length > 2000) throw new ValueError("The goal is too long.");

  const repos: { name: string; remote: string }[] = [];
  for (const r of Array.isArray(body.repos) ? body.repos : []) {
    const remote = text(r?.remote);
    if (!remote) continue;
    // A remote that starts with "-" would read as a git option.
    if (/\s/.test(remote) || remote.startsWith("-") || remote.length > 500) throw new ValueError(`Not a git remote: ${remote}`);
    const rn = text(r?.name) || repoName(remote);
    if (!REPO_NAME.test(rn)) throw new ValueError(`Not a usable repo name: ${rn}`);
    if (repos.some((x) => x.name === rn)) throw new ValueError(`Two repos are named ${rn}. Give one another name.`);
    repos.push({ name: rn, remote });
  }

  const ext = text(body.extends) || null;
  if (ext && (!SLUG.test(ext) || !isFile(path.join(center.root, "projects", ext, "PROJECT.md")))) throw new ValueError(`No project ${ext} to extend.`);
  const tracker = text(body.tracker) || null;
  if (tracker && (/\s/.test(tracker) || tracker.length > 500)) throw new ValueError("The tracker link must be one URL or id.");

  const icon = text(body.icon) || "folder";
  if (icon.includes("/") ? !iconExists(center.root, icon) : !ICON_NAME.test(icon)) throw new ValueError(`Unknown icon ${icon}.`);
  const color = text(body.color) || freeColor(center);
  if (!PROJECT_COLORS.includes(color)) throw new ValueError(`Color must be one of: ${PROJECT_COLORS.join(", ")}`);
  return { name, slug, goal, repos, extends: ext, tracker, icon, color };
}

/** A color no active project uses, where one is left. */
export function freeColor(center: Center): string {
  const used = new Set<string>();
  const pdir = path.join(center.root, "projects");
  for (const s of isDir(pdir) ? subdirs(pdir) : []) {
    try {
      const fm = parseFrontmatter(readText(path.join(pdir, s, "PROJECT.md")));
      if ((fm.status ?? "active") === "active" && typeof fm.color === "string") used.add(fm.color);
    } catch { /* not a project */ }
  }
  return PROJECT_COLORS.find((c) => c !== "gray" && !used.has(c)) ?? "blue";
}

function trackerType(t: string): string {
  if (/linear\.app/.test(t)) return "linear";
  if (/github\.com/.test(t)) return "github";
  if (/atlassian\.net|jira/i.test(t)) return "jira";
  if (/^[A-Z][A-Z0-9]+-\d+$/.test(t)) return "linear";
  return "other";
}

/** PROJECT.md text, in the shape of templates/PROJECT.md. */
export function manifest(p: NewProject, date: string, branches: Map<string, string> = new Map()): string {
  const lines = [
    "---",
    `name: ${p.name}`,
    `slug: ${p.slug}`,
    "status: active",
    `created: ${date}`,
    `icon: ${p.icon}`,
    `color: ${p.color}`,
    `extends: ${p.extends ?? "null"}`,
  ];
  if (p.tracker) lines.push("tracker:", `  type: ${trackerType(p.tracker)}`, `  project: ${p.tracker}`);
  if (p.repos.length) {
    lines.push("repos:");
    for (const r of p.repos) lines.push(`  - name: ${r.name}`, `    remote: ${r.remote}`, `    default_branch: ${branches.get(r.name) ?? "main"}`);
  } else {
    lines.push("repos: []");
  }
  lines.push("---", "", `# ${p.name}`, "", "## Goal", "", p.goal || "<!-- One or two sentences: what does done look like? -->", "",
    "## Links", "", p.tracker ? `- Tracker: ${p.tracker}` : "<!-- Tickets, design docs, dashboards. -->", "",
    "## Outcome", "", "<!-- Filled by /finish-project: what shipped (PRs), key decisions,", "     explicit loose ends. Empty while the project is active. -->", "");
  return lines.join("\n");
}

function fromTemplate(center: Center, file: string, vars: Record<string, string>): string {
  let t = readText(path.join(center.root, "templates", file));
  for (const [k, v] of Object.entries(vars)) t = t.split(`{{${k}}}`).join(v);
  return t;
}

/** Write the files and the registry row. Nothing is written when a check fails. */
export function scaffold(center: Center, p: NewProject, date = today()): string {
  const projects = path.join(center.root, "projects");
  const dir = path.join(projects, p.slug);
  const notes = fromTemplate(center, "notes-index.md", { PROJECT_NAME: p.name });
  let handoff = fromTemplate(center, "handoff.md", { TASK_SLUG: "project-setup", PROJECT_SLUG: p.slug, DATE: date });
  if (p.goal) handoff = handoff.replace("<!-- What this task is trying to achieve. -->", p.goal);
  fs.mkdirSync(dir);   // not recursive: fails if another request made it first
  for (const d of ["handoffs", "notes", "code"]) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, "PROJECT.md"), manifest(p, date));
  fs.writeFileSync(path.join(dir, "notes", "INDEX.md"), notes);
  fs.writeFileSync(path.join(dir, "handoffs", "project-setup.md"), handoff);
  const idx = path.join(projects, "INDEX.md");
  if (isFile(idx)) {
    let t = readText(idx);
    if (!t.endsWith("\n")) t += "\n";
    fs.writeFileSync(idx, t + `| [${p.slug}](${p.slug}/PROJECT.md) | active | ${p.repos.map((r) => r.name).join(", ")} | ${date} |\n`);
  }
  return dir;
}

export async function createProject(center: Center, body: any, progress: Progress): Promise<Created> {
  const p = validate(center, body);
  const date = today();
  progress("write", "running");
  const dir = scaffold(center, p, date);
  progress("write", "done");

  const cloned: string[] = [];
  const failed: { repo: string; error: string }[] = [];
  const branches = new Map<string, string>();
  for (const r of p.repos) {
    const step = `clone:${r.name}`;
    progress(step, "running");
    const dest = path.join(dir, "code", r.name, "main");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const [ok, out] = await run(["git", "clone", "--filter=blob:none", "--config", "maintenance.auto=false", "--", r.remote, dest], { timeout: CLONE_TIMEOUT, limit: netLimit });
    if (!ok) {
      failed.push({ repo: r.name, error: out.split("\n").slice(-2).join(" ") });
      progress(step, "blocked", [out.split("\n").slice(-2).join(" ")]);
      continue;
    }
    const [okB, head] = await git(dest, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    if (okB && head.startsWith("origin/")) branches.set(r.name, head.slice("origin/".length));
    cloned.push(r.name);
    progress(step, "done");
  }
  // The real default branches, now that the clones know them.
  if (branches.size) fs.writeFileSync(path.join(dir, "PROJECT.md"), manifest(p, date, branches));

  progress("push", "running");
  const [pushed, pushOut] = await run([path.join(center.root, "bin", "sync.sh"), "push"], { timeout: 120, limit: netLimit, cwd: center.root });
  progress("push", pushed ? "done" : "blocked", pushed ? undefined : [pushOut.split("\n").slice(-2).join(" ")]);
  return { slug: p.slug, cloned, failed, pushed, push_error: pushed ? null : pushOut };
}

/** Repos in any project's manifest, for the form's suggestions; and each project's repos, for "extends". */
export function formInfo(center: Center): Record<string, unknown> {
  const pdir = path.join(center.root, "projects");
  const repos = new Map<string, { name: string; remote: string; projects: string[] }>();
  const projects: { slug: string; name: string; repos: { name: string; remote: string }[] }[] = [];
  for (const s of isDir(pdir) ? subdirs(pdir) : []) {
    let fm: any;
    try {
      fm = parseFrontmatter(readText(path.join(pdir, s, "PROJECT.md")));
    } catch {
      continue;
    }
    const list = (Array.isArray(fm.repos) ? fm.repos : [])
      .filter((r: any) => r && typeof r.name === "string" && typeof r.remote === "string")
      .map((r: any) => ({ name: r.name, remote: r.remote }));
    projects.push({ slug: s, name: typeof fm.name === "string" ? fm.name : s, repos: list });
    for (const r of list) {
      const k = r.remote;
      if (!repos.has(k)) repos.set(k, { ...r, projects: [] });
      repos.get(k)!.projects.push(s);
    }
  }
  return { color: freeColor(center), repos: [...repos.values()].sort((a, b) => a.name.localeCompare(b.name)), projects };
}
