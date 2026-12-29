// Desktop notifications, the server's part: which sessions just finished a turn
// or need the user. A page with notifications on holds a stream at /api/notices
// (http.ts) and shows each notice (web-src/src/lib/notifications.ts). The server
// compares states, not the page, because a hidden tab does not load the state.
import { displayTitle, loadChat } from "./chat.ts";
import { readItems } from "./dispatch.ts";
import type { Obj } from "./util.ts";

/** finished: the turn ended. question, failed: it ended that way. blocked: the agent waits in the middle of a turn, such as for a permission. */
export type NoticeKind = "finished" | "question" | "failed" | "blocked";
export interface Notice {
  /** The session (chat) id, for the link. */
  session: string;
  agent: string;
  kind: NoticeKind;
  title: string;
  /** The session runs in a terminal, not on the status page. */
  terminal: boolean;
  /** The reply, the question, the error, or what the agent asks for. Empty when not known. */
  text: string;
}

const TEXT_MAX = 300;

/** A dispatch keeps its id; its row's id changes when Codex names the thread. */
const keyOf = (r: Obj): string => r.dispatch?.id ?? r.id;

/** Compares the session rows of one scan (scan.ts sessions()) with those of the scan before. */
export class NoticeWatch {
  private seen: Map<string, string> | null = null;

  /** Forget the last scan: the next one gives no notices. */
  reset(): void {
    this.seen = null;
  }

  /** The rows that ended a turn, or that started to need the user, since the last call. A row's first scan gives nothing. */
  changed(rows: Obj[]): Obj[] {
    const old = this.seen;
    this.seen = new Map(rows.map((r) => [keyOf(r), r.state]));
    if (!old) return [];
    return rows.filter((r) => {
      const was = old.get(keyOf(r));
      if (was === undefined || was === r.state) return false;
      return r.state === "needs-you" || (r.state === "waiting" && was === "working");
    });
  }
}

/** The notice for a changed row; null for a turn that the user stopped. */
export function noticeOf(root: string, row: Obj): Notice | null {
  const session = String(row.chat_id);
  const chat = loadChat(root, session)?.chat;
  const notice = (kind: NoticeKind, text: unknown): Notice => ({
    session, agent: row.agent, kind, title: (chat && displayTitle(chat)) || row.title || "Session",
    terminal: row.mode !== "dispatched",
    text: typeof text === "string" ? text.trim().slice(0, TEXT_MAX) : "",
  });
  // A session in a terminal: its record has the state and the texts.
  if (row.mode !== "dispatched") {
    return row.state === "needs-you" ? notice("blocked", row.notification) : notice("finished", row.last_message);
  }
  const items = readItems(root, row.dispatch.id);
  const last = items.at(-1);
  if (last?.type === "stopped") return null;
  if (row.dispatch.failed) return notice("failed", last?.type === "turn_end" ? last.error : "");
  const said = items.findLast((i) => i.type === "question" || i.type === "agent" || i.type === "user");
  if (row.dispatch.asks) {
    const q = items.findLast((i) => i.type === "question");
    return notice("question", q?.type === "question" ? q.questions[0]?.question : "");
  }
  return notice("finished", said?.type === "agent" ? said.text : "");
}
