// Shared types for dispatched chat turns: the stored chat items and the
// updates that a harness stream parser returns for one output line.
export interface Tokens { input: number; output: number; cache_read: number }

/** A message that starts a turn, not one that the agent got during a turn. */
export const startsTurn = (i: ChatItem): i is Extract<ChatItem, { type: "user" }> => i.type === "user" && !i.during;

export type ToolAction = "read" | "edit";

export type ErrorKind = "auth";

/** preview: text that shows what the choice means, such as a layout or code. */
export interface Choice { label: string; description: string; preview?: string }
/** One question an agent asks the user. No choices: the user answers in text. The user can always answer in text instead. */
export interface Question { question: string; header: string; multi: boolean; choices: Choice[] }

export type ChatItem =
  // model: the model the turn ran with (null: the harness default).
  // note: the notes about other sessions that went to the agent before the text.
  // chat_events: how many of the chat's events this turn's prompt or note covered.
  // from: "terminal" on a message read from the harness transcript (chat-transcript.ts), never stored.
  // during: the agent got the message in the middle of the turn, so it starts no turn.
  | { type: "user"; text: string; at: string; model?: string | null; note?: string; chat_events?: number; from?: "terminal"; during?: true; qid?: string }
  | { type: "agent"; text: string; at: string }
  // paths and action: the files a Read or edit tool touched (other tools have neither).
  | { type: "tool"; name: string; summary: string; at: string; paths?: string[]; action?: ToolAction }
  // The turn ends after it; the next user message is the answer. A turn can hold more than one.
  | { type: "question"; at: string; questions: Question[] }
  // error_kind: "auth" when the harness has no valid login, so the page can offer to sign in.
  | { type: "turn_end"; at: string; ok: boolean; exit_code: number | null; tokens: Tokens | null; error?: string; error_kind?: ErrorKind; model?: string }
  | { type: "stopped"; at: string };

// An item a parser finds in the stream. The caller adds the time.
export type ParsedItem =
  | { type: "agent"; text: string }
  | { type: "tool"; name: string; summary: string; paths?: string[]; action?: ToolAction }
  | { type: "question"; questions: Question[] };

/**
 * model: the model the harness reports it runs (Claude says so at the start; Codex does not).
 * reply: a line to write to the harness's stdin. done: the turn is over, so its stdin can close.
 * received: the id of a message sent during the turn (Harness.during) that the agent has now.
 * takenBack: the harness's answer to Harness.takeBack; ok is false when the agent already read the message.
 */
export interface StreamUpdate { items: ParsedItem[]; sessionId?: string; tokens?: Tokens; error?: string; errorKind?: ErrorKind; model?: string; reply?: string; done?: boolean; received?: string; takenBack?: { id: string; ok: boolean } }
