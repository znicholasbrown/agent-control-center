// Agent harnesses that `acc run` and `acc dispatch` can start, and the prompt
// `acc run` gives them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ParsedItem, StreamUpdate, ToolAction } from "./dispatch-types.ts";

export interface Harness {
  name: string;
  bin: string;
  // Interactive start, used by `acc run`.
  start(prompt: string, model: string | null): string[];
  // Headless turns, used by `acc dispatch`. The prompt or message comes
  // after "--", so that a text that starts with "-" is not read as an option.
  firstTurn(prompt: string, model: string | null, dispatchId: string): string[];
  nextTurn(sessionId: string, message: string, model: string | null): string[];
  // Reads one output line of a headless turn. Never throws.
  parseLine(line: string): StreamUpdate;
  // True when the error text of a failed turn says that the harness has no valid
  // login. For a harness whose stream has no field for it (parseLine errorKind).
  isAuthError(error: string): boolean;
  login: HarnessLogin;
  // The model of the session's turn that started at `since` (ms) or later, for a
  // harness whose stream does not name it. Null while it is not known. Never throws.
  turnModel?(sessionId: string, since: number): string | null;
}

/** How the status page signs in to the harness (login.ts). Each command runs without a terminal. */
export interface HarnessLogin {
  args: string[];
  /** The command reads a code from the sign-in page on stdin. Without it, the command prints a one-time code. */
  takesCode: boolean;
  statusArgs: string[];
  /** Reads the result of the status command. ok: it exited with 0. */
  signedIn(ok: boolean, stdout: string): boolean;
  /** Environment variables that the harness uses in place of its stored login. */
  credentialVars: string[];
}

const SUMMARY_MAX = 120;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

// One line, at most SUMMARY_MAX characters.
export function oneLine(text: string): string {
  const line = text.trim().split(/\r?\n/)[0].trim();
  return line.length > SUMMARY_MAX ? line.slice(0, SUMMARY_MAX - 1) + "…" : line;
}

function parseJson(line: string): Obj | null {
  try {
    const v: unknown = JSON.parse(line);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

export function claudeSummary(input: unknown): string {
  if (!isObj(input)) return "";
  for (const key of ["command", "file_path", "pattern"]) {
    const v = str(input[key]);
    if (v) return oneLine(v);
  }
  for (const v of Object.values(input)) {
    if (typeof v === "string") return oneLine(v);
  }
  return "";
}

export const CLAUDE_ACTIONS: Record<string, ToolAction> = {
  Read: "read", Edit: "edit", Write: "edit", MultiEdit: "edit", NotebookEdit: "edit",
};

function parseClaude(line: string): StreamUpdate {
  const out: StreamUpdate = { items: [] };
  const ev = parseJson(line);
  if (!ev) return out;
  if (ev.type === "system" && ev.subtype === "init") {
    const id = str(ev.session_id);
    if (id) out.sessionId = id;
    const model = str(ev.model);
    if (model) out.model = model;
  } else if (ev.type === "assistant" && isObj(ev.message) && Array.isArray(ev.message.content)) {
    if (ev.error === "authentication_failed") {
      // The text is the error, which the result event repeats, not a reply.
      out.errorKind = "auth";
      return out;
    }
    for (const block of ev.message.content) {
      if (!isObj(block)) continue;
      if (block.type === "text" && str(block.text)?.trim()) {
        out.items.push({ type: "agent", text: block.text as string });
      } else if (block.type === "tool_use") {
        const name = str(block.name) ?? "";
        const item: ParsedItem = { type: "tool", name, summary: claudeSummary(block.input) };
        const action = CLAUDE_ACTIONS[name];
        const file = isObj(block.input) ? str(block.input.file_path) ?? str(block.input.notebook_path) : undefined;
        if (action && file) {
          item.paths = [file];
          item.action = action;
        }
        out.items.push(item);
      }
    }
  } else if (ev.type === "result") {
    if (isObj(ev.usage)) {
      out.tokens = {
        input: num(ev.usage.input_tokens) + num(ev.usage.cache_creation_input_tokens),
        output: num(ev.usage.output_tokens),
        cache_read: num(ev.usage.cache_read_input_tokens),
      };
    }
    if (ev.is_error === true) {
      out.error = str(ev.result) ?? "The turn failed";
      if (ev.api_error === "no_credential" || ev.api_error_type === "authentication_error" || ev.api_error_status === 401) {
        out.errorKind = "auth";
      }
    }
  }
  return out;
}

// Codex reports a missing, expired, or revoked login only as text.
const CODEX_AUTH_ERROR = /\bNot logged in\b|\bunexpected status 401\b|\b(?:access token|authentication session) could not be refreshed\b/;

// Codex runs shell commands as `/bin/zsh -lc '<command>'`. Show the command.
function unwrapShell(command: string): string {
  const m = /^\S*\/(?:ba|z)?sh -lc (['"])([\s\S]*)\1$/.exec(command.trim());
  return m ? m[2] : command;
}

function codexItem(item: Obj): ParsedItem | null {
  const type = str(item.type);
  if (!type) return null;
  if (type === "agent_message") {
    const text = str(item.text);
    return text?.trim() ? { type: "agent", text } : null;
  }
  if (type === "command_execution") {
    return { type: "tool", name: "Shell", summary: oneLine(unwrapShell(str(item.command) ?? "")) };
  }
  if (type === "file_change") {
    const paths = Array.isArray(item.changes)
      ? item.changes.map((c) => (isObj(c) ? str(c.path) : undefined)).filter((p): p is string => !!p)
      : [];
    return { type: "tool", name: "Edit", summary: oneLine(paths.join(", ")), paths, action: "edit" };
  }
  if (type === "reasoning") return null;
  return { type: "tool", name: type, summary: "" };
}

function parseCodex(line: string): StreamUpdate {
  const out: StreamUpdate = { items: [] };
  const ev = parseJson(line);
  if (!ev) return out;
  if (ev.type === "thread.started") {
    const id = str(ev.thread_id);
    if (id) out.sessionId = id;
  } else if (ev.type === "item.completed" && isObj(ev.item)) {
    const item = codexItem(ev.item);
    if (item) out.items.push(item);
  } else if (ev.type === "turn.completed" && isObj(ev.usage)) {
    const cached = num(ev.usage.cached_input_tokens);
    out.tokens = {
      input: num(ev.usage.input_tokens) - cached,
      output: num(ev.usage.output_tokens),
      cache_read: cached,
    };
  } else if (ev.type === "turn.failed") {
    const msg = isObj(ev.error) ? str(ev.error.message) : undefined;
    out.error = msg ?? "The turn failed";
  } else if (ev.type === "error") {
    out.error = str(ev.message) ?? "The turn failed";
  }
  return out;
}

/** Codex's session file: <home>/sessions/<y>/<m>/<d>/rollout-<time>-<session id>.jsonl, newest day first. */
function codexSessionFile(home: string, sessionId: string): string | null {
  const desc = (d: string) => {
    try {
      return fs.readdirSync(d).sort().reverse();
    } catch {
      return [];
    }
  };
  const dir = path.join(home, "sessions");
  const tail = `-${sessionId}.jsonl`;
  for (const y of desc(dir)) {
    for (const m of desc(path.join(dir, y))) {
      for (const d of desc(path.join(dir, y, m))) {
        const f = desc(path.join(dir, y, m, d)).find((n) => n.startsWith("rollout-") && n.endsWith(tail));
        if (f) return path.join(dir, y, m, d, f);
      }
    }
  }
  return null;
}

/**
 * The model of a Codex turn that started at `since` (ms) or later. Codex's
 * JSON stream does not name the model, but its session file has a
 * turn_context line, with the model, at the start of each turn.
 */
export function codexTurnModel(home: string, sessionId: string, since: number): string | null {
  try {
    const f = codexSessionFile(home, sessionId);
    if (!f) return null;
    const lines = fs.readFileSync(f, "utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"turn_context"')) continue;
      const ev = JSON.parse(lines[i]);
      if (ev?.type !== "turn_context") continue;
      // The newest turn started before this one: this turn has no context line yet.
      if (!(Date.parse(ev.timestamp) >= since)) return null;
      return str(ev.payload?.model) || null;
    }
  } catch { /* no file yet, or a line cut in the middle of a write */ }
  return null;
}

export const HARNESSES: Record<string, Harness> = {
  claude: {
    name: "claude",
    bin: "claude",
    start: (prompt, model) => ["claude", ...(model ? ["--model", model] : []), prompt],
    firstTurn: (prompt, model, dispatchId) => [
      "claude", "-p", "--session-id", dispatchId, "--permission-mode", "auto",
      "--output-format", "stream-json", "--verbose", ...(model ? ["--model", model] : []), "--", prompt,
    ],
    nextTurn: (sessionId, message, model) => [
      "claude", "-p", "--resume", sessionId, "--permission-mode", "auto",
      "--output-format", "stream-json", "--verbose", ...(model ? ["--model", model] : []), "--", message,
    ],
    parseLine: parseClaude,
    isAuthError: () => false,
    login: {
      args: ["auth", "login"], takesCode: true,
      statusArgs: ["auth", "status", "--json"], signedIn: (_ok, stdout) => parseJson(stdout)?.loggedIn === true,
      credentialVars: ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
    },
  },
  codex: {
    name: "codex",
    bin: "codex",
    start: (prompt, model) => ["codex", ...(model ? ["-m", model] : []), prompt],
    firstTurn: (prompt, model) => [
      "codex", "exec", "--json", "--approve-for-me", ...(model ? ["-m", model] : []), "--", prompt,
    ],
    nextTurn: (sessionId, message, model) => [
      "codex", "exec", "--json", "--approve-for-me", ...(model ? ["-m", model] : []),
      "resume", sessionId, "--", message,
    ],
    parseLine: parseCodex,
    isAuthError: (error) => CODEX_AUTH_ERROR.test(error),
    login: {
      args: ["login", "--device-auth"], takesCode: false,
      statusArgs: ["login", "status"], signedIn: (ok) => ok,
      credentialVars: ["CODEX_API_KEY"],
    },
    turnModel: (sessionId, since) =>
      codexTurnModel(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), sessionId, since),
  },
};

export function goalPrompt(project: string, goal: string, goalPath: string): string {
  return `Continue the control-center goal ${project}/${goal}. Read ${goalPath} first, then work from its Next steps.`;
}

/** The first prompt of a chat session: the project, its goal, and how to attach one. */
export function chatPrompt(c: { project: string; projectDir: string; goals: { goal: string; goalFile: string }[] }): string {
  return [
    `You work in the control-center project ${c.project}, in ${c.projectDir}.`,
    ...(c.goals.length
      ? ["Goal:", ...c.goals.map((t) => `- ${t.goal}: read ${t.goalFile} first.`)]
      : ["No goal is attached yet."]),
    "When this session starts work on a goal, attach it with `acc session attach <goal>`."
      + " A session has one goal: attaching a goal detaches the current one. Detach a finished one with `acc session detach <goal>`. For new work, create the goal with `goal-new <goal>`,"
      + " and its worktree with `wt-new <repo> <goal>` when you start to edit code, then attach the goal.",
  ].join("\n");
}

/**
 * True when Codex trusts the pre_tool_use hook in <home>/.codex/hooks.json.
 * Codex asks for that trust in its terminal, which a dispatched turn does not
 * have, so an untrusted hook would stop every tool call.
 */
export function codexHooksTrusted(home: string): boolean {
  let lines: string[];
  try {
    lines = fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8").split(/\r?\n/);
  } catch {
    return false;
  }
  const head = `[hooks.state."${home}/.codex/hooks.json:pre_tool_use:`;
  return lines.some((line, i) =>
    line.trim().startsWith(head) && lines.slice(i + 1, i + 4).some((l) => l.trim().startsWith("trusted_hash =")));
}
