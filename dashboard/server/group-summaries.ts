// Goal and project summaries: at most two sentences each.
//
// The server runs the summarizer command (summarizer.ts; the same settings,
// default, limits, and queue) with a prompt file and the context on stdin, and
// saves the reply to .state/goal-summaries/<project>__<goal>.json or
// .state/project-summaries/<project>.json. Only an active goal or project gets
// a run. A run is due when a goal file's text changed or a session has newer
// activity, and the minimum interval since the last run is over. Session
// summaries run first.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promptFile, readSummary, resolveCommand, runPrompt, type Summarizer } from "./summarizer.ts";
import type { Obj } from "./util.ts";
import { iso, now, parseTime, readText, section } from "./util.ts";

const GOAL_PROMPT = promptFile("goal-summary-prompt.md");
const PROJECT_PROMPT = promptFile("project-summary-prompt.md");
const MAX_SUMMARY = 300;
const MAX_BODY = 4000;       // characters of a goal file that go to the command
const MAX_ITEMS = 10;        // sessions of a goal, or goals of a project
export const GOAL_INTERVAL = 15 * 60;      // seconds between two runs, at least
export const PROJECT_INTERVAL = 30 * 60;

/** What a run covered: the newest session activity and a hash of the goal file text. */
interface Seen { activityAt: number | null; hash: string }
interface Covered { activity_at: number; body_hash: string; ran_at: number }
interface Stored extends Covered { text: string | null; at: string | null; error?: string }

const goalFile = (root: string, project: string, goal: string) => path.join(root, ".state", "goal-summaries", `${project}__${goal}.json`);
const projectFile = (root: string, project: string) => path.join(root, ".state", "project-summaries", `${project}.json`);

// A result that could not be written, so that the same input does not run again after each job.
const unsaved = new Map<string, Stored>();

function readStored(file: string): Stored | null {
  const kept = unsaved.get(file);
  if (kept) return kept;
  try {
    const s = JSON.parse(readText(file));
    return s && typeof s === "object" ? s : null;
  } catch {
    return null;
  }
}

/** What the page shows: the stored text and when it was written. */
function view(file: string): { text: string; at: string } | null {
  const s = readStored(file);
  return s?.text && s.at ? { text: s.text, at: s.at } : null;
}

export const goalSummary = (root: string, project: string, goal: string) => view(goalFile(root, project, goal));
export const projectSummary = (root: string, project: string) => view(projectFile(root, project));

/** The first two sentences of the reply, at most 300 characters; null for an empty reply. */
export function parseGroupSummary(out: string): string | null {
  const text = out.replace(/\s+/g, " ").trim();
  return text.split(/(?<=[.!?]) /).slice(0, 2).join(" ").slice(0, MAX_SUMMARY).trimEnd() || null;
}

/** True when the input changed since the stored run and that run is at least `interval` seconds old. */
export function needsSummary(stored: Covered | null, seen: Seen, interval: number, at: number): boolean {
  if (!stored) return true;
  const changed = seen.hash !== stored.body_hash || (seen.activityAt ?? 0) > stored.activity_at;
  return changed && at - stored.ran_at >= interval;
}

export const isActive = (item: Obj): boolean => item.status === "active";

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

const newest = (times: (number | null)[]): number | null => {
  const valid = times.filter((t): t is number => t !== null);
  return valid.length ? Math.max(...valid) : null;
};

/** The goal file's body, then the lines of its sessions, newest session first. */
function goalContext(root: string, goal: Obj, chats: Obj[], rows: Obj[]): string {
  const body = readText(goal.goal_path).replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, "").slice(0, MAX_BODY);
  const lines: string[] = [];
  for (const c of chats) {
    if (lines.length === MAX_ITEMS) break;
    const at = (r: Obj) => parseTime(r.last_activity) ?? 0;
    for (const r of rows.filter((r) => r.chat_id === c.id).sort((a, b) => at(b) - at(a))) {
      const s = readSummary(root, String(r.id));
      if (!s?.doing && !s?.needs_you) continue;
      lines.push([s.doing && `Doing: ${s.doing}.`, s.needs_you && `Needs you: ${s.needs_you}.`].filter(Boolean).join(" "));
      break;
    }
  }
  return `Goal file:\n${body.trim()}\n\nSessions, newest first:\n${lines.map((l) => `- ${l}`).join("\n") || "none"}`;
}

/** The Goal section of PROJECT.md, then the summaries of its active goals, newest goal first. */
function projectContext(root: string, project: string, goals: Obj[]): string {
  const goal = section(readText(path.join(root, "projects", project, "PROJECT.md")), "Goal");
  const lines: string[] = [];
  for (const g of goals) {
    if (lines.length === MAX_ITEMS) break;
    const s = goalSummary(root, project, g.goal);
    if (s) lines.push(`- ${g.title}. Goal summary: ${s.text}`);
  }
  return `Project goal:\n${goal}\n\nActive goals, newest first:\n${lines.join("\n") || "none"}`;
}

/** Run the command for one goal or project and save the result. */
async function summarizeGroup(root: string, file: string, prompt: string, context: () => string, seen: Seen, interval: number): Promise<void> {
  const { command } = resolveCommand(root);
  const prev = readStored(file);
  if (!command || !needsSummary(prev, seen, interval, now())) return;
  try {
    const r = await runPrompt(command, prompt, context());
    const text = r.error === null ? parseGroupSummary(r.output) : null;
    // A failed run keeps the old text and still records what it covered, so
    // the same input is not retried on every scan.
    const covered: Covered = { activity_at: seen.activityAt ?? 0, body_hash: seen.hash, ran_at: now() };
    const next: Stored = text
      ? { ...covered, text, at: iso(now()) }
      : { ...covered, text: prev?.text ?? null, at: prev?.at ?? null, error: r.error ?? "The output has no text." };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(next) + "\n");
      unsaved.delete(file);
    } catch (e) {
      unsaved.set(file, next);
      throw e;
    }
  } catch (e) {
    console.error(`dashboard: cannot save the summary ${path.basename(file)}: ${(e as Error).message}`);
  }
}

/** Queue each goal and project in the snapshot whose summary is due. */
export function considerGroups(summarizer: Summarizer, snap: Obj): void {
  const root = summarizer.root;
  if (!resolveCommand(root).command) return;
  const chats: Obj[] = snap.sessions ?? [];        // newest activity first
  const rows: Obj[] = snap.harness_sessions ?? [];
  const seen = new Map<string, Seen>();              // by goal id
  const waiting = new Set<string>();                 // projects with a goal summary due now
  for (const g of snap.goals ?? []) {
    if (!g.goal) continue;
    let text: string;
    try {
      text = readText(g.goal_path);
    } catch {
      continue;
    }
    const attached = chats.filter((c) => c.goals?.includes(g.id));
    const input: Seen = { activityAt: newest(attached.map((c) => parseTime(c.last_at))), hash: sha(text) };
    seen.set(g.id, input);
    const file = goalFile(root, g.project, g.goal);
    if (!isActive(g) || !needsSummary(readStored(file), input, GOAL_INTERVAL, now())) continue;
    waiting.add(g.project);
    summarizer.queueLater(file, () => summarizeGroup(root, file, GOAL_PROMPT, () => goalContext(root, g, attached, rows), input, GOAL_INTERVAL));
  }
  for (const p of snap.projects ?? []) {
    // A project waits for its due goals, so that it reads their new summaries.
    if (!isActive(p) || waiting.has(p.slug)) continue;
    const goals: Obj[] = (snap.goals ?? []).filter((g: Obj) => g.project === p.slug && seen.has(g.id));
    if (!goals.length) continue;
    const input: Seen = {
      activityAt: newest(goals.map((g) => seen.get(g.id)!.activityAt)),
      // The goal summary's time too: a new goal summary is activity of its project.
      hash: sha(goals.map((g) => `${g.id} ${seen.get(g.id)!.hash} ${goalSummary(root, p.slug, g.goal)?.at ?? ""}`).sort().join("\n")),
    };
    const file = projectFile(root, p.slug);
    if (!needsSummary(readStored(file), input, PROJECT_INTERVAL, now())) continue;
    const at = (g: Obj) => parseTime(g.last_activity) ?? 0;
    const active = goals.filter(isActive).sort((a, b) => at(b) - at(a));
    summarizer.queueLater(file, () => summarizeGroup(root, file, PROJECT_PROMPT, () => projectContext(root, p.slug, active), input, PROJECT_INTERVAL));
  }
}
