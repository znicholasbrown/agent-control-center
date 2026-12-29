// bin/acc: one entry point for the control-center commands.
//
//   node dashboard/server/acc.ts <root> <command> [args]
import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  attachedGoals, type ChatEvent, type ChatMeta, createChat, deleteChat, displayTitle, ID_RE, loadChat, migrateDispatches, pruneChats,
  readChat, recordProject, storeChat, updateChat,
} from "./chat.ts";
import { migrateStateDirs } from "./state-dirs.ts";
import { setGoalStatus } from "./actions.ts";
import { statusMain } from "./cli.ts";
import {
  appendItems, chatDispatches, closeStale, createDispatch, type DispatchMeta, dispatchDir, dispatchIds, lockState, pruneDispatches,
  readItems, readLock, readMeta, releaseLock, setIsolated, takeLock, updateMeta, viewDispatch, writeLock,
  clearQueue, enqueueIfRunning, finishTurn, handOver, readQueue, removeReceived, takeNow, tookBack,
} from "./dispatch.ts";
import { startsTurn, type ChatItem, type ErrorKind, type Question, type Tokens } from "./dispatch-types.ts";
import { ASKED, chatPrompt, codexHooksTrusted, HARNESSES, goalPrompt, takesDuring } from "./harness.ts";
import { Center } from "./scan.ts";
import { SNOOZE_MAX_DAYS, snoozeTime } from "./queue-state.ts";
import { followNote, sessionNote } from "./session-note.ts";
import { isLiveTerminal, readRecord } from "./terminal.ts";
import { goalWorktrees, iso, now, parseFrontmatter, ValueError } from "./util.ts";

export interface AccCommand {
  name: string;
  summary: string;
  run(args: string[], root: string): Promise<number>;
}

/** Runs a script under the center with inherited stdio and returns its exit code. */
export function runScript(root: string, rel: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(path.join(root, rel), args, { stdio: "inherit" });
    child.on("error", (e) => {
      process.stderr.write(`acc: cannot run ${rel}: ${e.message}\n`);
      resolve(127);
    });
    child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

const script = (rel: string) => (args: string[], root: string) => runScript(root, rel, args);

const WT_SCRIPTS: Record<string, string> = { new: "bin/wt-new", ls: "bin/wt-ls", prune: "bin/wt-prune" };

function onPath(bin: string): boolean {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    try {
      const p = path.join(dir, bin);
      if (fs.statSync(p).isFile()) {
        fs.accessSync(p, fs.constants.X_OK);
        return true;
      }
    } catch {
      // not here; try the next directory
    }
  }
  return false;
}

/** Starts the harness with inherited stdio and returns its exit code (128 + signal if it was killed). */
function spawnHarness(argv: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: "inherit" });
    child.on("error", (e) => {
      process.stderr.write(`acc: cannot start ${argv[0]}: ${e.message}\n`);
      resolve(127);
    });
    child.on("close", (code, signal) =>
      resolve(code ?? (signal ? 128 + (os.constants.signals[signal] ?? 0) : 1)));
  });
}

const GOAL_RE = /^([A-Za-z0-9_-][A-Za-z0-9._-]*)\/([A-Za-z0-9_-][A-Za-z0-9._-]*)$/;

export interface ResolvedGoal { project: string; goal: string; goalFile: string; cwd: string }

/**
 * Find the goal file of <project>/<goal> and the folder the agent works in: the
 * first listed worktree that exists inside the project, else the project folder.
 * Returns the error line when the target is not a goal.
 */
export function resolveGoal(root: string, target: string): ResolvedGoal | string {
  const m = GOAL_RE.exec(target);
  if (!m) return `acc: '${target}' is not <project>/<goal>`;
  const [, project, goal] = m;
  const rel = `projects/${project}/goals/${goal}.md`;
  const goalFile = path.join(root, rel);
  if (!fs.existsSync(goalFile)) return `acc: no goal file ${rel}`;
  const projectDir = path.join(root, "projects", project);
  let cwd = projectDir;
  // The first listed worktree that exists; wt-new appends, so that is the oldest.
  for (const wt of goalWorktrees(parseFrontmatter(fs.readFileSync(goalFile, "utf8")))) {
    try {
      // Resolve symlinks, then require the folder to stay inside the project.
      const dir = fs.realpathSync(path.join(projectDir, wt));
      const r = path.relative(fs.realpathSync(projectDir), dir);
      const inside = r !== "" && !r.startsWith("..") && !path.isAbsolute(r);
      if (inside && fs.statSync(dir).isDirectory()) {
        cwd = dir;
        break;
      }
    } catch {
      // missing folder: try the next one, else use the project directory
    }
  }
  return { project, goal, goalFile, cwd };
}

const unknownAgent = (agent: string) =>
  `acc: unknown agent '${agent}' (known: ${Object.keys(HARNESSES).join(", ")})`;

async function runMain(args: string[], root: string): Promise<number> {
  const usage = "usage: acc run <project>/<goal> [--agent claude|codex] [--model <model>] [--dry-run]";
  let target: string | null = null;
  let agent = "claude";
  let model: string | null = null;
  let dry = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dry-run") dry = true;
    else if (a === "--agent" || a === "--model") {
      const v = args[++i];
      if (v === undefined) {
        process.stderr.write(`${usage}\n`);
        return 2;
      }
      if (a === "--agent") agent = v;
      else model = v;
    } else if (!a.startsWith("-") && target === null) target = a;
    else {
      process.stderr.write(`${usage}\n`);
      return 2;
    }
  }
  if (!target || !GOAL_RE.test(target)) {
    process.stderr.write(`${usage}\n`);
    return 2;
  }
  const t = resolveGoal(root, target);
  if (typeof t === "string") {
    process.stderr.write(`${t}\n`);
    return 2;
  }
  const { project, goal, goalFile, cwd } = t;
  const harness = HARNESSES[agent];
  if (!harness) {
    process.stderr.write(`${unknownAgent(agent)}\n`);
    return 2;
  }
  const argv = harness.start(goalPrompt(project, goal, goalFile), model);
  const env = { ACC_GOAL: `${project}/${goal}`, ACC_MODE: "interactive" };
  if (dry) {
    process.stdout.write(JSON.stringify({ cwd, argv, env }, null, 1) + "\n");
    return 0;
  }
  if (!onPath(harness.bin)) {
    process.stderr.write(`acc: ${harness.name} is not installed\n`);
    return 127;
  }
  if (await runScript(root, "bin/sync.sh", ["pull"]) !== 0) {
    process.stderr.write("acc: sync pull failed; continuing with the local docs\n");
  }
  // The terminal sends Ctrl-C and similar signals to the harness too.
  // Stay alive so the push below still runs.
  const ignore = () => {};
  process.on("SIGINT", ignore);
  process.on("SIGTERM", ignore);
  process.on("SIGHUP", ignore);
  let code: number;
  try {
    code = await spawnHarness(argv, cwd, { ...process.env, ...env });
  } finally {
    process.off("SIGINT", ignore);
    process.off("SIGTERM", ignore);
    process.off("SIGHUP", ignore);
  }
  if (await runScript(root, "bin/sync.sh", ["push"]) !== 0) {
    process.stderr.write("acc: sync push failed; run 'acc sync push' to retry\n");
  }
  return code;
}

// --- acc dispatch ----------------------------------------------------------
// A dispatched goal runs without a terminal: each message starts one turn of
// the harness in a detached runner process (`acc dispatch --turn <id>`), which
// writes the chat to .state/dispatch/<id>/. The status page runs these
// commands and maps exit 2 with its stderr line to HTTP 409.

// A message (or title) argument "-" means: read it from stdin. The status page
// sends text that way, because some endpoint security tools kill a node process
// whose command line holds a long text (seen 2026-12-17 with SentinelOne: exit 137).
const DISPATCH_USAGE = "usage: acc dispatch <project>/<goal> [--agent claude|codex] [--model <model>] [--wait] [--] [<message>]"
  + " | --id <dispatch_id> [--model <model>] [--wait] [--] <message> | --stop <dispatch_id>"
  + " | --isolate <dispatch_id> on|off | --wait-idle <dispatch_id> [--timeout <seconds>]"
  + " (a <message> of - is read from stdin)";

/** The text of a message argument: stdin when it is "-". */
function argText(arg: string): string {
  return arg === "-" ? fs.readFileSync(0, "utf8") : arg;
}
const BUSY = "acc: a turn is already running for this dispatch";
const CODEX_UNTRUSTED = "acc: Codex hooks are not trusted yet. Run /hooks in Codex once, then dispatch again.";
const STARTED_FROM_GOAL_FILE = "Started from the goal file";
// The message and model of the next turn, from startTurn to the runner.
const TURN_FILE = "next-turn.json";
const WAIT_IDLE_SECONDS = 300;
const STDERR_KEEP = 20;
const DISPATCH_KEEP_DAYS = 30;
// The runner waits this long for the parent to name it in the lock.
const OWNER_WAIT_MS = 5000;
const WAIT_POLL_MS = 100;
// How often the runner looks for messages to give the agent during its turn.
const NOW_POLL_MS = 300;
// A stop sends SIGTERM to the harness's process group, and SIGKILL this
// long after if the turn has not ended.
const STOP_KILL_MS = 10_000;
// After the harness exits, read its remaining output for at most this long.
// A child that the harness left running can hold the pipes open for ever.
const EXIT_DRAIN_MS = 2000;
const ACC_TS = fileURLToPath(import.meta.url);

const stamp = () => iso(now()) as string;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const writeOut = (text: string) => new Promise<void>((resolve) => process.stdout.write(text, () => resolve()));

function errorLine(line: string, code = 2): number {
  process.stderr.write(`${line}\n`);
  return code;
}

/** The meta of an existing dispatch, or null for an unknown or malformed id. */
function findDispatch(root: string, id: string): DispatchMeta | null {
  try {
    return readMeta(root, id);
  } catch {
    return null;
  }
}

function codexRefused(agent: string): boolean {
  return agent === "codex" && !codexHooksTrusted(os.homedir());
}

async function dispatchMain(args: string[], root: string): Promise<number> {
  const opts: Record<string, string> = {};
  const positional: string[] = [];
  let wait = false;
  let rest = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (rest || !a.startsWith("-")) positional.push(a);
    else if (a === "--") rest = true;
    else if (a === "--wait") wait = true;
    else if (
      ["--agent", "--model", "--id", "--stop", "--turn", "--take", "--isolate", "--wait-idle", "--timeout"].includes(a)
      && args[i + 1] !== undefined
    ) {
      opts[a.slice(2)] = args[++i];
    } else return errorLine(DISPATCH_USAGE);
  }
  // True when an option other than the named ones is present.
  const other = (...allowed: string[]) => Object.keys(opts).some((k) => !allowed.includes(k));
  if (opts.turn !== undefined) {
    if (other("turn") || wait || positional.length) return errorLine(DISPATCH_USAGE);
    return turnMain(root, opts.turn);
  }
  if (opts.take !== undefined) {
    // From the harness's session hook, after a tool call of the running turn.
    if (other("take") || wait || positional.length !== 1) return errorLine(DISPATCH_USAGE);
    const intro = HARNESSES[findDispatch(root, opts.take)?.agent ?? ""]?.hookIntro;
    const messages = intro ? handOver(root, opts.take, positional[0], stamp()) : [];
    if (messages.length) {
      await writeOut(JSON.stringify({ hookSpecificOutput: {
        hookEventName: "PostToolUse", additionalContext: [intro, ...messages].join("\n\n"),
      } }) + "\n");
    }
    return 0;
  }
  const migrated = migrate(root);
  if (migrated !== null) return errorLine(migrated);
  if (opts.stop !== undefined) {
    if (other("stop") || wait || positional.length) return errorLine(DISPATCH_USAGE);
    return stopTurn(root, opts.stop);
  }
  if (opts.isolate !== undefined) {
    const value = positional[0];
    if (other("isolate") || wait || positional.length !== 1 || (value !== "on" && value !== "off")) {
      return errorLine(DISPATCH_USAGE);
    }
    if (!findDispatch(root, opts.isolate)) return errorLine(`acc: no dispatch ${opts.isolate}`);
    setIsolated(root, opts.isolate, value === "on");
    return 0;
  }
  if (opts["wait-idle"] !== undefined) {
    const seconds = opts.timeout === undefined ? WAIT_IDLE_SECONDS : Number(opts.timeout);
    if (other("wait-idle", "timeout") || wait || positional.length || !(seconds >= 0)) return errorLine(DISPATCH_USAGE);
    return waitIdle(root, opts["wait-idle"], seconds);
  }
  if (opts.timeout !== undefined) return errorLine(DISPATCH_USAGE);
  if (opts.id !== undefined) {
    if (other("id", "model") || positional.length !== 1 || !positional[0]) return errorLine(DISPATCH_USAGE);
    const id = opts.id;
    const meta = findDispatch(root, id);
    if (!meta) return errorLine(`acc: no dispatch ${id}`);
    if (codexRefused(meta.agent)) return errorLine(CODEX_UNTRUSTED);
    try {
      closeStale(root, id);
    } catch (e: any) {
      return errorLine(`acc: ${e.message}`);
    }
    if (lockState(root, id) === "running") return errorLine(BUSY);
    const text = argText(positional[0]);
    if (!text) return errorLine(DISPATCH_USAGE);
    // meta.model is null except in folders from before the model became per turn.
    return startTurn(root, id, text, opts.model ?? meta.model, wait);
  }
  if (positional.length < 1 || positional.length > 2 || !GOAL_RE.test(positional[0])) return errorLine(DISPATCH_USAGE);
  const t = resolveGoal(root, positional[0]);
  if (typeof t === "string") return errorLine(t);
  const agent = opts.agent ?? "claude";
  if (!HARNESSES[agent]) return errorLine(unknownAgent(agent));
  if (codexRefused(agent)) return errorLine(CODEX_UNTRUSTED);
  // A goal dispatch is a chat with that one goal attached.
  // With no message, the goal slug names the chat, as it does for a migrated dispatch.
  const message = argText(positional[1] ?? "");
  const chat = createChat(root, t.project, titleFrom(message) ? NEW_CHAT_TITLE : t.goal);
  updateChat(root, chat.chat_id, (m) => {
    m.events.push({ type: "attach", goal: `${t.project}/${t.goal}`, by: actor(), at: stamp() });
  });
  return sendChat(root, chat.chat_id, agent, message, opts.model ?? null, wait);
}

/** Lock the dispatch, start the detached runner, and print the id. */
async function startTurn(root: string, id: string, message: string, model: string | null, wait: boolean): Promise<number> {
  let took: boolean;
  try {
    took = takeLock(root, id, process.pid);
  } catch (e: any) {
    return errorLine(`acc: ${e.message}`);
  }
  if (!took) return errorLine(BUSY);
  const dir = dispatchDir(root, id);
  const before = readItems(root, id).length;
  fs.writeFileSync(path.join(dir, TURN_FILE), JSON.stringify({ message, model }));
  const log = fs.openSync(path.join(dir, "runner.log"), "a");
  let child: ChildProcess;
  try {
    // Detached in its own process group, so that the end of this command or
    // a restart of the status page does not stop the turn.
    child = spawn(process.execPath, [ACC_TS, root, "dispatch", "--turn", id], {
      cwd: root, detached: true, stdio: ["ignore", log, log],
    });
  } finally {
    fs.closeSync(log);
  }
  child.on("error", () => {});
  if (child.pid === undefined) {
    releaseLock(root, id, process.pid);
    return errorLine("acc: cannot start the turn runner", 1);
  }
  child.unref();
  try {
    writeLock(root, id, child.pid);
  } catch {
    // ps gave no start time: the runner names itself in the lock after OWNER_WAIT_MS
  }
  await writeOut(`${id}\n`);
  if (!wait) return 0;
  for (;;) {
    const state = lockState(root, id);
    if (state === "free") break;
    if (state === "stale") {
      try {
        closeStale(root, id);
      } catch {
        // the guard is busy; try again on the next poll
      }
    }
    await sleep(WAIT_POLL_MS);
  }
  const ends = readItems(root, id).slice(before).filter((i) => i.type === "turn_end");
  const last = ends[ends.length - 1];
  return last && last.type === "turn_end" && last.ok ? 0 : 1;
}

/** Wait until no turn runs on the dispatch. A stale lock counts as idle. */
async function waitIdle(root: string, id: string, seconds: number): Promise<number> {
  if (!findDispatch(root, id)) return errorLine(`acc: no dispatch ${id}`);
  const deadline = Date.now() + seconds * 1000;
  while (lockState(root, id) === "running") {
    if (Date.now() >= deadline) return errorLine(`acc: the turn is still running after ${seconds} s`, 1);
    await sleep(WAIT_POLL_MS);
  }
  return 0;
}

function stopTurn(root: string, id: string): number {
  if (!findDispatch(root, id)) return errorLine(`acc: no dispatch ${id}`);
  const lock = lockState(root, id) === "running" ? readLock(root, id) : null;
  if (!lock) return errorLine("acc: no turn is running for this dispatch", 1);
  // Stop also drops the queued messages: they were written for a turn that
  // you stopped. The page puts their text back in the message box.
  clearQueue(root, id);
  try {
    process.kill(lock.pid, "SIGTERM");
  } catch {
    return errorLine("acc: no turn is running for this dispatch", 1);
  }
  return 0;
}

/**
 * Call fn with each line of a stream, including a last line without a
 * newline. Returns a function that ends the reading early: it passes the
 * last partial line to fn and ignores any later data.
 */
function eachLine(stream: NodeJS.ReadableStream, fn: (line: string) => void): () => void {
  let buf = "";
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    if (buf) fn(buf);
    buf = "";
  };
  stream.setEncoding("utf8");
  stream.on("data", (d: string) => {
    if (ended) return;
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      fn(buf.slice(0, i).replace(/\r$/, ""));
      buf = buf.slice(i + 1);
    }
  });
  stream.on("end", end);
  return end;
}

/** Send a signal to the process group that pid leads. False when the group is gone. */
function killGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

const joinParts = (...parts: (string | null)[]) => parts.filter(Boolean).join("\n\n");

/**
 * The note about the chat's other sessions and its goal changes since this
 * session's last message, or null. The first turn gets no goal changes: its
 * prompt lists the attached goals.
 */
function buildNote(root: string, id: string, chat: ChatMeta | null): string | null {
  const self = viewDispatch(root, id);
  if (!self || self.meta.isolated || !chat) return null;
  const others = chatDispatches(root, chat.chat_id).filter((v) => v.id !== id);
  const mine = readItems(root, id).filter(startsTurn);
  const last = mine[mine.length - 1];
  // Events are only appended, so the count on the last user item marks what
  // that turn already covered. An item without a count (a session from before
  // chats) falls back to the time: at or after it, as item times have
  // one-second precision.
  let changes: ChatEvent[] = [];
  if (last && typeof last.chat_events === "number") changes = chat.events.slice(last.chat_events);
  else if (last) changes = chat.events.filter((e) => e.at >= last.at);
  const attachments = changes.map((e) => (e.type === "attach" ? { ...e, goalFile: goalPath(root, e.goal) } : e));
  return sessionNote(
    self, others, (d) => readItems(root, d), (d) => path.join(dispatchDir(root, d), "turns.jsonl"), attachments,
  );
}

/** The note about the session that this one follows up on, for an agent's first turn; else null. */
function buildFollowNote(root: string, id: string, chat: ChatMeta | null): string | null {
  if (!chat?.follows || viewDispatch(root, id)?.meta.isolated || readItems(root, id).some(startsTurn)) return null;
  const followed = loadChat(root, chat.follows);
  if (!followed) return null;
  // A terminal session has only the harness's transcript; one that the page took over has both.
  return followNote(displayTitle(followed.chat), followed.views, (v) =>
    [v.meta.transcript_path, path.join(root, ".state", "dispatch", v.id, "turns.jsonl")].filter((p): p is string => !!p && fs.existsSync(p)));
}

/** The first prompt: the goal prompt for a migrated session whose chat still has only its goal, else the chat prompt. */
function firstPrompt(root: string, meta: DispatchMeta, chat: ChatMeta | null): string | null {
  const goals = chat ? attachedGoals(chat).map((t) => t.goal) : [];
  const goal = chat ? (goals.length === 1 && goals[0] === meta.goal ? meta.goal : null) : meta.goal;
  if (goal) {
    const [project, slug] = goal.split("/");
    return goalPrompt(project, slug, goalPath(root, goal));
  }
  if (!chat || chat.project === null) return null;
  return chatPrompt({
    project: chat.project,
    projectDir: path.join(root, "projects", chat.project),
    goals: goals.map((t) => ({ goal: t, goalFile: goalPath(root, t) })),
    agent: meta.agent,
  });
}

/**
 * The environment of a harness turn. ACC_GOAL is set only when the chat has exactly one goal.
 * <root>/bin goes first on PATH: the session runs in projects/<slug>/, and its prompt names
 * `acc` and `wt-new` without a folder.
 */
function turnEnv(root: string, meta: DispatchMeta, chat: ChatMeta | null): NodeJS.ProcessEnv {
  // The runner inherits the caller's environment, which may be another agent's turn.
  const { ACC_GOAL: _t, ACC_SESSION: _s, ACC_CHAT: _c, ACC_AGENT: _a, ACC_DISPATCH: _d, ...env } = process.env;
  const goals = chat ? attachedGoals(chat).map((t) => t.goal) : meta.goal ? [meta.goal] : [];
  return {
    ...HARNESSES[meta.agent]?.env, ...env, PATH: [path.join(root, "bin"), env.PATH].filter(Boolean).join(path.delimiter),
    ACC_MODE: "dispatched", ACC_AGENT: meta.agent,
    ...(chat ? { ACC_SESSION: chat.chat_id, ACC_CHAT: chat.chat_id } : {}),
    ...(goals.length === 1 ? { ACC_GOAL: goals[0] } : {}),
    // Its session hook asks for the messages of this dispatch.
    ...(HARNESSES[meta.agent]?.hookIntro ? { ACC_DISPATCH: meta.dispatch_id } : {}),
  };
}

/** The runner: one turn of the harness, written to the dispatch folder. */
async function turnMain(root: string, id: string): Promise<number> {
  const meta = findDispatch(root, id);
  if (!meta) return errorLine(`acc: no dispatch ${id}`);
  let stopping = false;
  let harnessChild: ChildProcess | null = null;
  let killTimer: NodeJS.Timeout | undefined;
  // The harness leads its own process group, so that the stop also reaches
  // the tools it started. SIGKILL follows if the turn does not end.
  const stop = () => {
    stopping = true;
    const pid = harnessChild?.pid;
    if (pid === undefined || killTimer) return;
    killGroup(pid, "SIGTERM");
    killTimer = setTimeout(() => {
      if (harnessChild?.pid === pid) killGroup(pid, "SIGKILL");
    }, STOP_KILL_MS);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", () => {});
  // The parent names this process in the lock right after the spawn. Wait
  // for that write, so that it cannot land after the release at the end.
  const deadline = Date.now() + OWNER_WAIT_MS;
  while (readLock(root, id)?.pid !== process.pid && Date.now() < deadline) await sleep(20);
  if (readLock(root, id)?.pid !== process.pid) writeLock(root, id, process.pid);
  try {
    const turnFile = path.join(dispatchDir(root, id), TURN_FILE);
    let message = "";
    let model = meta.model;
    try {
      const next = JSON.parse(fs.readFileSync(turnFile, "utf8"));
      if (typeof next?.message === "string") message = next.message;
      if (typeof next?.model === "string" || next?.model === null) model = next.model;
    } catch {
      // no turn file: the turn starts from the goal file with the dispatch's model
    }
    fs.rmSync(turnFile, { force: true });
    try {
      pruneDispatches(root, DISPATCH_KEEP_DAYS);
      pruneChats(root, DISPATCH_KEEP_DAYS);
    } catch (e: any) {
      process.stderr.write(`acc: cannot remove old dispatches and sessions: ${e.message}\n`);
    }
    // One turn: the message and model given, its items appended to the log.
    const runTurn = async (message: string, model: string | null): Promise<void> => {
      try {
        if (await runScript(root, "bin/sync.sh", ["pull"]) !== 0) {
          process.stderr.write("acc: sync pull failed; continuing with the local docs\n");
        }
        // Claude: the dispatch id names the session, and any earlier turn, even a
        // stopped one, started it. Codex: the thread id arrives in the stream, and
        // without one there is no thread to resume.
        // An adopted session started in a terminal: there is always one to resume.
        const first = meta.adopted_at ? false : meta.agent === "claude"
          ? !readItems(root, id).some((i) => i.type === "user")
          : meta.session_id === null;
        // Built after the pull, before this turn's user item, so that "since your
        // last message" counts from the previous message of this session.
        const chat = meta.chat_id ? readChat(root, meta.chat_id) : null;
        let note: string | null = null;
        try {
          note = joinParts(buildFollowNote(root, id, chat), buildNote(root, id, chat)) || null;
        } catch (e: any) {
          // A note is help for the agent, not a condition for the turn.
          process.stderr.write(`acc: cannot build the notes about other sessions: ${e?.message ?? e}\n`);
        }
        const user: ChatItem = { type: "user", text: message || STARTED_FROM_GOAL_FILE, at: stamp(), model };
        if (note) user.note = note;
        if (chat) user.chat_events = chat.events.length;
        appendItems(root, id, [user]);
        const harness = HARNESSES[meta.agent];
        if (!harness) {
          appendItems(root, id, [{
            type: "turn_end", at: stamp(), ok: false, exit_code: null, tokens: null, error: unknownAgent(meta.agent),
          }]);
          return;
        }
        let argv: string[];
        let text: string; // what the harness gets
        if (first) {
          const prompt = firstPrompt(root, meta, chat);
          if (prompt === null) throw new Error(`acc: dispatch ${id} has no session and no goal`);
          text = joinParts(prompt, note, message);
          argv = harness.firstTurn(text, model, id);
        } else {
          text = joinParts(note, message);
          argv = harness.nextTurn(meta.session_id as string, text, model);
        }
        if (stopping) {
          appendItems(root, id, [{ type: "stopped", at: stamp() }]);
          return;
        }
        await new Promise<void>((resolve, reject) => {
          let error: string | undefined;
          let errorKind: ErrorKind | undefined;
          // An exception in a stream handler stops the harness and fails the turn.
          let failure: unknown;
          let tokens: Tokens | null = null;
          let ranModel: string | undefined; // the model the harness reports
          // The model goes into meta.json as soon as it is known, so the page can show
          // it while the turn runs (turn_end has it after). `at` names the turn.
          const since = Date.parse(user.at as string);
          let lastLook = 0;
          const learn = (m: string | null | undefined) => {
            if (!m || m === ranModel) return;
            ranModel = m;
            try {
              updateMeta(root, id, (fresh) => ({ ...fresh, turn_model: { at: user.at as string, model: m } }));
            } catch (e: any) {
              process.stderr.write(`acc: cannot record the model of the turn: ${e?.message ?? e}\n`);
            }
          };
          // A harness whose stream does not name the model: look it up, at most once a second.
          const lookUp = (force: boolean) => {
            if (ranModel || !harness.turnModel || !meta.session_id) return;
            if (!force && Date.now() - lastLook < 1000) return;
            lastLook = Date.now();
            learn(harness.turnModel(meta.session_id, since));
          };
          const errLines: string[] = [];
          // Messages the harness got during the turn, that the agent does not have yet.
          // late: the agent answered once since, without it.
          const pending = new Map<string, { text: string; late: boolean }>();
          // The messages that the runner asked the harness to give back.
          const asking = new Set<string>();
          // The agent answered, and the turn goes on only for a message that it does not have yet.
          let waiting = false;
          let inputOpen = !!harness.input;
          const closeInput = () => {
            inputOpen = false;
            child.stdin?.end();
          };
          let nowTimer: NodeJS.Timeout | undefined;
          let done = false;
          let drainTimer: NodeJS.Timeout | undefined;
          const child = spawn(argv[0], argv.slice(1), {
            cwd: meta.cwd,
            env: turnEnv(root, meta, chat),
            stdio: [harness.input ? "pipe" : "ignore", "pipe", "pipe"],
            detached: true,
          });
          harnessChild = child;
          // The harness can end before it reads its input; its exit tells the result.
          child.stdin?.on("error", () => {});
          if (harness.input) child.stdin?.write(harness.input(text) + "\n");
          const guard = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
            try {
              fn(...a);
            } catch (e) {
              if (failure === undefined) {
                failure = e;
                if (child.pid !== undefined) killGroup(child.pid, "SIGTERM");
              }
            }
          };
          const finish = (item: ChatItem) => {
            if (done) return;
            done = true;
            harnessChild = null;
            clearTimeout(killTimer);
            clearTimeout(drainTimer);
            clearInterval(nowTimer);
            if (failure !== undefined) return reject(failure);
            try {
              appendItems(root, id, [stopping ? { type: "stopped", at: stamp() } : item]);
              resolve();
            } catch (e) {
              reject(e);
            }
          };
          const endOut = eachLine(child.stdout!, guard((line: string) => {
            const u = harness.parseLine(line);
            appendItems(root, id, u.items.map((i) => ({ ...i, at: stamp() }) as ChatItem));
            if (u.reply) child.stdin?.write(u.reply + "\n");
            const got = u.received ? pending.get(u.received) : undefined;
            // A turn without a login answers nothing: its messages stay in the queue.
            if (got && errorKind !== "auth") {
              pending.delete(u.received as string);
              waiting = false;
              appendItems(root, id, [{ type: "user", text: got.text, at: stamp(), model, during: true, qid: u.received as string }]);
              removeReceived(root, id, u.received as string);
            }
            if (u.takenBack) {
              const { id: qid, ok } = u.takenBack;
              asking.delete(qid);
              if (ok) pending.delete(qid);
              tookBack(root, id, qid, ok);
              if (waiting && !pending.size) closeInput();
            }
            if (u.done) {
              // A message that came too late for this answer gets its own: the harness gives one
              // more result. Wait for that one time only, so that the turn always ends.
              const more = errorKind !== "auth" && u.errorKind !== "auth" && [...pending.values()].some((p) => !p.late);
              for (const p of pending.values()) p.late = true;
              waiting = more;
              if (!more) closeInput();
            }
            if (u.sessionId && meta.session_id === null) {
              meta.session_id = u.sessionId;
              // Write a fresh copy: an old folder's isolation may have changed since this turn began.
              updateMeta(root, id, (fresh) => ({ ...fresh, session_id: u.sessionId as string }));
            }
            // A turn with more than one result used the tokens of each.
            const before: Tokens | null = tokens;
            if (u.tokens) {
              tokens = !before ? u.tokens : {
                input: before.input + u.tokens.input, output: before.output + u.tokens.output, cache_read: before.cache_read + u.tokens.cache_read,
              };
            }
            learn(u.model);
            lookUp(false);
            // The last result says how the turn ended.
            if (u.error || u.done) error = u.error;
            if (u.errorKind) errorKind = u.errorKind;
          }));
          const endErr = eachLine(child.stderr!, guard((line: string) => {
            errLines.push(line);
            if (errLines.length > STDERR_KEEP) errLines.shift();
          }));
          if (harness.during) {
            nowTimer = setInterval(() => {
              if (!inputOpen || stopping) return;
              try {
                for (const q of takeNow(root, id, model)) {
                  pending.set(q.qid, { text: q.message, late: false });
                  child.stdin?.write(harness.during!(q.message, q.qid) + "\n");
                }
                for (const q of readQueue(root, id)) {
                  if (!q.back || !harness.takeBack || asking.has(q.qid) || !pending.has(q.qid)) continue;
                  asking.add(q.qid);
                  child.stdin?.write(harness.takeBack(q.qid) + "\n");
                }
              } catch (e: any) {
                // The guard is busy: the next look tries again.
                process.stderr.write(`acc: cannot read the messages for this turn: ${e?.message ?? e}\n`);
              }
            }, NOW_POLL_MS);
          }
          child.on("error", (e) => {
            // Only a failed spawn has no 'close' event to wait for.
            if (child.pid === undefined) {
              finish({
                type: "turn_end", at: stamp(), ok: false, exit_code: null, tokens: null,
                error: `acc: cannot start ${argv[0]}: ${e.message}`,
              });
            }
          });
          const endTurn = (code: number | null) => {
            if (done) return;
            endOut();
            endErr();
            child.stdout?.destroy();
            child.stderr?.destroy();
            lookUp(true);
            const ok = code === 0 && error === undefined;
            const end: ChatItem = { type: "turn_end", at: stamp(), ok, exit_code: code, tokens, ...(ranModel ? { model: ranModel } : {}) };
            if (!ok) {
              end.error = error ?? (errLines.join("\n") || `${argv[0]} exited with code ${code}`);
              if (errorKind || harness.isAuthError(end.error)) end.error_kind = errorKind ?? "auth";
            }
            finish(end);
          };
          // 'close' waits for every process that holds the pipes. A child that
          // the harness left running can hold them, so the turn also ends a
          // short time after the harness itself exits.
          child.on("exit", (code) => {
            drainTimer = setTimeout(() => endTurn(code), EXIT_DRAIN_MS);
          });
          child.on("close", (code) => endTurn(code));
        });
      } catch (e: any) {
        // Without a turn_end the chat would show the message with no answer.
        const msg = e?.message ?? String(e);
        try {
          appendItems(root, id, [{ type: "turn_end", at: stamp(), ok: false, exit_code: null, tokens: null, error: msg }]);
        } catch (e2: any) {
          process.stderr.write(`acc: the turn failed (${msg}) and the failure was not recorded: ${e2?.message ?? e2}\n`);
        }
      }
    };
    // The first turn, then each queued message (finishTurn) until the queue is
    // empty. A stopped turn ends the loop; Stop already cleared the queue.
    let next: { message: string; model: string | null } | null = { message, model };
    while (next) {
      await runTurn(next.message, next.model);
      if (await runScript(root, "bin/sync.sh", ["push"]) !== 0) {
        process.stderr.write("acc: sync push failed; run 'acc sync push' to retry\n");
      }
      if (stopping) break;
      // With no valid login, the queued messages would fail the same way.
      const last = readItems(root, id).at(-1);
      next = finishTurn(root, id, process.pid, last?.type === "turn_end" && last.error_kind === "auth");
    }
  } finally {
    // finishTurn released the lock already when the queue was empty; this is
    // for a stop or a failure. It removes only this runner's lock.
    releaseLock(root, id, process.pid);
  }
  return 0;
}

// --- acc ask ---------------------------------------------------------------
// An agent whose CLI has no question tool asks with this command: the question
// goes on the page like Claude's own (harness.ts claudeRequest).

const ASK_USAGE = 'usage: acc ask "<question>" [--choice "<label>[: <description>]"]... [--multi] [--header <text>]';

async function askMain(args: string[], root: string): Promise<number> {
  const q: Question = { question: "", header: "", multi: false, choices: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--multi") q.multi = true;
    else if ((a === "--choice" || a === "--header") && args[i + 1]?.trim()) {
      const v = args[++i].trim();
      const cut = v.indexOf(": ");
      if (a === "--header") q.header = v;
      else q.choices.push(cut > 0 ? { label: v.slice(0, cut).trim(), description: v.slice(cut + 2).trim() } : { label: v, description: "" });
    } else if (!a.startsWith("-") && a.trim() && !q.question) q.question = a.trim();
    else return errorLine(ASK_USAGE);
  }
  if (!q.question || (q.multi && !q.choices.length)) return errorLine(ASK_USAGE);
  const session = process.env.ACC_SESSION;
  const turn = session
    ? chatDispatches(root, session).find((v) => v.meta.agent === process.env.ACC_AGENT && v.running)
    : undefined;
  if (!turn) return errorLine("acc: ask works only in a turn that the status page runs; ask in your reply instead");
  appendItems(root, turn.id, [{ type: "question", at: stamp(), questions: [q] }]);
  await writeOut(`${ASKED}\n`);
  return 0;
}

// --- acc session ----------------------------------------------------------------
// A chat belongs to one project and has at most one dispatch per harness. Its
// dispatches run in the project folder. Goals attach to it and detach from it.

const CHAT_USAGE = "usage: acc session new <project> [--goal <goal>] [--title <title>] [--follows <session>]"
  + " | send <session> --agent claude|codex [--model <model>] [--wait] [--queue] -- <message>"
  + " | adopt <session> | attach [<session>] <goal> | detach [<session>] <goal> | rename <session> <title> | rename <session> --auto"
  + " | archive <session>... | unarchive <session>..."
  + " | snooze --until <iso> <session>... | unsnooze <session>... | rm <session> | ls [<project>] [--all] [--json]"
  + " (a <message> or <title> of - is read from stdin)";
const NEW_CHAT_TITLE = "New session";
const IN_TERMINAL = "acc: the session runs in a terminal; stop it there, or take it over on the status page";
const TITLE_MAX = 80;
const SLUG_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** Who acts: the harness of the turn that runs this command, else the user. */
function actor(): string {
  const agent = process.env.ACC_AGENT;
  return agent && HARNESSES[agent] ? agent : "user";
}

const goalPath = (root: string, goal: string) => {
  const [project, slug] = goal.split("/");
  return path.join(root, "projects", project, "goals", `${slug}.md`);
};

/** Attaching a paused goal to a chat restarts it: set its status to active. Other statuses stay. */
function reactivate(root: string, goal: string): void {
  const f = goalPath(root, goal);
  if (parseFrontmatter(fs.readFileSync(f, "utf8")).status === "paused") setGoalStatus(f, "active");
}

/** Give old goal dispatches their chats. Returns the error line, or null. */
function migrate(root: string): string | null {
  try {
    migrateDispatches(root);
    return null;
  } catch (e: any) {
    return `acc: cannot move old dispatches into sessions: ${e?.message ?? e}`;
  }
}

/** project/goal for `goal` or `project/goal` in the chat's project, or the error line. */
function chatGoal(root: string, project: string, arg: string): string {
  const full = arg.includes("/") ? arg : `${project}/${arg}`;
  const m = GOAL_RE.exec(full);
  if (!m) return `acc: '${arg}' is not a goal`;
  if (m[1] !== project) return `acc: goal ${full} is not in project ${project}`;
  const t = resolveGoal(root, full);
  return typeof t === "string" ? t : `${t.project}/${t.goal}`;
}

/** The chat, or the error line. */
function findChat(root: string, id: string): ChatMeta | string {
  try {
    // A terminal session gets its stored chat on its first command.
    return storeChat(root, id) ?? `acc: no session ${id}`;
  } catch {
    return `acc: no session ${id}`;
  }
}

/** The title that a first message gives: its first line that is not empty, at most TITLE_MAX characters. */
function titleFrom(message: string): string {
  const line = message.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return line.slice(0, TITLE_MAX);
}

/**
 * Send a message to the chat's session of this harness: find that dispatch or
 * create it, then start the turn. While a turn runs, the agent gets the
 * message during it, or after it with queueIt or a harness that takes none during a turn. The caller checks the agent and Codex trust.
 */
async function sendChat(
  root: string, chatId: string, agent: string, message: string, model: string | null, wait: boolean, queueIt = false,
): Promise<number> {
  let id = "";
  let created = false;
  // Under the chat's guard, so that two sends never create two sessions of one harness.
  // A delete or a prune can remove the chat meanwhile: updateChat then throws "no chat <id>".
  try {
    updateChat(root, chatId, (m) => {
      // Without a project there is no folder that the write guard limits the agent to.
      if (m.project === null) throw new ValueError("this session is not in a project; continue it in a terminal");
      const found = chatDispatches(root, chatId).find((v) => v.meta.agent === agent);
      if (found) {
        if (!fs.existsSync(found.meta.cwd)) throw new ValueError("the folder of this session is gone");
        id = found.id;
      } else {
        id = crypto.randomUUID();
        created = true;
        createDispatch(root, {
          // The model applies to one turn only; its user item records it.
          dispatch_id: id, agent, model: null, chat_id: chatId, cwd: path.join(root, "projects", m.project),
          // Claude takes the session id we give it; Codex names its thread in the stream.
          session_id: agent === "claude" ? id : null, created_at: stamp(),
        });
      }
      if (m.title === NEW_CHAT_TITLE && titleFrom(message)) m.title = titleFrom(message);
      // A message brings an archived chat back.
      delete m.archived_at;
    });
  } catch (e) {
    if (e instanceof ValueError) return errorLine(`acc: ${e.message}`);
    throw e;
  }
  if (created) return startTurn(root, id, message, model, wait);
  const meta = findDispatch(root, id);
  if (!meta) return errorLine(`acc: no dispatch ${id}`);
  try {
    closeStale(root, id);
  } catch (e: any) {
    return errorLine(`acc: ${e.message}`);
  }
  // One writer at a time: while the session runs in a terminal, the chat does not send.
  const record = meta.session_id ? readRecord(root, meta.session_id) : null;
  if (record && isLiveTerminal(record)) return errorLine(IN_TERMINAL);
  // A turn runs: the message goes into it, or waits in the queue and runs as the next turn.
  if (lockState(root, id) === "running") {
    let queued;
    try {
      queued = enqueueIfRunning(root, id, message, model ?? meta.model, crypto.randomUUID(), stamp(), !queueIt && takesDuring(agent));
    } catch (e: any) {
      return errorLine(`acc: ${e.message}`);
    }
    if (queued) {
      await writeOut(`${id}\nqueued ${queued.qid}\n`);
      return 0;
    }
  }
  // meta.model is null except in folders from before the model became per turn.
  return startTurn(root, id, message, model ?? meta.model, wait);
}

/**
 * Give a session that started in a terminal a chat, and print the chat id.
 * The chat's one dispatch resumes the session in the session's own folder, and
 * the chat shows the earlier turns from the transcript. A session that a chat
 * already resumes prints that chat. The session may still run in the
 * terminal: the chat then waits until it ends or the user takes it over.
 */
async function adoptSession(root: string, sessionId: string): Promise<number> {
  const record = readRecord(root, sessionId);
  if (!record) return errorLine(`acc: no session ${sessionId}`);
  const sid = record.session_id;
  for (const did of dispatchIds(root)) {
    const m = findDispatch(root, did);
    if (m?.session_id === sid && m.chat_id && readChat(root, m.chat_id)) {
      await writeOut(`${m.chat_id}\n`);
      return 0;
    }
  }
  if (!HARNESSES[record.agent]) return errorLine(unknownAgent(record.agent));
  if (codexRefused(record.agent)) return errorLine(CODEX_UNTRUSTED);
  if (recordProject(root, record) === null) return errorLine(`acc: session ${sid} is not in a project`);
  if (!record.cwd || !fs.existsSync(record.cwd)) return errorLine(`acc: the folder of session ${sid} is gone`);
  const chat = storeChat(root, sid);
  if (!chat) return errorLine(`acc: no session ${sid}`);
  await writeOut(`${chat.chat_id}\n`);
  return 0;
}

async function chatMain(args: string[], root: string): Promise<number> {
  const [sub, ...rest] = args;
  const migrated = migrate(root);
  if (migrated !== null) return errorLine(migrated);
  const opts: Record<string, string[]> = {};
  const positional: string[] = [];
  const flags = new Set<string>();
  let tail = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (tail || !a.startsWith("-")) positional.push(a);
    else if (a === "--") tail = true;
    else if (a === "--wait" || a === "--json" || a === "--all" || a === "--auto" || a === "--queue") flags.add(a.slice(2));
    else if (["--goal", "--title", "--agent", "--model", "--until", "--follows"].includes(a) && rest[i + 1] !== undefined) {
      (opts[a.slice(2)] ??= []).push(rest[++i]);
    } else return errorLine(CHAT_USAGE);
  }
  // True when the command got an option or flag outside the allowed ones, or an option twice.
  const extra = (allowed: string[], repeat: string[] = []) =>
    [...Object.keys(opts), ...flags].some((k) => !allowed.includes(k))
    || Object.entries(opts).some(([k, v]) => v.length > 1 && !repeat.includes(k));
  const one = (k: string) => opts[k]?.[0];

  if (sub === "new") {
    if (extra(["goal", "title", "follows"]) || positional.length !== 1) return errorLine(CHAT_USAGE);
    const project = positional[0];
    if (!SLUG_RE.test(project) || !fs.existsSync(path.join(root, "projects", project, "PROJECT.md"))) {
      return errorLine(`acc: no project ${project}`);
    }
    const goals: string[] = [];
    for (const arg of opts.goal ?? []) {
      const t = chatGoal(root, project, arg);
      if (t.startsWith("acc:")) return errorLine(t);
      if (!goals.includes(t)) goals.push(t);
    }
    const follows = one("follows");
    if (follows !== undefined && !(ID_RE.test(follows) && loadChat(root, follows))) return errorLine(`acc: no session ${follows}`);
    // A title given here is the user's: no automatic titles for this chat.
    const given = one("title")?.trim();
    const chat = createChat(root, project, given || NEW_CHAT_TITLE, given ? "user" : "auto");
    if (follows !== undefined) updateChat(root, chat.chat_id, (m) => { m.follows = follows; });
    if (goals.length) {
      const by = actor();
      updateChat(root, chat.chat_id, (m) => {
        for (const goal of goals) m.events.push({ type: "attach", goal, by, at: stamp() });
      });
      for (const goal of goals) reactivate(root, goal);
    }
    await writeOut(`${chat.chat_id}\n`);
    return 0;
  }

  if (sub === "send") {
    const agent = one("agent");
    if (extra(["agent", "model", "wait", "queue"]) || !agent || positional.length !== 2 || !positional[1]) {
      return errorLine(CHAT_USAGE);
    }
    const chat = findChat(root, positional[0]);
    if (typeof chat === "string") return errorLine(chat);
    if (!HARNESSES[agent]) return errorLine(unknownAgent(agent));
    if (codexRefused(agent)) return errorLine(CODEX_UNTRUSTED);
    const message = argText(positional[1]);
    if (!message) return errorLine(CHAT_USAGE);
    return sendChat(root, chat.chat_id, agent, message, one("model") ?? null, flags.has("wait"), flags.has("queue"));
  }

  if (sub === "adopt") {
    // Continue a terminal session in a chat: a chat with one dispatch that resumes the session.
    if (extra([]) || positional.length !== 1) return errorLine(CHAT_USAGE);
    return adoptSession(root, positional[0]);
  }

  if (sub === "attach" || sub === "detach") {
    if (extra([]) || positional.length < 1 || positional.length > 2) return errorLine(CHAT_USAGE);
    const chatId = positional.length === 2 ? positional[0] : process.env.ACC_SESSION ?? process.env.ACC_CHAT;
    if (!chatId) return errorLine("acc: name the session, or run this in a session turn (ACC_SESSION is not set)");
    const chat = findChat(root, chatId);
    if (typeof chat === "string") return errorLine(chat);
    const arg = positional[positional.length - 1];
    let goal: string;
    if (chat.project === null) return errorLine("acc: this session is not in a project, so it cannot have a goal");
    if (sub === "attach") {
      goal = chatGoal(root, chat.project, arg);
      if (goal.startsWith("acc:")) return errorLine(goal);
    } else {
      // A detach needs no goal file: the goal may be gone.
      goal = arg.includes("/") ? arg : `${chat.project}/${arg}`;
    }
    const isAttached = (m: ChatMeta) => attachedGoals(m).some((t) => t.goal === goal);
    if (isAttached(chat) === (sub === "attach")) return 0;
    const by = actor();
    let wrote = false;
    updateChat(root, chat.chat_id, (m) => {
      // Check again under the guard: another command may have done it meanwhile.
      if (isAttached(m) !== (sub === "attach")) {
        // A chat has one goal: an attach detaches the current one in the same write.
        if (sub === "attach") {
          for (const t of attachedGoals(m)) m.events.push({ type: "detach", goal: t.goal, by, at: stamp() });
        }
        m.events.push({ type: sub, goal, by, at: stamp() });
        wrote = true;
      }
    });
    if (wrote && sub === "attach") reactivate(root, goal);
    return 0;
  }

  if (sub === "rename") {
    // rename <session> <title>: the user's title; automatic titles stop.
    // rename <session> --auto: back to the automatic title; the user's title stays as the fallback.
    const auto = flags.has("auto");
    if (extra(["auto"]) || positional.length !== (auto ? 1 : 2)) return errorLine(CHAT_USAGE);
    const title = auto ? "" : argText(positional[1]).trim();
    if (!auto && !title) return errorLine(CHAT_USAGE);
    const chat = findChat(root, positional[0]);
    if (typeof chat === "string") return errorLine(chat);
    updateChat(root, chat.chat_id, (m) => {
      if (auto) m.title_source = "auto";
      else {
        m.title = title;
        m.title_source = "user";
      }
    });
    return 0;
  }

  if (sub === "archive" || sub === "unarchive" || sub === "snooze" || sub === "unsnooze") {
    // The chat and its sessions stay; a later turn also brings it back.
    // One unknown id does not stop the others.
    if (extra(sub === "snooze" ? ["until"] : []) || positional.length < 1) return errorLine(CHAT_USAGE);
    let until = "";
    if (sub === "snooze") {
      const given = one("until");
      if (given === undefined) return errorLine(CHAT_USAGE);
      const t = snoozeTime(given, now());
      if (t === null) {
        return errorLine(`acc: --until must be a time in the next ${SNOOZE_MAX_DAYS} days`);
      }
      until = iso(t)!;
    }
    let failed: string | null = null;
    for (const arg of positional) {
      const chat = findChat(root, arg);
      if (typeof chat === "string") {
        failed ??= chat;
        continue;
      }
      updateChat(root, chat.chat_id, (m) => {
        if (sub === "archive") m.archived_at = stamp();
        else if (sub === "unarchive") delete m.archived_at;
        else if (sub === "snooze") {
          m.snoozed_until = until;
          m.snoozed_at = stamp();
        } else {
          delete m.snoozed_until;
          delete m.snoozed_at;
        }
      });
    }
    return failed === null ? 0 : errorLine(failed);
  }

  if (sub === "rm") {
    if (extra([]) || positional.length !== 1) return errorLine(CHAT_USAGE);
    const chat = findChat(root, positional[0]);
    if (typeof chat === "string") return errorLine(chat);
    if (!deleteChat(root, chat.chat_id)) return errorLine("acc: a turn is running in this session; stop it first");
    return 0;
  }

  if (sub === "ls") {
    if (extra(["json", "all"]) || positional.length > 1) return errorLine(CHAT_USAGE);
    const project = positional[0];
    const center = new Center(root);
    const rows = center.chats(await center.sessions([], []))
      .filter((c) => !project || c.project === project)
      .filter((c) => flags.has("all") || (c.state !== "ended" && !c.archived));
    if (flags.has("json")) {
      await writeOut(JSON.stringify(rows, null, 1) + "\n");
      return 0;
    }
    await writeOut(rows.map((c) =>
      [(c.archived ? "archived" : c.state).padEnd(9), c.agents.join(",").padEnd(7), c.id,
        c.goals.join(",") || c.project || "-", c.title, c.resume ?? ""].join("  ").trimEnd() + "\n").join(""));
    return 0;
  }

  return errorLine(CHAT_USAGE);
}

export const COMMANDS: AccCommand[] = [
  { name: "help", summary: "List the commands", run: async (_a, _r) => { process.stdout.write(helpText()); return 0; } },
  { name: "status", summary: "Show every goal, worktree, session, and release", run: (a, r) => statusMain(["--root", r, ...a], "acc status") },
  { name: "run", summary: "Start an agent on a goal: run <project>/<goal> [--agent claude|codex] [--model m] [--dry-run]", run: runMain },
  {
    name: "dispatch",
    summary: "Run a goal without a terminal: dispatch <project>/<goal> [--agent a] [--model m] [message],"
      + " --id <id> [--model m] <message>, --isolate <id> on|off, --wait-idle <id>",
    run: dispatchMain,
  },
  {
    name: "session",
    summary: "Work with sessions: session new <project> [--goal g], send <session> --agent a -- <message>,"
      + " attach|detach [<session>] <goal>, rename <session> <title>|--auto, archive|unarchive <session>..., snooze --until <iso> <session>..., unsnooze <session>..., rm <session>, ls [<project>] [--all] [--json]",
    run: chatMain,
  },
  { name: "ask", summary: 'Ask the user a question from a session\'s turn: ask "<question>" [--choice "<label>[: <description>]"]... [--multi] [--header h]', run: askMain },
  { name: "chat", summary: "The old name of session; it still works", run: chatMain },
  { name: "sessions", summary: "The same as session ls: list the open sessions; --all adds the ended and archived ones", run: (a, r) => chatMain(["ls", ...a], r) },
  { name: "dashboard", summary: "Start, stop, or inspect the status page", run: script("bin/dashboard") },
  {
    name: "wt",
    summary: "Manage worktrees: wt new|ls|prune",
    run: async (args, root) => {
      const rel = WT_SCRIPTS[args[0] ?? ""];
      if (!rel) {
        process.stderr.write("usage: acc wt new|ls|prune [args]\n");
        return 2;
      }
      return runScript(root, rel, args.slice(1));
    },
  },
  {
    name: "goal",
    summary: "Create a goal without a worktree: goal new <goal> [--project p] [--title t] [--description d] [--ticket r]",
    run: async (args, root) => {
      if (args[0] !== "new") {
        process.stderr.write("usage: acc goal new <goal> [--project p] [--title t] [--description d] [--ticket r]\n");
        return 2;
      }
      return runScript(root, "bin/goal-new", args.slice(1));
    },
  },
  { name: "sync", summary: "Pull or push the control-center docs: sync pull|push", run: script("bin/sync.sh") },
  { name: "link", summary: "Wire this center into the agent CLIs", run: script("bin/link.sh") },
  { name: "bootstrap", summary: "Set up a new control center", run: script("bin/bootstrap.sh") },
  { name: "branch-status", summary: "Report whether a goal branch has merged", run: script("bin/branch-status") },
  { name: "icons", summary: "Manage custom project icons", run: script("bin/icons") },
];

export function helpText(): string {
  const w = Math.max(...COMMANDS.map((c) => c.name.length));
  return "usage: acc <command> [args]\n\ncommands:\n"
    + COMMANDS.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}\n`).join("");
}

export async function main(argv: string[], root: string): Promise<number> {
  if (argv.length === 0) {
    process.stdout.write(helpText());
    return 0;
  }
  const cmd = COMMANDS.find((c) => c.name === argv[0]);
  if (!cmd) {
    process.stderr.write(`acc: unknown command '${argv[0]}'\n${helpText()}`);
    return 2;
  }
  migrateStateDirs(root);
  return cmd.run(argv.slice(1), root);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, ...rest] = process.argv.slice(2);
  main(rest, root).then((code) => process.exit(code), (e) => {
    // A refusal (a bad id, or a folder that a delete or prune removed meanwhile) is one line, exit 2.
    if (e instanceof ValueError) {
      process.stderr.write(`acc: ${e.message}\n`);
      process.exit(2);
    }
    console.error(e?.stack || String(e));
    process.exit(1);
  });
}
