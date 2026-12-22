// Automatic chat titles: a short title for each chat from the summarizer
// command (summarizer.ts; the same settings, default, and limits).
//
// A title run is due after the chat's first finished turn and again each
// time the count of finished turns passes a multiple of five, while no turn
// runs and while the title is not the user's (title_source "user" after a
// rename). The run sends title-prompt.md and the chat's messages on stdin and
// saves the line it prints as auto_title in the chat's meta.json. A failed
// run leaves the titles as they are; it still records the turn count, so the
// same turns are not tried again on every scan.
import type { Obj } from "./util.ts";
import { iso, now } from "./util.ts";
import { type ChatMeta, readChat, updateChat } from "./chat.ts";
import { chatDispatches, readItems } from "./dispatch.ts";
import { promptFile, resolveCommand, runPrompt } from "./summarizer.ts";

const PROMPT = promptFile("title-prompt.md");
const MAX_TITLE = 80;
const MAX_MESSAGE = 1500;     // characters of one message that go to the command
const MAX_CONTEXT = 8000;     // characters of messages in all
const EVERY = 5;

/** True when a chat with `turns` finished turns needs a title run; `last` is the count at the last run. */
export function titleDue(turns: number, last: number | undefined): boolean {
  if (turns < 1) return false;
  if (last === undefined) return true;
  return Math.floor(turns / EVERY) > Math.floor(last / EVERY);
}

/** The title in what the command printed: its first line that is not empty, cleaned. Null when none. */
export function parseTitle(out: string): string | null {
  for (const raw of out.split(/\r?\n/)) {
    const t = raw.replace(/[*_`#]/g, "").trim()
      .replace(/^(?:[-•]\s*)?title\s*:\s*/i, "")
      .replace(/^["'“‘]+|["'”’]+$/g, "")
      .replace(/\.$/, "")
      .trim();
    if (t) return t.length > MAX_TITLE ? t.slice(0, MAX_TITLE).trimEnd() : t;
  }
  return null;
}

/**
 * The chat's messages as text, oldest first: each "User: " or "Agent: ",
 * separated by a blank line. Keeps the first message and as many of the
 * newest as fit.
 */
export function titleContext(messages: { who: "user" | "agent"; text: string }[]): string {
  const parts = messages
    .filter((m) => m.text.trim())
    .map((m) => `${m.who === "user" ? "User" : "Agent"}: ${m.text.trim().slice(0, MAX_MESSAGE)}`);
  if (!parts.length) return "";
  const [first, ...rest] = parts;
  const tail: string[] = [];
  let size = first.length;
  for (let i = rest.length - 1; i >= 0 && size + rest[i].length + 2 <= MAX_CONTEXT; i--) {
    tail.unshift(rest[i]);
    size += rest[i].length + 2;
  }
  return [first, ...tail].join("\n\n");
}

/** The user and agent messages of every session of the chat, oldest first. */
function chatMessages(root: string, id: string): { who: "user" | "agent"; text: string }[] {
  const all: { who: "user" | "agent"; text: string; at: string }[] = [];
  for (const v of chatDispatches(root, id)) {
    for (const i of readItems(root, v.id)) {
      if (i.type === "user" || i.type === "agent") all.push({ who: i.type, text: i.text, at: i.at });
    }
  }
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

export class ChatTitler {
  root: string;
  last: (Obj & { at: string }) | null = null;   // the latest run
  private queue = new Map<string, number>();     // chat id: its finished turns
  private running = false;
  private onDone: () => void;

  constructor(root: string, onDone: () => void) {
    this.root = root;
    this.onDone = onDone;
  }

  /** Queue each chat from the snapshot's chat list whose title run is due. */
  consider(chats: Obj[]): void {
    if (!resolveCommand(this.root).command) return;
    for (const c of chats) {
      if (c.state === "working" || c.title_source === "user" || typeof c.turns !== "number") continue;
      if (titleDue(c.turns, c.auto_title_turns ?? undefined)) this.queue.set(String(c.id), c.turns);
    }
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.size) {
        const [id, turns] = this.queue.entries().next().value as [string, number];
        this.queue.delete(id);
        if (await this.title(id, turns)) this.onDone();
      }
    } finally {
      this.running = false;
    }
  }

  /** Run the command for one chat. Returns true when the meta changed. Never throws. */
  private async title(id: string, turns: number): Promise<boolean> {
    const { command } = resolveCommand(this.root);
    let chat: ChatMeta | null;
    try {
      chat = readChat(this.root, id);
    } catch {
      return false;
    }
    if (!command || !chat || chat.title_source === "user" || !titleDue(turns, chat.auto_title_turns)) return false;
    const context = titleContext(chatMessages(this.root, id));
    let title: string | null = null;
    let error: string | null = "the session has no messages";
    let ms = 0;
    if (context) {
      const r = await runPrompt(command, PROMPT, context);
      ms = r.ms;
      title = r.error === null ? parseTitle(r.output) : null;
      error = r.error ?? (title ? null : "The output has no title.");
    }
    this.last = { at: iso(now())!, chat: id, ok: error === null, ms, error };
    try {
      updateChat(this.root, id, (m) => {
        // Check again: a rename may have come in while the command ran.
        if (m.title_source === "user") return;
        m.auto_title_turns = turns;
        if (title) m.auto_title = title;
      });
      return true;
    } catch (e) {
      // The chat may be gone (deleted meanwhile).
      console.error(`dashboard: cannot save the title of session ${id}: ${(e as Error).message}`);
      return false;
    }
  }
}
