// Reads one session record file (.state/harness-sessions/<id>.json) into the neutral
// version 1 shape. The format is specified in bin/adapters/SESSION-RECORD.md.
// Records without a `version` field come from the old Claude-only hook; they are
// mapped here so the rest of the server never sees Claude event names.
import { pyStr } from "./util.ts";

export type RecordState = "working" | "needs-you" | "waiting" | "idle";
export type EndReason = "exited" | "cleared" | "logged-out" | "other";

export interface SessionRecord {
  version: 1; session_id: string; agent: string;
  mode: "interactive" | "dispatched"; goal: string | null; // "project/goal"
  state: RecordState; cwd: string; transcript_path: string | null;
  started_at: string | null; last_activity: string | null;
  notification: string | null; turns: number; turn_started: string | null;
  first_prompt: string | null; last_prompt: string | null;
  last_message: string | null; title: string | null; compactions: number;
  pid: number | null; pid_started: string | null;
  ended_at: string | null; end_reason: EndReason | null; start_source: string | null;
  resume_command: string | null;
}

// Quotes a folder for a shell command only when it needs it, so that plain
// paths stay readable. Matches the adapters' jq filter.
const shArg = (s: string): string => (/^[A-Za-z0-9_./+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

const STATES: readonly string[] = ["working", "needs-you", "waiting", "idle"];
const END_REASONS: readonly string[] = ["exited", "cleared", "logged-out", "other"];

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const pid = (v: unknown): number | null => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
};

// Claude Code hook event names, as the old hook stored them in `last_event`.
const OLD_STATE: Record<string, RecordState> = {
  Notification: "needs-you", Stop: "waiting",
  UserPromptSubmit: "working", PreCompact: "working", PostToolUse: "working",
};
const OLD_END: Record<string, EndReason> = {
  prompt_input_exit: "exited", clear: "cleared", logout: "logged-out",
};

export function readSessionRecord(raw: unknown, fallbackId: string): SessionRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const version = r.version;
  if (version !== undefined && version !== 1) return null;
  const id = str(r.session_id) ?? fallbackId;
  const old = version === undefined;
  let agent: string | null;
  let state: RecordState;
  let endReason: EndReason | null;
  let resume: string | null;
  if (old) {
    agent = str(r.agent) ?? "claude";
    state = OLD_STATE[String(r.last_event)] ?? "idle";
    const er = str(r.end_reason);
    endReason = er === null ? null : OLD_END[er] ?? "other";
    resume = `cd ${shArg(pyStr(r.cwd ?? null))} && claude --resume ${pyStr(id)}`;
  } else {
    agent = str(r.agent);
    if (agent === null) return null;
    state = STATES.includes(r.state as string) ? (r.state as RecordState) : "idle";
    const er = str(r.end_reason);
    endReason = er === null ? null : END_REASONS.includes(er) ? (er as EndReason) : "other";
    resume = str(r.resume_command);
  }
  return {
    version: 1, session_id: id, agent,
    mode: r.mode === "dispatched" ? "dispatched" : "interactive", goal: str(r.goal),
    state, cwd: typeof r.cwd === "string" ? r.cwd : "", transcript_path: str(r.transcript_path),
    started_at: str(r.started_at), last_activity: str(r.last_activity),
    notification: str(r.notification), turns: num(r.turns, 0), turn_started: str(r.turn_started),
    first_prompt: str(r.first_prompt), last_prompt: str(r.last_prompt),
    last_message: str(r.last_message), title: str(r.title), compactions: num(r.compactions, 0),
    pid: pid(r.pid), pid_started: str(r.pid_started),
    ended_at: str(r.ended_at), end_reason: endReason, start_source: str(r.start_source),
    resume_command: resume,
  };
}
