// Shared types for dispatched chat turns: the stored chat items and the
// updates that a harness stream parser returns for one output line.
export interface Tokens { input: number; output: number; cache_read: number }

export type ToolAction = "read" | "edit";

export type ErrorKind = "auth";

export type ChatItem =
  // model: the model the turn ran with (null: the harness default).
  // note: the notes about other sessions that went to the agent before the text.
  // chat_events: how many of the chat's events this turn's prompt or note covered.
  // from: "terminal" on a message read from the harness transcript (chat-transcript.ts), never stored.
  | { type: "user"; text: string; at: string; model?: string | null; note?: string; chat_events?: number; from?: "terminal" }
  | { type: "agent"; text: string; at: string }
  // paths and action: the files a Read or edit tool touched (other tools have neither).
  | { type: "tool"; name: string; summary: string; at: string; paths?: string[]; action?: ToolAction }
  // error_kind: "auth" when the harness has no valid login, so the page can offer to sign in.
  | { type: "turn_end"; at: string; ok: boolean; exit_code: number | null; tokens: Tokens | null; error?: string; error_kind?: ErrorKind; model?: string }
  | { type: "stopped"; at: string };

// An item a parser finds in the stream. The caller adds the time.
export type ParsedItem =
  | { type: "agent"; text: string }
  | { type: "tool"; name: string; summary: string; paths?: string[]; action?: ToolAction };

/** model: the model the harness reports it runs (Claude says so at the start; Codex does not). */
export interface StreamUpdate { items: ParsedItem[]; sessionId?: string; tokens?: Tokens; error?: string; errorKind?: ErrorKind; model?: string }
