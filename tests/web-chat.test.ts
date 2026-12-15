// Unit tests for the dispatch chat's turn grouping (dashboard/web-src/src/lib/chat.ts).
// Run: tests/web-chat.test.sh (node --test tests/web-chat.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { STALE_ERROR, chatTurns, findSession, newestDispatch } from "../dashboard/web-src/src/lib/chat.ts";
import type { ChatItem } from "../dashboard/web-src/src/lib/types.ts";

const at = "2026-12-14T10:00:00Z";
const tokens = { input: 10, output: 5, cache_read: 2 };
const user = (text: string): ChatItem => ({ type: "user", text, at });
const agent = (text: string): ChatItem => ({ type: "agent", text, at });
const tool = (name: string, summary: string): ChatItem => ({ type: "tool", name, summary, at });
const end = (ok: boolean, error?: string): ChatItem => ({ type: "turn_end", at, ok, exit_code: ok ? 0 : 1, tokens: ok ? tokens : null, ...(error ? { error } : {}) });

test("two turns come out in order", () => {
  const turns = chatTurns([user("first"), agent("one"), end(true), user("second"), agent("two"), end(true)], false);
  assert.deepEqual(turns.map((t) => [t.user, t.agent]), [["first", ["one"]], ["second", ["two"]]]);
  assert.deepEqual(turns[0].end, { ok: true, error: null, tokens });
});

test("tool lines go with the turn they ran in", () => {
  const turns = chatTurns([
    user("a"), tool("Bash", "ls"), agent("x"), tool("Read", "f.ts"), end(true),
    user("b"), tool("Edit", "g.ts"), end(false, "boom"),
  ], false);
  assert.deepEqual(turns[0].tools, [{ name: "Bash", summary: "ls" }, { name: "Read", summary: "f.ts" }]);
  assert.deepEqual(turns[1].tools, [{ name: "Edit", summary: "g.ts" }]);
  assert.deepEqual(turns[1].end, { ok: false, error: "boom", tokens: null });
});

test("a stopped item ends the turn as stopped", () => {
  const turns = chatTurns([user("a"), agent("x"), { type: "stopped", at }, user("b")], false);
  assert.equal(turns[0].end, "stopped");
  assert.equal(turns[1].end, null);
});

test("stale adds the stale error to an open last turn", () => {
  const turns = chatTurns([user("a"), end(true), user("b"), agent("half")], true);
  assert.deepEqual(turns[1].end, { ok: false, error: STALE_ERROR, tokens: null });
  assert.equal(STALE_ERROR, "The turn stopped without finishing");
});

test("stale changes nothing when the last turn has an end", () => {
  const items = [user("a"), agent("x"), end(true)];
  assert.deepEqual(chatTurns(items, true), chatTurns(items, false));
  assert.deepEqual(chatTurns([user("a"), { type: "stopped", at }], true)[0].end, "stopped");
});

test("newestDispatch picks the task's latest dispatched session", () => {
  const d = { id: "x", running: false, failed: false, tokens };
  const rows = [
    { id: "old", task: "p/t", started_at: "2026-12-01T00:00:00Z", dispatch: d },
    { id: "plain", task: "p/t", started_at: "2026-12-10T00:00:00Z", dispatch: null },
    { id: "new", task: "p/t", started_at: "2026-12-05T00:00:00Z", dispatch: d },
    { id: "other", task: "p/u", started_at: "2026-12-09T00:00:00Z", dispatch: d },
  ];
  assert.equal(newestDispatch(rows, "p/t")?.id, "new");
  assert.equal(newestDispatch(rows, "p/none"), undefined);
});

test("findSession resolves a Codex row by its thread id and by its dispatch id", () => {
  const d = { id: "dispatch-1", running: false, failed: false, tokens };
  const rows = [{ id: "other", dispatch: null }, { id: "thread-9", dispatch: d }];
  assert.equal(findSession(rows, "thread-9")?.id, "thread-9");
  assert.equal(findSession(rows, "dispatch-1")?.id, "thread-9");
  assert.equal(findSession(rows, "other")?.id, "other");
  assert.equal(findSession(rows, "missing"), undefined);
});

test("findSession prefers a row whose own id matches", () => {
  const rows = [{ id: "x", dispatch: { id: "y" } }, { id: "y", dispatch: null }];
  assert.equal(findSession(rows, "y")?.id, "y");
});
