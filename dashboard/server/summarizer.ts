// Session summaries: a short "Doing" and "Needs you" line for each session
// that waits on the user.
//
// The agent adapter writes the session's recent messages as plain text to
// .state/session-context/<id>.txt. When such a session waits, the server runs
// the configured summarizer command with summary-prompt.md and that text on
// stdin, and saves the lines it prints to
// .state/session-summaries/<id>.json. The command can be any CLI that reads a
// prompt on stdin and prints the answer, so no agent or model is required.
// With no command, or when it fails, the page shows the agent's last message.
//
// The command comes from .state/settings.json ({"summarizer": {"enabled",
// "command"}}), which the Settings page edits. With no command, the first
// known CLI found on the PATH supplies a default. "enabled": false turns
// summaries off and keeps the command for later.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSettings, writeSettings } from "./settings.ts";
import type { Obj } from "./util.ts";
import { iso, isFile, mtime, now, readText, runRaw } from "./util.ts";

const TIMEOUT = 90;          // seconds; a cold CLI start plus one short reply
const MAX_LINE = 200;

/** CLIs the Settings page offers. `auto` ones may become the default. */
export const KNOWN: { name: string; bin: string; command: string; auto: boolean }[] = [
  // --setting-sources project: skip the user's hooks and plugins, which a
  // one-shot summary does not need. The run starts outside the center, so
  // there are no project settings either.
  { name: "Claude Code", bin: "claude", command: "claude -p --model haiku --setting-sources project", auto: true },
  { name: "opencode", bin: "opencode", command: 'opencode run --pure -m <provider/model> "$(cat)"', auto: false },
  { name: "Codex CLI", bin: "codex", command: "codex exec -", auto: false },
  { name: "llm", bin: "llm", command: "llm", auto: true },
  { name: "Ollama", bin: "ollama", command: "ollama run <model>", auto: false },
];

export interface Summary { doing: string | null; needs_you: string | null; asks?: boolean | null; at: string; source: number; error?: string }
export interface RunResult { ok: boolean; ms: number; doing: string | null; needs_you: string | null; asks: boolean | null; output: string; error: string | null }

const contextFile = (root: string, id: string) => path.join(root, ".state", "session-context", `${id}.txt`);
const summaryFile = (root: string, id: string) => path.join(root, ".state", "session-summaries", `${id}.json`);
const SAFE_ID = /^[A-Za-z0-9-]+$/;
const PROMPT = promptFile("summary-prompt.md");

/**
 * Change the summarizer settings. `command: null` removes the command, so the
 * default applies; `enabled: false` turns summaries off.
 */
export function setSummarizer(root: string, change: { command?: string | null; enabled?: boolean }): void {
  const s = readSettings(root);
  const sum = { ...(s.summarizer ?? {}) };
  if (change.command === null) delete sum.command;
  else if (typeof change.command === "string") sum.command = change.command.trim();
  if (typeof change.enabled === "boolean") sum.enabled = change.enabled;
  s.summarizer = sum;
  writeSettings(root, s);
}

function onPath(bin: string): boolean {
  return (process.env.PATH ?? "").split(path.delimiter).some((d) => d && isFile(path.join(d, bin)));
}

export function detected(): (typeof KNOWN[number] & { found: boolean })[] {
  return KNOWN.map((k) => ({ ...k, found: onPath(k.bin) }));
}

/** The command in effect, and where it came from. */
export function resolveCommand(root: string): { command: string | null; source: "settings" | "default" | "off" | "none" } {
  const sum = readSettings(root).summarizer ?? {};
  if (sum.enabled === false) return { command: null, source: "off" };
  const set = typeof sum.command === "string" ? sum.command.trim() : "";
  if (set) return { command: set, source: "settings" };
  const auto = detected().find((k) => k.auto && k.found);
  return auto ? { command: auto.command, source: "default" } : { command: null, source: "none" };
}

/** Pull "Doing:", "Needs you:" and "Asks:" out of whatever the command printed. */
export function parseSummary(out: string): { doing: string | null; needs_you: string | null; asks: boolean | null } {
  const pick = (re: RegExp) => {
    for (const line of out.split(/\r?\n/)) {
      const m = re.exec(line.replace(/[*_`]/g, ""));
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, "").replace(/\.$/, "").trim();
        if (v) return v.slice(0, MAX_LINE);
      }
    }
    return null;
  };
  const asks = pick(/^\s*(?:[-•]\s*)?asks\s*:\s*(.+)$/i)?.toLowerCase();
  return {
    doing: pick(/^\s*(?:[-•]\s*)?doing\s*:\s*(.+)$/i),
    needs_you: pick(/^\s*(?:[-•]\s*)?needs\s+you\s*:\s*(.+)$/i),
    asks: asks === "yes" ? true : asks === "no" ? false : null,
  };
}

/** A prompt file in this folder. */
export function promptFile(name: string): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), name);
}

/**
 * Run the command with a prompt file and some text on stdin. Returns what it
 * printed, or the error. Never throws. Session summaries and chat titles
 * (chat-title.ts) both run through here, so they share the command and its limits.
 */
export async function runPrompt(command: string, prompt: string, context: string): Promise<{ ms: number; output: string; error: string | null }> {
  const t0 = Date.now();
  let text: string;
  try {
    text = readText(prompt);
  } catch {
    return { ms: 0, output: "", error: `${path.basename(prompt)} is missing` };
  }
  // Run outside the center, and mark the run, so agent hooks do not record
  // it as a session or sync docs for it.
  const r = await runRaw(["/bin/sh", "-c", command], {
    input: Buffer.from(`${text}\n${context}\n`), timeout: TIMEOUT, cwd: os.tmpdir(),
    env: { ...process.env, ACC_SUMMARIZER: "1", NO_COLOR: "1" },
  });
  const ms = Date.now() - t0;
  const output = r.stdout.toString("utf8").trim();
  if (r.error !== null) return { ms, output, error: r.error };
  if (r.code !== 0) {
    const err = r.stderr.toString("utf8").trim().split("\n").slice(-3).join("\n");
    return { ms, output, error: `exit ${r.code}${err ? `: ${err}` : ""}` };
  }
  return { ms, output, error: null };
}

/** Run a command on some session text. Never throws. */
export async function runSummarizer(command: string, context: string): Promise<RunResult> {
  const r = await runPrompt(command, PROMPT, context);
  if (r.error !== null) return { ok: false, ms: r.ms, doing: null, needs_you: null, asks: null, output: r.output, error: r.error };
  const p = parseSummary(r.output);
  if (!p.doing && !p.needs_you) {
    return { ok: false, ms: r.ms, ...p, output: r.output, error: 'The output has no "Doing:" or "Needs you:" line.' };
  }
  return { ok: true, ms: r.ms, ...p, output: r.output, error: null };
}

/** What the page shows for one session: its summary, if one is current enough to keep. */
export function readSummary(root: string, id: string): Summary | null {
  if (!SAFE_ID.test(id)) return null;
  try {
    const s = JSON.parse(readText(summaryFile(root, id)));
    return s && typeof s === "object" ? s : null;
  } catch {
    return null;
  }
}

export class Summarizer {
  root: string;
  last: (Obj & { at: string }) | null = null;   // the latest run, for the Settings page
  private queue = new Set<string>();
  private later = new Map<string, () => Promise<void>>(); // goal and project summaries
  private current: string | null = null;
  private running = false;
  private onDone: () => void;

  constructor(root: string, onDone: () => void) {
    this.root = root;
    this.onDone = onDone;
  }

  /** Queue each waiting session whose messages changed since its last summary. */
  consider(sessions: Obj[]): void {
    if (!resolveCommand(this.root).command) return;
    for (const s of sessions) {
      if (s.state !== "waiting" && s.state !== "needs-you") continue;
      const id = String(s.id);
      if (!SAFE_ID.test(id)) continue;
      const m = mtime(contextFile(this.root, id));
      if (m === null) continue;
      const sum = readSummary(this.root, id);
      if (!sum || sum.source < m) this.queue.add(id);
    }
    void this.drain();
  }

  /** Queue a job that runs when no session waits for its summary. A job that runs now is not queued again. */
  queueLater(key: string, job: () => Promise<void>): void {
    if (key === this.current) return;
    this.later.set(key, job);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.size || this.later.size) {
        if (this.queue.size) {
          const id = this.queue.values().next().value as string;
          this.queue.delete(id);
          await this.summarize(id);
        } else {
          const [key, job] = this.later.entries().next().value as [string, () => Promise<void>];
          this.later.delete(key);
          this.current = key;
          await job();
          this.current = null;
        }
        this.onDone();
      }
    } finally {
      this.current = null;
      this.running = false;
    }
  }

  private async summarize(id: string): Promise<void> {
    const { command } = resolveCommand(this.root);
    const cf = contextFile(this.root, id);
    const source = mtime(cf);
    if (!command || source === null) return;
    const r = await runSummarizer(command, readText(cf));
    this.last = { at: iso(now())!, session: id, ok: r.ok, ms: r.ms, error: r.error };
    // A failed run still records its source time, so the same messages are
    // not retried on every page load. New messages try again.
    const prev = readSummary(this.root, id);
    const sum: Summary = r.ok
      ? { doing: r.doing, needs_you: r.needs_you, asks: r.asks, at: iso(now())!, source }
      : { doing: prev?.doing ?? null, needs_you: prev?.needs_you ?? null, asks: prev?.asks ?? null, at: prev?.at ?? iso(now())!, source, error: r.error ?? "failed" };
    const f = summaryFile(this.root, id);
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(sum) + "\n");
    } catch (e) {
      console.error(`dashboard: cannot save the summary for ${id}: ${(e as Error).message}`);
    }
  }
}

/** The saved messages as a list, oldest first. Each entry starts "User:" or "Agent:"; entries are separated by a blank line. */
export function parseContext(text: string): { who: "user" | "agent"; text: string }[] {
  const out: { who: "user" | "agent"; text: string }[] = [];
  for (const part of text.split(/\n\n(?=(?:User|Agent): )/)) {
    const m = /^(User|Agent): ([\s\S]*)$/.exec(part.trim());
    if (m && m[2].trim()) out.push({ who: m[1] === "User" ? "user" : "agent", text: m[2].trim() });
  }
  return out;
}

/** Sample messages for the Settings page's test button. */
export const SAMPLE_CONTEXT = [
  "User: The login page test fails on main. Find out why and fix it.",
  "Agent: The test fails because the session cookie name changed in the auth update. I updated the test fixture to use the new name. All 42 login tests pass now.",
  "Agent: The fix is on the branch fix-login-test. Should I open a pull request, or do you want to check the change first?",
].join("\n\n");

export { contextFile, summaryFile };
