// A chat's session that runs in a terminal. The chat and the terminal resume
// the same harness session, and only one of them may write to it at a time:
// while a live terminal session record names the session, the chat does not
// send. "Take over here" stops the terminal's agent process so that the chat
// can continue the session.
import { harnessSessionsDir } from "./state-dirs.ts";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chatDispatches, processStart, readLock, type DispatchMeta } from "./dispatch.ts";
import { readSessionRecord, type SessionRecord } from "./session-record.ts";

const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

/** The session record of one session id, or null. */
export function readRecord(root: string, sessionId: string): SessionRecord | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(harnessSessionsDir(root), `${sessionId}.json`), "utf8"));
    return readSessionRecord(raw, sessionId);
  } catch {
    return null;
  }
}

/**
 * True when the record names a terminal session that runs now: an interactive
 * session that has not ended, whose process exists and has the start time the
 * record keeps. A record without a start time cannot prove it is the same
 * process, so it does not count.
 */
export function isLiveTerminal(r: SessionRecord): boolean {
  if (r.mode !== "interactive" || r.ended_at !== null || r.pid === null || r.pid_started === null) return false;
  return processStart(r.pid) === r.pid_started;
}

/** The chat's live terminal session: the record and the dispatch whose session it is. */
export function chatTerminal(root: string, chatId: string): { record: SessionRecord; meta: DispatchMeta } | null {
  for (const v of chatDispatches(root, chatId)) {
    const sid = v.meta.session_id;
    if (!sid) continue;
    const record = readRecord(root, sid);
    if (record && isLiveTerminal(record)) return { record, meta: v.meta };
  }
  return null;
}

/** Quotes a folder for a shell command only when it needs it (as session-record.ts does). */
const shArg = (s: string): string => (/^[A-Za-z0-9_./+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The harness command that resumes a session id. */
export function resumeArgs(agent: string, sessionId: string): string {
  return agent === "codex" ? `codex resume ${sessionId}` : `${agent} --resume ${sessionId}`;
}

/**
 * The command that continues the session in a terminal: the session record's
 * resume command when it has one, else `cd <folder> && <harness> --resume <id>`.
 * Null when the session has no id yet (a Codex thread before its first turn).
 */
export function resumeCommand(meta: Pick<DispatchMeta, "agent" | "cwd" | "session_id">, record: SessionRecord | null): string | null {
  if (record?.resume_command) return record.resume_command;
  if (!meta.session_id || !SESSION_ID_RE.test(meta.session_id)) return null;
  return `cd ${shArg(meta.cwd)} && ${resumeArgs(meta.agent, meta.session_id)}`;
}

/** The parent pid of a process, or null when ps gives none. */
function parentPid(pid: number): number | null {
  const r = spawnSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
  const n = Number(r.stdout.trim());
  return r.status === 0 && Number.isInteger(n) && n > 0 ? n : null;
}

export type TakeoverResult =
  | { ok: true; pid: number }
  | { ok: false; code: 404 | 409; error: string };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Stop the terminal process of the chat's session, so that the chat can
 * continue it. The only process it signals is the pid in the chat's own
 * terminal session record, and only after the start-time check: a reused pid
 * has another start time. It never signals this server, a process this server
 * started, or a turn runner of the chat. It sends SIGTERM and waits up to
 * `waitMs` for the process to exit. When the process does not exit, it
 * reports that; it changes no file either way.
 */
export async function takeOver(root: string, chatId: string, waitMs = 10_000, pollMs = 200): Promise<TakeoverResult> {
  const found = chatTerminal(root, chatId);
  if (!found) return { ok: false, code: 409, error: "The session does not run in a terminal" };
  const { record } = found;
  const pid = record.pid as number;
  const started = record.pid_started as string;
  const runners = chatDispatches(root, chatId).map((v) => readLock(root, v.id)?.pid);
  if (pid <= 1 || pid === process.pid || parentPid(pid) === process.pid || runners.includes(pid)) {
    return { ok: false, code: 409, error: "The session's process is not a terminal session; nothing was stopped" };
  }
  // Check again right before the signal: the start time proves it is the same process.
  if (processStart(pid) !== started) return { ok: false, code: 409, error: "The session does not run in a terminal" };
  try {
    process.kill(pid, "SIGTERM");
  } catch (e: any) {
    if (e.code === "ESRCH") return { ok: true, pid };
    return { ok: false, code: 409, error: `Cannot stop ${record.agent} in the terminal (pid ${pid}): ${e.code ?? e.message}` };
  }
  const deadline = Date.now() + waitMs;
  const name = record.agent.charAt(0).toUpperCase() + record.agent.slice(1);
  for (;;) {
    if (processStart(pid) !== started) return { ok: true, pid };
    if (Date.now() >= deadline) break;
    await sleep(pollMs);
  }
  return {
    ok: false, code: 409,
    error: `${name} in the terminal (pid ${pid}) did not stop within ${Math.round(waitMs / 1000)} seconds. The session stays in the terminal.`,
  };
}
