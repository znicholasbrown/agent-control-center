// Chat search (GET /api/session/find): which of some words each chat's messages
// contain, and a short excerpt around the first word found. The page's filter
// does the rest (dashboard/web-src/src/lib/chat-search.ts): a chat matches a
// free-text word when its title or its messages contain it.
//
// Words match case-insensitively as substrings, as the page filter does.
// Only user and agent messages count, not tool calls.
import fs from "node:fs";
import path from "node:path";
import { dispatchDir, dispatchIds, readItems, readMeta } from "./dispatch.ts";

export interface FindHit { id: string; words: string[]; excerpt: string }

interface Message { text: string; lower: string; at: string }
interface Cached { key: string; chat: string | null; messages: Message[] }

const BEFORE = 40;
const AFTER = 110;
export const MAX_WORDS = 8;

const cache = new Map<string, Cached>();   // dispatch id → its messages, while turns.jsonl is the same

function messagesOf(root: string, id: string): Cached | null {
  let key: string;
  try {
    const st = fs.statSync(path.join(dispatchDir(root, id), "turns.jsonl"));
    key = `${st.size}:${st.mtimeMs}`;
  } catch {
    key = "none";
  }
  const old = cache.get(id);
  if (old && old.key === key) return old;
  const meta = readMeta(root, id);
  if (!meta) return null;
  const messages = readItems(root, id)
    .filter((i): i is Extract<typeof i, { type: "user" | "agent" }> => i.type === "user" || i.type === "agent")
    .map((i) => ({ text: i.text, lower: i.text.toLowerCase(), at: i.at }));
  const c = { key, chat: meta.chat_id ?? null, messages };
  cache.set(id, c);
  return c;
}

/** About BEFORE + AFTER characters of text around `at`, on one line, without Markdown bold and code marks, with "..." where it was cut. */
export function excerpt(text: string, at: number, length: number): string {
  const start = Math.max(0, at - BEFORE);
  const end = Math.min(text.length, at + length + AFTER);
  let s = text.slice(start, end);
  // Do not start or end in the middle of a word.
  if (start > 0) s = s.replace(/^\S*\s+/, "");
  if (end < text.length) s = s.replace(/\s+\S*$/, "");
  s = s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  return `${start > 0 ? "..." : ""}${s}${end < text.length ? "..." : ""}`;
}

/** Normalize the words of a query: lower case, no empty or repeated words, at most MAX_WORDS. */
export function findWords(raw: string[]): string[] {
  return [...new Set(raw.map((w) => w.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_WORDS);
}

/**
 * For each chat whose messages contain at least one of `words`: the words
 * they contain, and an excerpt of the newest message that contains the first
 * of `words` found (the order of `words` is the order of preference).
 */
export function findInChats(root: string, words: string[]): FindHit[] {
  const ws = findWords(words);
  if (!ws.length) return [];
  const byChat = new Map<string, Message[]>();
  const ids = dispatchIds(root);
  for (const id of cache.keys()) if (!ids.includes(id)) cache.delete(id);
  for (const id of ids) {
    const c = messagesOf(root, id);
    if (!c?.chat) continue;
    byChat.set(c.chat, [...(byChat.get(c.chat) ?? []), ...c.messages]);
  }
  const hits: FindHit[] = [];
  for (const [id, messages] of byChat) {
    const found = ws.filter((w) => messages.some((m) => m.lower.includes(w)));
    if (!found.length) continue;
    const w = found[0];
    const m = messages.filter((x) => x.lower.includes(w)).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))[0];
    hits.push({ id, words: found, excerpt: excerpt(m.text, m.lower.indexOf(w), w.length) });
  }
  return hits;
}
