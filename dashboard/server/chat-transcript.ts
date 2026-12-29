// The turns of a chat's session that ran in a terminal, read from the
// harness transcript (the session record's `transcript_path`): a Claude Code
// JSONL file or a Codex session file. The chat log (/api/session) shows them with
// the chat's own turns, in time order. A chat's own turns are in the same
// transcript, because the chat resumes the same session; the reader drops
// every transcript entry that falls inside one of the chat's own turns.
import fs from "node:fs";
import { startsTurn, type ChatItem } from "./dispatch-types.ts";
import { CLAUDE_ACTIONS, claudeSummary, oneLine } from "./harness.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** An ISO time at whole seconds, as the chat's own items keep it; null when the value is no time. */
function second(v: unknown): string | null {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
}

// Text the harness puts in the user's place: command wrappers, reminders, the
// first prompt's instructions. They are not what the user typed.
const INJECTED = /^\s*(<|# AGENTS\.md instructions|Caveat: )/;

function userText(parts: string[]): string | null {
  const text = parts.filter((t) => t.trim() && !INJECTED.test(t)).join("\n\n").trim();
  return text || null;
}

function claudeEntry(ev: Obj): Omit<ChatItem, "at">[] {
  if (ev.isSidechain === true || ev.isMeta === true || !isObj(ev.message)) return [];
  const content = ev.message.content;
  if (ev.type === "user") {
    const parts = typeof content === "string" ? [content]
      : Array.isArray(content) ? content.filter((b) => isObj(b) && b.type === "text").map((b) => str((b as Obj).text) ?? "") : [];
    const text = userText(parts);
    return text ? [{ type: "user", text, from: "terminal" }] : [];
  }
  if (ev.type !== "assistant" || !Array.isArray(content)) return [];
  const out: Omit<ChatItem, "at">[] = [];
  for (const b of content) {
    if (!isObj(b)) continue;
    if (b.type === "text" && str(b.text)?.trim()) out.push({ type: "agent", text: b.text as string });
    else if (b.type === "tool_use") {
      const name = str(b.name) ?? "";
      const item: Omit<Extract<ChatItem, { type: "tool" }>, "at"> = { type: "tool", name, summary: claudeSummary(b.input) };
      const file = isObj(b.input) ? str(b.input.file_path) ?? str(b.input.notebook_path) : undefined;
      if (CLAUDE_ACTIONS[name] && file) {
        item.paths = [file];
        item.action = CLAUDE_ACTIONS[name];
      }
      out.push(item);
    }
  }
  return out;
}

function codexEntry(ev: Obj): Omit<ChatItem, "at">[] {
  const p = ev.payload;
  if (ev.type !== "response_item" || !isObj(p)) return [];
  if (p.type === "message" && Array.isArray(p.content)) {
    const texts = p.content.filter(isObj).map((c) => str(c.text) ?? "");
    if (p.role === "user") {
      const text = userText(texts);
      return text ? [{ type: "user", text, from: "terminal" }] : [];
    }
    if (p.role === "assistant") {
      const text = texts.join("\n\n");
      return text.trim() ? [{ type: "agent", text }] : [];
    }
    return [];
  }
  if (p.type === "function_call" || p.type === "custom_tool_call") {
    let input: unknown = p.type === "function_call" ? str(p.arguments) : str(p.input);
    try {
      if (typeof input === "string" && input.trim().startsWith("{")) input = JSON.parse(input);
    } catch {
      // not JSON: show the text
    }
    const summary = typeof input === "string" ? oneLine(input) : claudeSummary(input);
    return [{ type: "tool", name: str(p.name) ?? "tool", summary }];
  }
  return [];
}

/** The messages and tool calls of a transcript, oldest first. Lines that do not parse are skipped. */
export function parseTranscript(agent: string, text: string): ChatItem[] {
  const out: ChatItem[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(ev)) continue;
    const at = second(ev.timestamp);
    if (at === null) continue;
    const items = agent === "codex" ? codexEntry(ev) : claudeEntry(ev);
    for (const i of items) out.push({ ...i, at } as ChatItem);
  }
  return out;
}

const cache = new Map<string, { size: number; mtime: number; items: ChatItem[] }>();

/** The transcript's items; [] when the file is missing or is not a .jsonl file. Cached by size and time. */
export function readTranscript(agent: string, file: string | null | undefined): ChatItem[] {
  if (!file || !file.endsWith(".jsonl")) return [];
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return [];
  }
  if (!st.isFile()) return [];
  const hit = cache.get(file);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.items;
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const items = parseTranscript(agent, text);
  cache.set(file, { size: st.size, mtime: st.mtimeMs, items });
  return items;
}

// A chat turn's end item is written after the harness exits, at whole seconds;
// the harness's last entry may carry the same second or one before it.
const END_SLACK_MS = 2000;

/** Splits items into turns: each user item starts one; items before the first user item form one too. */
function turns(items: ChatItem[]): ChatItem[][] {
  const out: ChatItem[][] = [];
  for (const i of items) {
    if (startsTurn(i) || out.length === 0) out.push([i]);
    else out[out.length - 1].push(i);
  }
  return out;
}

/**
 * The chat's own items with the terminal's turns put in: each transcript
 * entry outside the time of the chat's own turns, grouped in turns that end
 * with a successful turn_end, in time order. A chat turn runs from its user
 * item to its turn_end or stopped item; a turn with no end yet runs until now.
 */
export function withTerminalTurns(own: ChatItem[], transcript: ChatItem[]): ChatItem[] {
  if (!transcript.length) return own;
  const windows: [number, number][] = [];
  for (const t of turns(own)) {
    const start = Date.parse(t[0].at);
    const end = t.find((i) => i.type === "turn_end" || i.type === "stopped");
    windows.push([start, end ? Date.parse(end.at) + END_SLACK_MS : Infinity]);
  }
  const inside = (at: string) => {
    const t = Date.parse(at);
    return windows.some(([a, b]) => t >= a && t <= b);
  };
  const extra = turns(transcript.filter((i) => !inside(i.at)))
    // A terminal turn needs a user message to show as one; the agent's text alone is the end of a chat turn.
    .filter((t) => t[0].type === "user")
    .map((t) => [...t, { type: "turn_end", at: t[t.length - 1].at, ok: true, exit_code: 0, tokens: null } as ChatItem]);
  if (!extra.length) return own;
  // A stable sort of whole turns by their first item: a chat turn and a terminal turn at the same second keep this order.
  return [...turns(own), ...extra]
    .map((t, n) => ({ t, n }))
    .sort((a, b) => (a.t[0].at < b.t[0].at ? -1 : a.t[0].at > b.t[0].at ? 1 : a.n - b.n))
    .flatMap((x) => x.t);
}
