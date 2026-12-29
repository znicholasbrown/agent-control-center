// Shapes of GET /api/state (dashboard/server). Fields are optional where the
// server leaves them out when a read failed: a missing value means unknown.

export type Bucket = "inflight" | "paused" | "dangling" | "archived"
export type SessionState = "needs-you" | "waiting" | "working" | "idle" | "lost" | "ended"
export type MergeState =
  | "local" | "pushed" | "gone" | "open" | "closed" | "merged" | "merged-elsewhere"
  | "fresh" | "missing" | "unknown" | "trunk"

export interface Reason { code: string; text: string }

export interface Goal {
  id: string
  project: string
  goal: string | null
  kind?: "orphan-worktree"
  title: string
  next_step?: string
  current_state?: string
  status: string
  status_raw: string
  bucket: Bucket
  reasons: Reason[]
  repo?: string | null
  branch?: string | null
  ticket?: string | null
  /** Each ticket in `ticket`, placed by the project's tracker (server tickets.ts); empty for none. */
  ticket_links?: { url: string | null; label: string; kind: "linear" | "github" | "jira" | "link" | null }[]
  /** The goal file's `worktrees:` list as written; orphan worktree rows have none. */
  worktree_keys?: string[]
  /** The listed worktrees found on this machine, in the listed order (an orphan row: its own). */
  worktree_ids: string[]
  /** Worktrees that the goal's sessions wrote to and that are not in worktree_ids, newest write first. Its sessions: those attached to the goal now. */
  session_worktrees: string[]
  updated?: string | null
  last_activity: string | null
  sessions: string[]
  goal_rel?: string
  /** At most two sentences from the summarizer; null before the first run. */
  summary: { text: string; at: string } | null
}

export interface PullRequest {
  number: number
  title: string
  state: "OPEN" | "CLOSED" | "MERGED"
  baseRefName: string
  url: string
  isDraft: boolean
  mergedAt: string | null
  reviewDecision: string | null
  /** Open PRs: review threads not resolved, last comment not by the PR author. Null when unknown. */
  unanswered: number | null
  headRefOid: string
  mergeCommit: string | null
  stale?: boolean
}

export interface Worktree {
  id: string
  project: string
  repo: string
  name: string
  path: string
  rel: string
  is_main: boolean
  branch: string | null
  missing: boolean
  head?: { sha: string; subject: string; date: string }
  trunk?: { ref: string; ahead: number; behind: number } | null
  dirty?: number | null
  untracked?: number | null
  local_only?: number | null
  local_only_effective?: number | null
  remote_branch?: boolean
  pr?: PullRequest
  pr_note?: string
  merge?: { state: MergeState; label: string; into?: string; via?: string }
  released?: { state: "released" | "unreleased" | "unknown" | "no-releases"; tag?: string | null }
  cleanup?: { safe: boolean; suggested: boolean; reason: string }
  goal_id: string | null
  goal_status: string | null
  last_activity: string | null
}

export interface Commit { sha: string; subject: string; date: string; author: string }

export interface Repo {
  key: string
  slug: string | null
  name: string
  projects: string[]
  default_branch: string
  trunk_head: { sha: string; subject: string; date: string } | null
  main_behind: number | null
  release: {
    mode: string
    tag: string | null
    source?: "github" | "tag"
    name?: string
    date?: string | null
    url?: string | null
    unreleased_count?: number | null
    unreleased?: Commit[] | null
  }
}

/**
 * The record of one harness session: a session that the agent CLI (Claude
 * Code, Codex) keeps. For internals only; the page lists Session, which can
 * hold several of these.
 */
export interface HarnessSession {
  id: string
  /** The Session it belongs to. */
  chat_id: string
  /** Its session is archived. */
  archived: boolean
  agent: string
  state: SessionState
  cwd: string
  project: string | null
  worktree_id: string | null
  started_at: string | null
  last_activity: string | null
  ended_at: string | null
  end_reason: string | null
  notification: string | null
  first_prompt: string | null
  last_prompt: string | null
  /** The agent's own name for the session, when it keeps one (Claude Code does). */
  title?: string | null
  /** The agent's last reply before it stopped, shortened. */
  last_message?: string | null
  /** Written by the configured summarizer command while the session waits; see Settings. */
  summary?: { doing: string | null; needs_you: string | null; asks: boolean | null; at: string | null; error: string | null } | null
  compactions: number
  turns: number
  /** When the current turn started (the last prompt you sent); missing in records from before. */
  turn_started?: string | null
  mode: "interactive" | "dispatched"
  /** "project/goal" when the agent was started for a goal. */
  goal: string | null
  /** Null when the agent has no resume command. */
  resume: string | null
  /** Set when the page started the session without a terminal (a dispatch). */
  dispatch?: { id: string; running: boolean; failed: boolean; tokens: Tokens; agent?: string; isolated?: boolean; chat_id?: string | null; /** It asked a question that has no answer yet. */ asks?: boolean } | null
  /** Set when a session's session runs in a terminal now (mode is then interactive). */
  terminal?: { pid: number }
  /**
   * When its log last got an item. While the server has not read the whole
   * transcript, the newest change time of its transcript files when that is newer.
   * Null when the agent keeps no transcript index (Codex) or none is built yet.
   */
  last_item_at: string | null
  /** The worktrees it wrote files in (main checkouts not counted), newest write first. */
  writes: { worktree_id: string; count: number; last_at: string }[]
  /** How many subagents it started; 0 when the agent keeps no transcript index (Codex). */
  subagents?: number
}

/** One subagent a harness session started (server transcript-index.ts). */
export interface SubagentRecord {
  id: string
  description: string | null
  type: string | null
  background: boolean
  started_at: string
  ended_at: string | null
  state: "running" | "done" | "failed" | "unknown"
  result_chars: number | null
}

/** Token counts of a dispatched session, summed over its turns. */
export interface Tokens { input: number; output: number; cache_read: number }

/** preview: text that shows what the choice means, such as a layout or code. */
export interface Choice { label: string; description: string; preview?: string }
/** One question an agent asks you. No choices: you answer in text. You can always answer in text instead. */
export interface Question { question: string; header: string; multi: boolean; choices: Choice[] }

/** One stored item of a dispatched session (server dispatch-types.ts). */
export type ChatItem =
  // model: the model the turn ran with (null: the harness default).
  // note: the notes about other sessions that went to the agent before the text.
  // from: "terminal" on a message sent in the terminal (read from the harness transcript).
  // during: the agent got the message in the middle of the turn , so it starts no turn.
  | { type: "user"; text: string; at: string; model?: string | null; note?: string; from?: "terminal"; during?: true; qid?: string }
  | { type: "agent"; text: string; at: string }
  // paths and action: the files a Read or edit tool touched (other tools have neither).
  | { type: "tool"; name: string; summary: string; at: string; paths?: string[]; action?: "read" | "edit" }
  // The turn ends after it; the next user message is the answer (lib/questions.ts).
  | { type: "question"; at: string; questions: Question[] }
  | { type: "turn_end"; at: string; ok: boolean; exit_code: number | null; tokens: Tokens | null; error?: string; error_kind?: "auth"; model?: string }
  | { type: "stopped"; at: string }

/** GET /api/dispatch/log: the session of one dispatch. */
export interface DispatchLog {
  meta: { dispatch_id: string; agent: string; model: string | null; goal?: string; chat_id?: string; cwd: string; session_id: string | null; created_at: string; isolated?: boolean; adopted_at?: string; turn_model?: { at: string; model: string } }
  items: ChatItem[]
  running: boolean
  /** The turn's runner died: a last turn without an end failed. */
  stale: boolean
}

/** GET /api/session/files?id=: what a session can open. Every path is relative to the center root. */
export interface SessionFiles {
  /** The files the session changed: its worktrees in stage order, then the project's files (worktree null). */
  groups: FileGroup[]
  /** Attached goals' goal files, the project's notes (newest first), PROJECT.md. */
  docs: string[]
}

/** Lines against the last commit; null for a binary file or one git does not count. */
export interface ChangedFile { path: string; added: number | null; removed: number | null; deleted?: boolean }
export interface FileGroup { worktree: string | null; repo: string | null; branch: string | null; files: ChangedFile[] }

/** GET /api/file: one text file, with the mtime a save sends back. */
/** encoding: how the server read the bytes (server chat-files.ts decodeText); only "utf-8" can be saved. */
export interface FileText { path: string; text: string; encoding?: string; mtime: number }

/** One line of the session list in the snapshot (server scan.ts chats()). */
export interface Session {
  id: string
  /** Null for a session that a terminal ran outside every project. */
  project: string | null
  title: string
  created_at: string
  /** The newest activity, else created_at. */
  last_at: string
  /** The most urgent state of its harness sessions. lost: a turn stopped without an end. */
  state: SessionState
  /** "project/goal" ids now attached. */
  goals: string[]
  agents: string[]
  /** title is the one to show; auto_title is the summarizer's, null until it gives one. */
  auto_title: string | null
  /** "user": the session was renamed, and automatic titles stop. */
  title_source: "auto" | "user"
  /** Finished turns, and their count at the last automatic title run. */
  turns: number
  auto_title_turns: number | null
  /** You archived it. A later turn takes it out of the archive. */
  archived: boolean
  /** When the snooze ends; null when not snoozed. A later turn ends the snooze early. */
  snoozed_until: string | null
  /** "app": this center ran a turn of the session. "terminal": it did not. */
  origin: "app" | "terminal"
  /** The command that continues the session in a terminal; null before it has a harness session id. */
  resume: string | null
  /** The harness session that runs in a terminal now: the page does not send until it ends or you take it over. */
  terminal: { session_id: string; agent: string; pid: number; resume: string | null } | null
  /** The worktrees its harness sessions wrote to, newest write first. */
  worktrees: string[]
  /** The newest last_item_at of its harness sessions. */
  last_item_at: string | null
  /** By dispatch id, for each harness session that works now: its last_item_at, or its turn's start when newer. None for one without last_item_at. */
  working_item_at: Record<string, string>
}

/** An attach or detach, as stored in the session (server chat.ts). */
export interface ChatEvent { type: "attach" | "detach"; goal: string; by: string; at: string }

/** GET /api/session?id=: one session, its attached goals, and the log of each session, oldest first. */
export interface SessionLogs {
  chat: {
    chat_id: string; project: string | null; title: string; created_at: string; events: ChatEvent[]
    /** Missing in sessions from before automatic titles: missing means null and "auto". */
    auto_title?: string | null; title_source?: "auto" | "user"
  }
  goals: { goal: string; by: string; at: string }[]
  /** Each session's log, with the messages queued for its running turn. */
  sessions: (DispatchLog & { queue?: { qid: string; message: string; model: string | null; at: string; now?: true; sent?: true }[]; during?: boolean })[]
}

export interface Clone {
  repo: string
  in_manifest: boolean
  cloned: boolean
  worktrees: number
  open_goals: number
  size_kb: number | null
  last_activity: string | null
  flags: Reason[]
}

export interface Project {
  slug: string
  name: string
  status: string
  goal: string
  has_outcome: boolean
  code_exists: boolean
  icon: string | null
  color: string | null
  clones: Clone[]
  flags: Reason[]
  size_kb: number | null
  goals: Record<Bucket, number>
  /** At most two sentences from the summarizer; null before the first run. */
  summary: { text: string; at: string } | null
}

export interface Snapshot {
  loading?: boolean
  center: { name: string; root?: string; icon?: string | null; color?: string | null }
  scanned_at: string
  assembled_at: string
  scan_seconds: number
  scanning?: boolean
  git_passes?: number
  network: { at: string | null; running: boolean; gh_ok: boolean | null; errors: string[] }
  errors: string[]
  stale_days: number
  projects: Project[]
  repos: Repo[]
  worktrees: Worktree[]
  goals: Goal[]
  harness_sessions: HarnessSession[]
  sessions: Session[]
  counts: Record<string, number>
}

export interface CheckResult {
  blockers: string[]
  ignored: string[]
  worktrees?: string[]
  clones?: string[]
  open_goals?: string[]
  outcome_missing?: boolean
}
