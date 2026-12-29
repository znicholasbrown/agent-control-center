// Unit tests for the dispatch chat's turn grouping (dashboard/web-src/src/lib/chat.ts).
// Run: tests/web-chat.test.sh (node --test tests/web-chat.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { STALE_ERROR, agentLabel, sessionLogTitle, pendingGoalStep, chatEntries, chatTurns, findSession, gotDuring, lastSent, logLoader, logTurns, modelSuggestions, newestDispatch, recordItems, sessionTokens, showTurns, targetSession, turnParts, goalChat, signInKeys, waitingMessages } from "../dashboard/web-src/src/lib/chat.ts";
import { SESSION_GLYPH, isUnread, sessionGlyph } from "../dashboard/web-src/src/lib/session-state.ts";
import { asksOnRow, sessionsByGoal, goalGlyph, newest } from "../dashboard/web-src/src/lib/goal-list.ts";
import { matchItem, parse } from "../dashboard/web-src/src/lib/query.ts";
import { SEARCH_PAGE, SESSION, excerptOf, freeWords, markWords, sessionFacts, wantedWords } from "../dashboard/web-src/src/lib/session-search.ts";
import { centerPath, fileKind, locate, openTab, splitMatch } from "../dashboard/web-src/src/lib/files.ts";
import { renderDoc } from "../dashboard/web-src/src/lib/markdown-view.ts";
import { moveTab, startingTabs, stepTab, tabHotkey, withTab, withoutTab } from "../dashboard/web-src/src/lib/tabs.ts";
import { renderMarkdown } from "../dashboard/web-src/src/lib/markdown.ts";
import { parseDiff } from "../dashboard/web-src/src/lib/diff.ts";
import { answersByTurn, answerText, askedBy, nextUnanswered, openQuestions, readAnswers, takenBack, togglePick, withoutQuotes } from "../dashboard/web-src/src/lib/questions.ts";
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

test("gotDuring finds a message that the agent got during a turn, not an older one with the same text", () => {
  const items: ChatItem[] = [user("yes"), { type: "user", text: "yes\n\n[Image #1]: /a.png", at, during: true }];
  assert.equal(gotDuring(items, "yes", Date.parse(at) + 400), true, "the log has no milliseconds");
  assert.equal(gotDuring(items, "yes", Date.parse(at) + 1000), false);
  assert.equal(gotDuring([user("yes")], "yes", 0), false, "it started the turn");
});

test("a message during a turn stays in that turn, at the place where the agent got it", () => {
  const during = (text: string): ChatItem => ({ type: "user", text, at, during: true });
  const [t, ...more] = chatTurns([user("a"), agent("note"), tool("Bash", "ls"), during("also b"), tool("Bash", "pwd"), agent("both"), end(true)], false);
  assert.equal(more.length, 0);
  assert.equal(t.user, "a");
  const parts = turnParts(t.work);
  assert.deepEqual(parts.map((p) => [p.work.length, p.reply, p.next?.text ?? null]), [[2, null, "also b"], [1, "both", null]]);
  // The agent had replied already: that reply stays open.
  const [late] = chatTurns([user("a"), agent("done"), during("also b"), agent("b too"), end(true)], false);
  assert.deepEqual(turnParts(late.work).map((p) => p.reply), ["done", "b too"]);
  assert.deepEqual(turnParts([]), [{ work: [], reply: null, next: null }]);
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

test("a log that is not running fails an open last turn with the stale error", () => {
  const items = [user("a"), end(true), user("b")];
  const failed = { ok: false, error: STALE_ERROR, tokens: null };
  assert.deepEqual(logTurns({ items, running: false, stale: false })[1].end, failed);
  assert.deepEqual(logTurns({ items, running: false, stale: true })[1].end, failed);
  assert.equal(logTurns({ items, running: true, stale: false })[1].end, null);
  assert.deepEqual(logTurns({ items: [user("a"), end(true)], running: false, stale: false })[0].end, { ok: true, error: null, tokens });
  assert.deepEqual(logTurns(null), []);
});

test("newestDispatch picks the goal's latest dispatched session", () => {
  const d = { id: "x", running: false, failed: false, tokens };
  const rows = [
    { id: "old", goal: "p/t", started_at: "2026-12-01T00:00:00Z", dispatch: d },
    { id: "plain", goal: "p/t", started_at: "2026-12-10T00:00:00Z", dispatch: null },
    { id: "new", goal: "p/t", started_at: "2026-12-05T00:00:00Z", dispatch: d },
    { id: "other", goal: "p/u", started_at: "2026-12-09T00:00:00Z", dispatch: d },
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

// A fetch whose answers the test releases by hand, to order the responses.
function pendingFetch() {
  const calls: { id: string; answer: (v: string) => void }[] = [];
  const fetch = (id: string) => new Promise<string>((resolve) => calls.push({ id, answer: resolve }));
  return { calls, fetch };
}

test("logLoader clears the old log at once when the dispatch changes", async () => {
  const { calls, fetch } = pendingFetch();
  let log: string | null = null;
  const loader = logLoader(fetch, (l) => { log = l; });
  const a = loader.load("A");
  calls[0].answer("log A");
  await a;
  assert.equal(log, "log A");
  const b = loader.load("B");
  assert.equal(log, null);
  calls[1].answer("log B");
  await b;
  assert.equal(log, "log B");
});

test("logLoader drops a response for a dispatch that is no longer shown", async () => {
  const { calls, fetch } = pendingFetch();
  let log: string | null = "old";
  const loader = logLoader(fetch, (l) => { log = l; });
  const a = loader.load("A");
  await loader.load(null);
  assert.equal(log, null);
  calls[0].answer("log A");
  await a;
  assert.equal(log, null);
  assert.equal(calls.length, 1);
});

test("logLoader keeps the log of the same dispatch while it refetches", async () => {
  const { calls, fetch } = pendingFetch();
  let log: string | null = null;
  const loader = logLoader(fetch, (l) => { log = l; });
  const first = loader.load("A");
  calls[0].answer("log A1");
  await first;
  const second = loader.load("A");
  assert.equal(log, "log A1");
  calls[1].answer("log A2");
  await second;
  assert.equal(log, "log A2");
});

// A chat: one log per dispatch, oldest first, as GET /api/session?id= returns them.
const u = (text: string, t: string, extra: { model?: string | null; note?: string } = {}): ChatItem => ({ type: "user", text, at: t, ...extra });
const a = (text: string, t: string): ChatItem => ({ type: "agent", text, at: t });
const e = (t: string, ok = true): ChatItem => ({ type: "turn_end", at: t, ok, exit_code: ok ? 0 : 1, tokens: ok ? tokens : null });
const meta = (id: string, agent: string, created: string, model: string | null = null) =>
  ({ dispatch_id: id, agent, model, goal: "p/t", cwd: "/x", session_id: null, created_at: created });
const claude = { meta: meta("c1", "claude", "2026-12-15T09:00:00Z"), running: false, stale: false, items: [
  u("first", "2026-12-15T09:00:01Z", { model: null }), a("one", "2026-12-15T09:00:02Z"), e("2026-12-15T09:00:03Z"),
  u("third", "2026-12-15T09:02:00Z", { model: "opus", note: "Other agents in this session:\n- Codex x1: 1 new turn" }), a("three", "2026-12-15T09:02:01Z"), e("2026-12-15T09:02:02Z"),
] };
const codex = { meta: meta("x1", "codex", "2026-12-15T09:01:00Z", "gpt-5"), running: false, stale: false, items: [
  u("second", "2026-12-15T09:01:01Z", { model: "gpt-5" }), a("two", "2026-12-15T09:01:02Z"), e("2026-12-15T09:01:03Z"),
  u("fourth", "2026-12-15T09:03:00Z", { model: "gpt-5-mini" }), a("half", "2026-12-15T09:03:01Z"),
] };

test("goalChat merges every session's turns in the time order of their messages", () => {
  const turns = goalChat([claude, codex]);
  assert.deepEqual(turns.map((t) => [t.user, t.agent, t.dispatchId]), [
    ["first", ["one"], "c1"], ["second", ["two"], "x1"], ["third", ["three"], "c1"], ["fourth", ["half"], "x1"],
  ]);
});

test("goalChat carries each turn's harness, model, and note", () => {
  const turns = goalChat([claude, codex]);
  const third = turns[2];
  assert.equal(third.harness, "claude");
  assert.equal(third.model, "opus");
  assert.equal(third.note, "Other agents in this session:\n- Codex x1: 1 new turn");
  assert.equal(turns[0].note, null);
  assert.equal(turns[0].model, null);
  assert.equal(turns[1].harness, "codex");
});

test("goalChat shows the model the harness reports for a running turn", () => {
  const running = { meta: { ...meta("x9", "claude", "2026-12-15T10:00:00Z"), turn_model: { at: "2026-12-15T10:00:01Z", model: "claude-haiku-5-5" } },
    running: true, stale: false, items: [u("go", "2026-12-15T10:00:01Z", { model: null })] };
  assert.equal(goalChat([running])[0].model, "claude-haiku-5-5");
  // meta.turn_model of an older turn does not name this one
  const older = { ...running, meta: { ...running.meta, turn_model: { at: "2026-12-15T09:00:00Z", model: "claude-haiku-5-5" } } };
  assert.equal(goalChat([older])[0].model, null);
});

test("the newest turn of a harness that failed on login offers sign-in, with the message as it was sent", () => {
  const authEnd = (t: string): ChatItem => ({ type: "turn_end", at: t, ok: false, exit_code: 1, tokens: null, error: "Not logged in", error_kind: "auth", model: "claude-opus-5-5" });
  const s = { meta: meta("c5", "claude", "2026-12-15T09:00:00Z"), running: false, stale: false, items: [
    u("one", "2026-12-15T09:00:00Z"), authEnd("2026-12-15T09:00:02Z"),
    u("two\n\n[Image #1]: /i/a.png", "2026-12-15T09:01:00Z", { model: null }), authEnd("2026-12-15T09:01:02Z"),
  ] };
  const turns = goalChat([s, codex]);
  assert.deepEqual([...signInKeys(turns)], ["c5:1"]);
  const last = turns.find((t) => t.key === "c5:1")!;
  // Send again repeats the picked model (here the default), not the one the harness reported.
  assert.deepEqual([last.user, last.picked, last.model], ["two\n\n[Image #1]: /i/a.png", null, "claude-opus-5-5"]);
  const retried = goalChat([{ ...s, running: true, items: [...s.items, u("two", "2026-12-15T09:02:00Z")] }]);
  assert.equal(signInKeys(retried).size, 0);
});

test("goalChat fails an open last turn only in the session that is not running", () => {
  const ended = goalChat([claude, codex]);
  assert.deepEqual(ended[3].end, { ok: false, error: STALE_ERROR, tokens: null });
  const running = goalChat([claude, { ...codex, running: true }]);
  assert.equal(running[3].end, null);
  const both = goalChat([{ ...claude, items: [...claude.items, u("fifth", "2026-12-15T09:04:00Z")] }, { ...codex, running: true }]);
  assert.deepEqual(both.map((t) => [t.user, t.end === null ? null : t.end === "stopped" ? "stopped" : t.end.ok]),
    [["first", true], ["second", true], ["third", true], ["fourth", null], ["fifth", false]]);
  assert.deepEqual(goalChat([]), []);
});

test("a filter by harness keeps only that harness's turns", () => {
  const turns = goalChat([claude, codex]);
  assert.deepEqual(showTurns(turns, "codex").map((t) => t.user), ["second", "fourth"]);
  assert.deepEqual(showTurns(turns, "claude").map((t) => t.user), ["first", "third"]);
  assert.deepEqual(showTurns(turns, "all"), turns);
});

test("targetSession picks the newest dispatch of the harness, or null", () => {
  const newer = { ...claude, meta: meta("c2", "claude", "2026-12-15T10:00:00Z") };
  assert.equal(targetSession([claude, codex, newer], "claude"), "c2");
  assert.equal(targetSession([newer, claude, codex], "claude"), "c2");
  assert.equal(targetSession([claude, codex], "codex"), "x1");
  assert.equal(targetSession([claude], "codex"), null);
  assert.equal(targetSession([], "claude"), null);
});

test("lastSent is the harness and model of the chat's last sent message, else claude", () => {
  assert.deepEqual(lastSent([claude, codex]), { agent: "codex", model: "gpt-5-mini" });
  assert.deepEqual(lastSent([claude]), { agent: "claude", model: "opus" });
  assert.deepEqual(lastSent([]), { agent: "claude", model: "" });
  // a queued message is the last one sent
  const queuedOnClaude = { ...claude, queue: [{ qid: "q", message: "next", model: null, at: "2026-12-15T09:04:00Z" }] };
  assert.deepEqual(lastSent([queuedOnClaude, codex]), { agent: "claude", model: "" });
  // a new session whose first turn has not started: its record names the harness and model
  const fresh = { meta: meta("x2", "codex", "2026-12-15T09:05:00Z", "gpt-5"), running: true, stale: false, items: [] };
  assert.deepEqual(lastSent([claude, codex, fresh]), { agent: "codex", model: "gpt-5" });
});

test("modelSuggestions lists the models used with a harness, newest first, once each", () => {
  assert.deepEqual(modelSuggestions([claude, codex], "codex"), ["gpt-5-mini", "gpt-5"]);
  assert.deepEqual(modelSuggestions([claude, codex], "claude"), ["opus"]);
  const again = { ...claude, items: [...claude.items, u("x", "2026-12-15T09:05:00Z", { model: "sonnet" }), u("y", "2026-12-15T09:06:00Z", { model: "opus" })] };
  assert.deepEqual(modelSuggestions([again], "claude"), ["opus", "sonnet"]);
  assert.deepEqual(modelSuggestions([claude, codex], "gemini"), []);
});

test("agentLabel names the harness", () => {
  assert.equal(agentLabel("claude"), "Claude");
  assert.equal(agentLabel("codex"), "Codex");
});

test("sessionTokens sums the token counts of a session's turns", () => {
  assert.deepEqual(sessionTokens(claude.items), { input: 20, output: 10, cache_read: 4 });
  assert.deepEqual(sessionTokens([]), { input: 0, output: 0, cache_read: 0 });
});

test("a turn's key stays the same when an earlier running turn gains items", () => {
  const before = goalChat([claude, { ...codex, running: true }]);
  const grown = { ...codex, running: true, items: [...codex.items, a("more", "2026-12-15T09:03:30Z")] };
  const after = goalChat([{ ...claude, items: [...claude.items, u("fifth", "2026-12-15T09:04:00Z")] }, grown]);
  const keyOf = (ts: typeof before, user: string) => ts.find((t) => t.user === user)?.key;
  for (const user of ["first", "second", "third", "fourth"]) assert.equal(keyOf(after, user), keyOf(before, user));
  assert.equal(new Set(after.map((t) => t.key)).size, after.length);
});

test("chatEntries orders an attach between two turns by time", () => {
  const attach = { type: "attach" as const, goal: "p/t", by: "user", at: "2026-12-15T09:00:30Z" };
  const late = { type: "detach" as const, goal: "p/t", by: "claude", at: "2026-12-15T09:10:00Z" };
  const entries = chatEntries([claude, codex], [late, attach]);
  assert.deepEqual(entries.map((e) => (e.kind === "turn" ? e.turn.user : `${e.event.type} ${e.event.goal}`)),
    ["first", "attach p/t", "second", "third", "fourth", "detach p/t"]);
  assert.deepEqual(chatEntries([], [attach]).map((e) => e.kind), ["event"]);
});

test("renderDoc drops javascript: links", () => {
  const { html } = renderDoc("[click](javascript:alert(1)) and [site](https://example.com) and <b>raw</b>");
  assert.ok(!/href="\s*javascript:/i.test(html), html);
  assert.ok(!renderDoc("<javascript:alert(1)>").html.includes("href"));
  assert.ok(html.includes('href="https://example.com"'), html);
  assert.ok(html.includes("&lt;b&gt;raw&lt;/b&gt;"), html);
});

test("renderDoc returns frontmatter scalars and strips the block", () => {
  const doc = "---\nstatus: active\nworktree: 'code/r/t1'\nticket: none\nrepos:\n  - r\n---\n# Title\n\nBody\n";
  const { frontmatter, html } = renderDoc(doc);
  assert.deepEqual(frontmatter, { status: "active", worktree: "code/r/t1", ticket: "none" });
  assert.ok(!html.includes("status:"), html);
  assert.ok(html.includes("<h1>Title</h1>"), html);
  assert.deepEqual(renderDoc("# No frontmatter").frontmatter, {});
});

test("renderDoc renders a table and a nested list", () => {
  const { html } = renderDoc("| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n  - two\n");
  assert.match(html, /<table>[\s\S]*<th>a<\/th>[\s\S]*<td>2<\/td>/);
  assert.match(html, /<ul>\s*<li>one\s*<ul>\s*<li>two<\/li>/);
});

test("openTab keeps at most 5 tabs and closes the oldest unedited one first", () => {
  const tabs = ["a", "b", "c", "d", "e"];
  assert.deepEqual(openTab(tabs, "c", new Set()), tabs);
  assert.deepEqual(openTab(tabs, "f", new Set(["a"])), ["a", "c", "d", "e", "f"]);
  assert.deepEqual(openTab(["a"], "b", new Set()), ["a", "b"]);
  assert.deepEqual(openTab(tabs, "f", new Set(tabs)), [...tabs, "f"]);
});

test("centerPath turns an absolute or cwd-relative tool path into a project path", () => {
  const cwd = "/home/u/acc/projects/demo/code/r/t1";
  assert.equal(centerPath("src/a.ts", cwd, "demo"), "projects/demo/code/r/t1/src/a.ts");
  assert.equal(centerPath("../../../goals/t1.md", cwd, "demo"), "projects/demo/goals/t1.md");
  assert.equal(centerPath("/home/u/acc/projects/demo/notes/n.md", cwd, "demo"), "projects/demo/notes/n.md");
  assert.equal(centerPath("/etc/passwd", cwd, "demo"), null);
  assert.equal(centerPath("/home/u/acc/projects/other/x.md", cwd, "demo"), null);
  // A repo that itself holds projects/demo/...: the file stays in the worktree.
  assert.equal(centerPath("projects/demo/goals/t1.md", cwd, "demo"), "projects/demo/code/r/t1/projects/demo/goals/t1.md");
  assert.equal(centerPath("x.md", "/home/u/acc/projects/demo", "demo"), "projects/demo/x.md");
  assert.equal(centerPath("x.md", "/home/u/elsewhere", "demo"), null);
});

test("a turn lists the files its edit tools changed, once each", () => {
  const edit = (p: string): ChatItem => ({ type: "tool", name: "Edit", summary: p, at, paths: [p], action: "edit" });
  const read: ChatItem = { type: "tool", name: "Read", summary: "r.ts", at, paths: ["r.ts"], action: "read" };
  const turns = chatTurns([user("a"), edit("x.ts"), read, edit("x.ts"), edit("y.ts"), end(true), user("b"), end(true)], false);
  assert.deepEqual(turns.map((t) => t.edits), [["x.ts", "y.ts"], []]);
});

test("pendingGoalStep waits for a ?goal= that the snapshot lacks, applies it once present, and drops it after a pick", () => {
  assert.equal(pendingGoalStep(false, "a", "a"), "wait");
  assert.equal(pendingGoalStep(true, "a", "a"), "apply");
  assert.equal(pendingGoalStep(true, "b", "a"), "drop");
  assert.equal(pendingGoalStep(false, "b", "a"), "drop");
});

test("modelChoices lists each model once: used, then the catalog, then typed names", async () => {
  const { modelChoices, modelLabel } = await import("../dashboard/web-src/src/lib/chat.ts")
  const catalog = [{ id: "a", name: "A" }, { id: "b", name: "B" }]
  const out = modelChoices(catalog, ["b", "x"], ["x", "y", "a", ""])
  assert.deepEqual(out.used, [{ id: "b", name: "B" }, { id: "x", name: "x" }])
  assert.deepEqual(out.catalog, [{ id: "a", name: "A" }])
  assert.deepEqual(out.typed, [{ id: "y", name: "y" }])
  assert.equal(modelLabel(catalog, "b"), "B")
  assert.equal(modelLabel(catalog, "z"), "z")
})

test("attachment references: insert at the cursor, list, drop, and split from a sent message", async () => {
  const { attachmentRefs, dropRef, insertRef, projectPathOf, refSpans, splitAttachments } = await import("../dashboard/web-src/src/lib/chat.ts")
  assert.deepEqual(insertRef("look here", 4, 1), { text: "look [Image #1] here", caret: 15 })
  assert.deepEqual(insertRef("", 0, 2), { text: "[Image #2] ", caret: 11 })
  assert.deepEqual(insertRef("a ", 2, 3), { text: "a [Image #3] ", caret: 13 })
  assert.deepEqual(insertRef("a\nb", 1, 4), { text: "a [Image #4]\nb", caret: 12 })
  assert.deepEqual(attachmentRefs("[Image #2] and [Image #1] and [Image #2]"), [2, 1])
  assert.equal(dropRef("see [Image #1] and [Image #2]", 1), "see and [Image #2]")
  assert.equal(dropRef("[Image #1] first\n[Image #1] second", 1), "first\nsecond")
  const hash = "a".repeat(64)
  assert.deepEqual(splitAttachments(`see [Image #1]\n\n[Image #1]: /x/chat-images/${hash}.png`),
    { text: "see [Image #1]", images: [{ n: 1, name: `${hash}.png` }], files: [] })
  assert.deepEqual(splitAttachments("[Image #1]: /not/an/image.txt"), { text: "[Image #1]: /not/an/image.txt", images: [], files: [] })
  // Files share the numbering with images.
  assert.deepEqual(insertRef("a", 1, 2, "File"), { text: "a [File #2] ", caret: 12 })
  assert.deepEqual(attachmentRefs("[File #3] [Image #1] [File #3]"), [3, 1])
  assert.equal(dropRef("see [File #2] now", 2), "see now")
  assert.deepEqual(refSpans("x [File #2] y [File #2]", 2), [[2, 11], [14, 23]])
  assert.deepEqual(splitAttachments(`see [File #1] [Image #2] [File #3]\n\n[File #1]: /d/chat-images/files/${hash}/a b.pdf\n[Image #2]: /d/chat-images/${hash}.png\n[File #3]: /c/projects/p/notes/n.md`), {
    text: "see [File #1] [Image #2] [File #3]",
    images: [{ n: 2, name: `${hash}.png` }],
    files: [{ n: 1, path: `/d/chat-images/files/${hash}/a b.pdf`, upload: `files/${hash}/a b.pdf` }, { n: 3, path: "/c/projects/p/notes/n.md", upload: null }],
  })
  assert.equal(projectPathOf("/c/projects/p/notes/n.md", "p"), "projects/p/notes/n.md")
  assert.equal(projectPathOf("/elsewhere/n.md", "p"), null)
})

test("a turn keeps its texts and tool calls in order; the last text is the reply", async () => {
  const { chatTurns, splitWork } = await import("../dashboard/web-src/src/lib/chat.ts")
  const [t] = chatTurns([user("q"), agent("looking"), tool("Read", "a.ts"), agent("the answer"), tool("Bash", "ls"), end(true)], false)
  assert.deepEqual(t.work.map((w) => w.kind), ["text", "tool", "text", "tool"])
  const s = splitWork(t.work)
  assert.equal(s.reply, "the answer")
  assert.deepEqual(s.work, [{ kind: "text", text: "looking" }, { kind: "tool", name: "Read", summary: "a.ts" }, { kind: "tool", name: "Bash", summary: "ls" }])
  assert.deepEqual(splitWork([{ kind: "tool", name: "Bash", summary: "ls" }]), { work: [{ kind: "tool", name: "Bash", summary: "ls" }], reply: null })
})

test("locate splits a project file into repo, worktree, and the path inside", () => {
  assert.deepEqual(locate("projects/demo/code/acc/t1/dashboard/a.ts", "demo"), { repo: "acc", worktree: "t1", rel: "dashboard/a.ts" });
  assert.deepEqual(locate("projects/demo/goals/t1.md", "demo"), { repo: null, worktree: null, rel: "goals/t1.md" });
  // A file directly under code/<repo> is not in a worktree.
  assert.deepEqual(locate("projects/demo/code/acc", "demo"), { repo: null, worktree: null, rel: "code/acc" });
});

test("fileKind and splitMatch", () => {
  assert.equal(fileKind("a/b.md"), "doc");
  assert.equal(fileKind("shot.PNG"), "image");
  assert.equal(fileKind("x.vue"), "code");
  assert.equal(fileKind("LICENSE"), "other");
  assert.deepEqual(splitMatch("ChatPanel.vue", "panel"), ["Chat", "Panel", ".vue"]);
  assert.deepEqual(splitMatch("a.ts", "zz"), ["a.ts", "", ""]);
  assert.deepEqual(splitMatch("a.ts", ""), ["a.ts", "", ""]);
});

test("attachGroups lists Active, Paused, and Needs cleanup goals of the project, newest first", async () => {
  const { attachGroups } = await import("../dashboard/web-src/src/lib/chat.ts");
  const t = (id: string, bucket: string, last: string, goal: string | null = id.split("/")[1]) =>
    ({ id, project: id.split("/")[0], goal, bucket, last_activity: last }) as any;
  const goals = [
    t("demo/p1", "paused", "2026-12-01"), t("demo/a1", "inflight", "2026-12-02"), t("demo/a2", "inflight", "2026-12-05"),
    t("demo/s1", "dangling", "2026-10-01"), t("demo/f1", "archived", "2026-12-10"), t("other/a9", "inflight", "2026-12-09"),
    t("demo/att", "inflight", "2026-12-11"), t("demo/orphan", "dangling", "2026-12-11", null),
  ];
  const groups = attachGroups(goals, "demo", ["demo/att"]);
  assert.deepEqual(groups.map((g) => [g.title, g.goals.map((x) => x.id)]), [
    ["Active", ["demo/a2", "demo/a1"]],
    ["Paused", ["demo/p1"]],
    ["Needs cleanup", ["demo/s1"]],
  ]);
  assert.deepEqual(attachGroups(goals, "demo", ["demo/p1"]).map((g) => g.title), ["Active", "Needs cleanup"]);
});

test("a waiting chat is unread when its last activity came after it was last seen", () => {
  const since = "2026-12-20T00:00:00Z";
  assert.equal(sessionGlyph({ state: "waiting", last_at: "2026-12-21T10:00:00Z", terminal: null }, "2026-12-21T09:00:00Z", since), "unread");
  assert.equal(sessionGlyph({ state: "waiting", last_at: "2026-12-21T10:00:00Z", terminal: null }, "2026-12-21T11:00:00Z", since), "idle");
  // Offsets compare as times, not as text.
  assert.equal(isUnread("2026-12-21T10:00:00+02:00", "2026-12-21T09:00:00Z", since), false);
});

test("a chat this browser never saw counts from the time it started keeping last-seen times", () => {
  const since = "2026-12-20T00:00:00Z";
  assert.equal(sessionGlyph({ state: "waiting", last_at: "2026-12-19T10:00:00Z", terminal: null }, undefined, since), "idle");
  assert.equal(sessionGlyph({ state: "waiting", last_at: "2026-12-20T10:00:00Z", terminal: null }, undefined, since), "unread");
});

test("working, needs-you, and lost chats keep their state whatever was seen", () => {
  const seen = "2030-01-01T00:00:00Z", since = "2026-12-20T00:00:00Z";
  for (const state of ["working", "needs-you", "lost"] as const) {
    assert.equal(sessionGlyph({ state, last_at: "2026-12-21T10:00:00Z", terminal: null }, seen, since), state);
  }
  assert.equal(sessionGlyph({ state: "ended", last_at: "2026-12-21T10:00:00Z", terminal: null }, undefined, since), "idle");
  assert.equal(SESSION_GLYPH.ended, "idle");
  assert.equal(SESSION_GLYPH.waiting, "unread");
});

test("sessionLogTitle: the renamed title, else the automatic one, else the first message line", () => {
  assert.equal(sessionLogTitle({ title: "First line" }), "First line");
  assert.equal(sessionLogTitle({ title: "First line", auto_title: null, title_source: "auto" }), "First line");
  assert.equal(sessionLogTitle({ title: "First line", auto_title: "Auto", title_source: "auto" }), "Auto");
  assert.equal(sessionLogTitle({ title: "Mine", auto_title: "Auto", title_source: "user" }), "Mine");
});

test("a goal shows its most urgent glyph, and idle with nothing live", () => {
  assert.equal(goalGlyph(["idle", "working", "unread"]), "working");
  assert.equal(goalGlyph(["unread", "terminal", "needs-you"]), "needs-you");
  assert.equal(goalGlyph(["lost", "working"]), "lost");
  assert.equal(goalGlyph([]), "idle");
});

test("the goal row shows a request for a permission prompt or a waiting terminal, not a waiting chat", () => {
  assert.equal(asksOnRow({ state: "needs-you", mode: "dispatched" }), true);
  assert.equal(asksOnRow({ state: "waiting", mode: "interactive" }), true);
  assert.equal(asksOnRow({ state: "waiting", mode: "dispatched" }), false);
  assert.equal(asksOnRow({ state: "working", mode: "interactive" }), false);
});

test("newest picks the latest time and skips missing ones", () => {
  assert.equal(newest([null, "2026-12-01T00:00:00Z", undefined, "2026-12-03T00:00:00Z", "2026-12-02T00:00:00Z"]), "2026-12-03T00:00:00Z");
  assert.equal(newest([null, undefined]), null);
});

test("sessionsByGoal lists each chat under every goal it has, in order", () => {
  const m = sessionsByGoal([{ id: "a", goals: ["p/x"] }, { id: "b", goals: ["p/x", "p/y"] }, { id: "c", goals: [] }]);
  assert.deepEqual(m.get("p/x")?.map((c) => c.id), ["a", "b"]);
  assert.deepEqual(m.get("p/y")?.map((c) => c.id), ["b"]);
  assert.equal(m.size, 2);
});

test("a chat's tab is added at the end once and becomes active", () => {
  assert.deepEqual(withTab({ open: ["a", "b"], active: "a" }, "c"), { open: ["a", "b", "c"], active: "c" });
  assert.deepEqual(withTab({ open: ["a", "b"], active: "a" }, "b"), { open: ["a", "b"], active: "b" });
});

test("closing the active tab activates the tab to its right, else to its left", () => {
  assert.deepEqual(withoutTab({ open: ["a", "b", "c"], active: "b" }, "b"), { open: ["a", "c"], active: "c" });
  assert.deepEqual(withoutTab({ open: ["a", "b", "c"], active: "c" }, "c"), { open: ["a", "b"], active: "b" });
  assert.deepEqual(withoutTab({ open: ["a"], active: "a" }, "a"), { open: [], active: null });
  assert.deepEqual(withoutTab({ open: ["a", "b"], active: "a" }, "b"), { open: ["a"], active: "a" });
  const t = { open: ["a"], active: "a" };
  assert.equal(withoutTab(t, "x"), t);
});

test("a dragged tab takes the place of the tab under the pointer", () => {
  assert.deepEqual(moveTab(["a", "b", "c", "d"], "a", "c"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTab(["a", "b", "c", "d"], "d", "b"), ["a", "d", "b", "c"]);
  const open = ["a", "b"];
  assert.equal(moveTab(open, "a", "a"), open);
  assert.equal(moveTab(open, "x", "a"), open);
});

test("previous and next tab wrap at the ends", () => {
  assert.equal(stepTab(["a", "b", "c"], "c", 1), "a");
  assert.equal(stepTab(["a", "b", "c"], "a", -1), "c");
  assert.equal(stepTab(["a", "b", "c"], "b", 1), "c");
  assert.equal(stepTab(["a", "b", "c"], null, 1), "a");
  assert.equal(stepTab(["a", "b", "c"], "gone", -1), "c");
  assert.equal(stepTab([], "a", 1), null);
});

test("tab hotkeys read the physical key with Option only", () => {
  const key = (code: string, mods: Partial<Record<"altKey" | "metaKey" | "ctrlKey" | "shiftKey", boolean>> = {}) =>
    tabHotkey({ code, altKey: true, metaKey: false, ctrlKey: false, shiftKey: false, ...mods });
  assert.deepEqual(key("Digit1"), { index: 0 });
  assert.deepEqual(key("Digit9"), { index: 8 });
  assert.deepEqual(key("BracketLeft"), { step: -1 });
  assert.deepEqual(key("BracketRight"), { step: 1 });
  assert.equal(key("Digit0"), null);
  assert.equal(key("KeyA"), null);
  assert.equal(key("Digit1", { altKey: false }), null);
  assert.equal(key("Digit1", { metaKey: true }), null);
  assert.equal(key("Digit1", { shiftKey: true }), null);
});

test("a browser with no tabs opens the newest working and needs-you chats that are not archived", () => {
  const c = (id: string, state: "working" | "needs-you" | "waiting" | "lost", last_at: string, archived = false) => ({ id, state, last_at, archived });
  assert.deepEqual(startingTabs([
    c("old", "working", "2026-12-20T10:00:00Z"),
    c("idle", "waiting", "2026-12-21T12:00:00Z"),
    c("new", "needs-you", "2026-12-21T11:00:00Z"),
    c("lost", "lost", "2026-12-21T11:30:00Z"),
    c("filed", "working", "2026-12-21T13:00:00Z", true),
  ]), ["new", "old"]);
  const many = Array.from({ length: 12 }, (_, i) => c(`w${i}`, "working", `2026-12-21T10:${String(i).padStart(2, "0")}:00Z`));
  assert.deepEqual(startingTabs(many), ["w11", "w10", "w9", "w8", "w7", "w6", "w5", "w4", "w3"]);
});

const session = (o: object = {}) => ({
  id: "c1", project: "acc" as string | null, title: "Fix the tab bar", created_at: at, last_at: at, state: "waiting" as const, goals: ["acc/app-redesign"],
  agents: ["claude"], auto_title: "Tab bar fix", title_source: "auto" as const, turns: 2, auto_title_turns: 1, archived: false,
  resume: null, terminal: null, ...o,
});
const context = { glyph: "idle" as const, open: false, goals: [] as string[], repos: [] as string[], rows: [], found: [] as string[] };

test("session search: is: and has: values of a session", () => {
  const f = sessionFacts(session({ archived: true }), { ...context, glyph: "unread", open: true, goals: ["acc/app-redesign"], repos: ["web"], found: ["needle"] });
  assert.deepEqual(f.is, ["waiting", "unread", "open", "archived"]);
  assert.deepEqual(f.has, ["goal", "project"]);
  const ok = (q: string, facts = f) => matchItem(parse(q), facts, SESSION, SEARCH_PAGE, Date.parse(at));
  assert.ok(ok("is:archived has:goal repo:web project:acc"));
  assert.ok(ok("needle tab"));          // a word from the messages and one from the title
  assert.ok(!ok("-is:archived"));
  assert.ok(!ok("is:working"));
  assert.ok(ok("is:working is:open"));  // repeated is: matches any
  assert.ok(!ok("is:terminal"));
  const idle = sessionFacts(session({ goals: [], project: null }), context);
  assert.deepEqual([idle.is, idle.has, idle.project], [["waiting", "idle"], [], []]);

  // The harness session's record adds its worktree and its texts.
  const row = {
    id: "s1", chat_id: "c1", archived: false, agent: "claude", state: "waiting" as const, cwd: "/x", project: "acc", worktree_id: "acc/web/t", started_at: at, last_activity: at,
    ended_at: null, end_reason: null, notification: null, first_prompt: "Plan the release", last_prompt: null, compactions: 0, turns: 1,
    mode: "interactive" as const, goal: "acc/t", resume: null,
  };
  const live = sessionFacts(session({ terminal: { session_id: "s1", agent: "claude", pid: 4, resume: null } }), { ...context, glyph: "terminal", rows: [row] });
  assert.deepEqual([live.is, live.has, live.repo], [["waiting", "terminal"], ["worktree", "project"], ["web"]]);
  assert.ok(ok("is:terminal release", live));
  assert.ok(!ok("-is:terminal", live));
});

test("session search: words, excerpts, and highlights", () => {
  const q = parse("project:acc Run -draft run");
  assert.deepEqual(freeWords(q), ["run", "draft"]);
  assert.deepEqual(wantedWords(q), ["run"]);
  assert.equal(excerptOf([null, "The graph run\n page"], ["run"]), "The graph run page");
  assert.equal(excerptOf(["nothing here"], ["run"]), null);
  const long = `${"alpha ".repeat(20)}needle ${"omega ".repeat(40)}`;
  assert.match(excerptOf([long], ["needle"])!, /^\.\.\.alpha .*needle .*omega\.\.\.$/);
  assert.deepEqual(markWords("Runs and run.", ["run"]), [
    { text: "Run", hit: true }, { text: "s and ", hit: false }, { text: "run", hit: true }, { text: ".", hit: false },
  ]);
  assert.deepEqual(markWords("a (b)", ["(b"]), [{ text: "a ", hit: false }, { text: "(b", hit: true }, { text: ")", hit: false }]);
  assert.deepEqual(markWords("plain", []), [{ text: "plain", hit: false }]);
});

test("terminal: a session open in a terminal shows the terminal only when it wants nothing from you", () => {
  const since = "2026-12-20T00:00:00Z", last_at = "2026-12-21T10:00:00Z", seen = "2030-01-01T00:00:00Z";
  const terminal = { session_id: "s1", agent: "claude", pid: 4, resume: null };
  assert.equal(sessionGlyph({ state: "idle", last_at, terminal }, seen, since), "terminal");
  assert.equal(sessionGlyph({ state: "waiting", last_at, terminal }, seen, since), "terminal");
  assert.equal(sessionGlyph({ state: "waiting", last_at, terminal }, undefined, since), "unread");
  assert.equal(sessionGlyph({ state: "working", last_at, terminal }, seen, since), "working");
  assert.equal(sessionGlyph({ state: "needs-you", last_at, terminal }, seen, since), "needs-you");
});

test("recordItems: a record's prompts and last reply read as finished turns", () => {
  const items = recordItems({ first_prompt: "one", last_prompt: "two", last_message: "done", started_at: at, last_activity: at });
  const turns = chatTurns(items, false);
  assert.deepEqual(turns.map((t) => [t.user, t.agent, t.end?.ok]), [["one", [], true], ["two", ["done"], true]]);
  assert.equal(chatTurns(recordItems({ first_prompt: "one", last_prompt: "one", last_message: null, started_at: at, last_activity: at }), false).length, 1);
  assert.deepEqual(recordItems({ first_prompt: null, last_prompt: null, started_at: at, last_activity: at }), []);
});

test("terminal: turns read from the transcript are marked", () => {
  const items: ChatItem[] = [
    { type: "user", text: "in the terminal", at: "2026-12-21T10:00:00Z", from: "terminal" },
    { type: "agent", text: "ok", at: "2026-12-21T10:00:01Z" },
    { type: "turn_end", at: "2026-12-21T10:00:01Z", ok: true, exit_code: 0, tokens: null },
    { type: "user", text: "in the chat", at: "2026-12-21T11:00:00Z" },
    { type: "turn_end", at: "2026-12-21T11:00:01Z", ok: true, exit_code: 0, tokens: null },
  ];
  const meta = { dispatch_id: "d1", agent: "claude", model: null, cwd: "/x", session_id: "s1", created_at: "2026-12-21T09:00:00Z" };
  const turns = goalChat([{ meta, items, running: false, stale: false }]);
  assert.deepEqual(turns.map((t) => [t.user, t.terminal]), [["in the terminal", true], ["in the chat", false]]);
});

test("a turn's model: the one the harness reported, else the one picked", () => {
  const log = (items: ChatItem[]) => ({ meta: { dispatch_id: "d", agent: "claude", model: null, created_at: at }, items, running: false, stale: false });
  const picked: ChatItem = { type: "user", text: "a", at, model: "opus" };
  const reported: ChatItem = { type: "turn_end", at, ok: true, exit_code: 0, tokens, model: "claude-opus-5-5" };
  assert.equal(goalChat([log([picked, reported])])[0].model, "claude-opus-5-5");
  assert.equal(goalChat([log([picked, end(true)])])[0].model, "opus");
  assert.equal(goalChat([log([user("b"), end(true)])])[0].model, null);
});

test("markdown links: web links open in a new tab, file links only with fileLinks", () => {
  const f = (t: string) => renderMarkdown(t, { fileLinks: true }).html;
  assert.equal(f("see https://x.io/a."), '<p>see <a href="https://x.io/a" target="_blank" rel="noopener noreferrer">https://x.io/a</a>.</p>');
  assert.match(f("`src/lib/a.ts:3`"), /<a data-file="src\/lib\/a.ts:3" role="button" tabindex="0"><code>src\/lib\/a.ts:3<\/code><\/a>/);
  assert.match(f("[a](src/a.md)"), /data-file="src\/a.md"/);
  assert.equal(f("`npm i` `a.ts`"), "<p><code>npm i</code> <code>a.ts</code></p>", "no slash, or spaces: not a path");
  assert.equal(f("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>");
  assert.doesNotMatch(f('[a](x/y.ts" onclick="z)'), /onclick="/);
  assert.equal(renderMarkdown("`a/b.ts` [l](c/d.md)").html, "<p><code>a/b.ts</code> [l](c/d.md)</p>", "no file links without the option");
});

test("markdown tables", () => {
  const f = (t: string) => renderMarkdown(t, { fileLinks: true }).html;
  const table = (head: string, body = "") => `<table><thead><tr>${head}</tr></thead>${body && `<tbody>${body}</tbody>`}</table>`;
  const ab = "<th>A</th><th>B</th>";
  assert.equal(f("| A | B |\n|---|---|\n| 1 | 2 |"), table(ab, "<tr><td>1</td><td>2</td></tr>"));
  assert.equal(f("A | B\n--- | ---\n1 | 2"), table(ab, "<tr><td>1</td><td>2</td></tr>"), "the outer pipes are optional");
  assert.equal(f("Intro:\n| A | B |\n|---|---|\n\nAfter"), `<p>Intro:</p>${table(ab)}<p>After</p>`, "no blank line before, no rows");
  assert.equal(f("- x\n\n  | A | B |\n  |---|---|\n- y"), `<ul><li>x</li></ul>${table(ab)}<ul><li>y</li></ul>`, "indented, then a list");
  assert.equal(f("|A|B|C|\n|:-|:-:|-:|"), table('<th>A</th><th style="text-align:center">B</th><th style="text-align:right">C</th>'));
  assert.equal(f("|A|B|\n|-|-|\n|1|\n||2|3|"), table(ab, "<tr><td>1</td><td></td></tr><tr><td></td><td>2</td></tr>"), "short and long rows");
  const rich = f("|A|B|\n|-|-|\n|`x \\| y`|**b** `src/a.ts` https://x.io|\n|<b>|<img src=x>|");
  assert.match(rich, /<td><code>x \| y<\/code><\/td><td><strong>b<\/strong> <a data-file="src\/a.ts"/);
  assert.match(rich, /<a href="https:\/\/x.io"/);
  assert.match(rich, /<td>&lt;b&gt;<\/td><td>&lt;img src=x&gt;<\/td>/, "HTML stays escaped");
  assert.equal(f("a | b\nc | d"), "<p>a | b c | d</p>", "no delimiter row: not a table");
  assert.equal(f("| A | B |\n|---|"), "<p>| A | B | |---|</p>", "the counts differ: not a table");
  assert.equal(f("```\n| A | B |\n|---|---|\n```"), "<pre><code>| A | B |\n|---|---|</code></pre>", "code stays code");
  assert.equal(renderMarkdown("## T\n| A | B |\n|---|---|").html, `<h4>T</h4>${table(ab)}`, "a section with only a table is kept");
});

test("parseDiff numbers each line in the old and the new file", () => {
  const rows = parseDiff("diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -2,3 +2,3 @@ fn\n a\n-b\n+c\n d\n\\ No newline at end of file\n");
  assert.deepEqual(rows.map((r) => [r.kind, r.text, r.old, r.new]), [
    ["hunk", "@@ -2,3 +2,3 @@ fn", null, null],
    ["ctx", "a", 2, 2], ["del", "b", 3, null], ["add", "c", null, 3], ["ctx", "d", 4, 4],
  ]);
});

test("splitAttachments finds attachment lines after each part of messages that ran together", async () => {
  const { splitAttachments } = await import("../dashboard/web-src/src/lib/chat.ts")
  const h = "a".repeat(64)
  const r = splitAttachments(`one [Image #1]\n\n[Image #1]: /x/chat-images/${h}.png\n\ntwo [Image #1]\n\n[Image #1]: /x/chat-images/${"b".repeat(64)}.png`)
  assert.equal(r.text, "one [Image #1]\n\ntwo [Image #1]")
  assert.deepEqual(r.images.map((i) => i.name), [`${h}.png`, `${"b".repeat(64)}.png`])
})

test("mergeRecent keeps each harness and model once, newest first, at most max", async () => {
  const { mergeRecent } = await import("../dashboard/web-src/src/lib/recent-models.ts");
  const list = [{ agent: "claude", model: "claude-opus-5-5", at: "2026-12-17T10:00:00Z" }];
  const seen = [
    { agent: "codex", model: "gpt-6.2-sol", at: "2026-12-17T11:00:00Z" },
    { agent: "claude", model: "claude-opus-5-5", at: "2026-12-17T12:00:00Z" },
    { agent: "claude", model: "", at: "2026-12-17T13:00:00Z" },
    { agent: "codex", model: "gpt-6.1-terra", at: "2026-12-17T09:00:00Z" },
  ];
  assert.deepEqual(mergeRecent(list, seen).map((r) => `${r.agent}:${r.model}@${r.at.slice(11, 13)}`),
    ["claude:claude-opus-5-5@12", "codex:gpt-6.2-sol@11", "codex:gpt-6.1-terra@09"]);
  assert.equal(mergeRecent(list, seen, 2).length, 2);
});

const color = { question: "Which color?\nPick one.", header: "Color", multi: false, choices: [{ label: "Red", description: "" }, { label: "Blue", description: "" }] };
const parts = { question: "Which parts?", header: "", multi: true, choices: [{ label: "A", description: "" }, { label: "B", description: "" }] };

test("an answer reads back from its message", () => {
  const cases = [
    [{ picks: ["Blue"], other: "" }, { picks: ["A", "B"], other: "" }],
    [{ picks: [], other: "Green\n\n- not a choice" }, { picks: ["A"], other: "and more" }],
  ];
  for (const c of cases) assert.deepEqual(readAnswers(answerText([color, parts], c), [color, parts]), c);
  assert.equal(answerText([color], [{ picks: ["Blue"], other: "" }]), "> Which color?\n> Pick one.\n- Blue");
  assert.equal(readAnswers("Blue, please", [color]), null);
  assert.equal(readAnswers("anything", []), null);
});

test("an answer marks the questions it leaves out", () => {
  const left = [{ picks: ["Red"], other: "" }, { picks: [], other: " " }];
  const text = answerText([color, parts], left);
  assert.equal(text, "> Which color?\n> Pick one.\n- Red\n\n> Which parts?\nNo answer");
  assert.deepEqual(readAnswers(text, [color, parts]), [{ picks: ["Red"], other: "" }, { picks: [], other: "" }]);
  assert.equal(withoutQuotes(text).trim().split("\n")[0], "- Red");
});

test("a pick replaces, adds in the question's order, or goes away", () => {
  assert.deepEqual(togglePick(color, ["Red"], "Blue"), ["Blue"]);
  assert.deepEqual(togglePick(color, ["Red"], "Red"), []);
  assert.deepEqual(togglePick(parts, ["B"], "A"), ["A", "B"]);
  assert.deepEqual(togglePick(parts, ["A", "B"], "A"), ["B"]);
});

test("the next question has no answer, wraps around, and can skip the ones you saw", () => {
  const no = { picks: [], other: "" }, yes = { picks: ["x"], other: "" };
  assert.equal(nextUnanswered(0, [yes, yes, no]), 2);
  assert.equal(nextUnanswered(2, [no, yes, yes]), 0);
  assert.equal(nextUnanswered(2, [no, yes, yes], new Set([0, 2])), null);
  assert.equal(nextUnanswered(0, [no]), null);
});

test("open questions of a harness, and the ones an undo took back", () => {
  const ask: ChatItem = { type: "question", at, questions: [color] };
  const log = (items: ChatItem[], running = false) =>
    [{ meta: { dispatch_id: "d1", agent: "claude" }, items, running, stale: false }] as unknown as Parameters<typeof askedBy>[0];
  const asked = askedBy(log([user("a"), ask]), "claude");
  assert.deepEqual(asked, { id: "d1:1", agent: "claude", questions: [color] });
  assert.equal(askedBy(log([user("a"), ask]), "codex"), null);
  assert.equal(askedBy(log([user("a"), ask], true), "claude"), null);
  const sent = answerText([color], [{ picks: ["Red"], other: "" }]);
  const answeredLog = [user("a"), ask, user(sent), { type: "stopped", at } as ChatItem];
  assert.equal(askedBy(log(answeredLog), "claude"), null);
  assert.equal(takenBack({ ...asked!, sent }, log(answeredLog)), true);
  assert.equal(takenBack(asked!, log(answeredLog)), false);
  assert.equal(takenBack({ ...asked!, sent }, log([...answeredLog, user("next")])), false);
});

test("the turn that answers has the questions and the answers, also after a stopped answer", () => {
  const sent = answerText([color], [{ picks: ["Red"], other: "" }]);
  const t = (key: string, text: string, questions = [] as typeof color[]) => ({ key, dispatchId: "d1", text, questions });
  const m = answersByTurn([t("1", "a", [color]), t("2", sent), t("3", sent), t("4", "b")]);
  assert.deepEqual([...m.keys()], ["2", "3"]);
  assert.deepEqual(m.get("2")!.answers, [{ picks: ["Red"], other: "" }]);
});

test("a question is open until the next message, and belongs to its turn", () => {
  const ask: ChatItem = { type: "question", at, questions: [color] };
  const end: ChatItem = { type: "turn_end", at, ok: true, exit_code: 0, tokens };
  assert.deepEqual(openQuestions([user("a"), ask, { ...ask, questions: [parts] }, end]), [color, parts]);
  assert.deepEqual(openQuestions([user("a"), ask, end, user("b")]), []);
  const [t] = chatTurns([user("a"), ask, end], false);
  assert.deepEqual(t.questions, [color]);
  assert.equal((t.end as { ok: boolean }).ok, true);
});

test("waiting messages come oldest first, without one that the agent just got", () => {
  const log = (id: string, agent: string, items: object[], queue: object[]) =>
    ({ meta: { dispatch_id: id, agent, model: null, created_at: "" }, items, running: true, stale: false, queue }) as unknown as Parameters<typeof waitingMessages>[0][number];
  const q = (qid: string, at: string) => ({ qid, message: qid, model: null, at, now: true });
  const got = waitingMessages([
    log("d1", "claude", [{ type: "user", text: "a", at: "2026-12-29T10:00:05Z", during: true, qid: "a" }], [q("a", "2026-12-29T10:00:00Z"), q("c", "2026-12-29T10:00:03Z")]),
    log("d2", "codex", [], [q("b", "2026-12-29T10:00:01Z")]),
  ]);
  assert.deepEqual(got.map((m) => [m.qid, m.harness, m.dispatchId]), [["b", "codex", "d2"], ["c", "claude", "d1"]]);
});
