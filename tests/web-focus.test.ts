// Where Focus opens, the stored project filter, the sessions to pick up (lib/tabs.ts), and the panel tabs (lib/panel-tabs.ts). Run: tests/web-focus.test.sh
import { test } from "node:test";
import assert from "node:assert/strict";
import { boxProject, focusTarget, pickSessions, pickTarget, storedProject } from "../dashboard/web-src/src/lib/tabs.ts";
import { closePanelTab, openFileTab, openPanelTab, panelStateOf, storedPanel, tabKey } from "../dashboard/web-src/src/lib/panel-tabs.ts";
import { duration, firstLine, subagentGlyph, subagentGroups, type SubagentRow } from "../dashboard/web-src/src/lib/subagents.ts";

test("focusTarget opens the last active tab", () => {
  assert.equal(focusTarget(["a", "b", "c"], "b"), "/sessions/b");
});

test("focusTarget falls back to the first open tab", () => {
  assert.equal(focusTarget(["a", "b"], null), "/sessions/a");
});

test("focusTarget ignores a last active tab that is no longer open", () => {
  assert.equal(focusTarget(["a", "b"], "gone"), "/sessions/a");
});

test("focusTarget opens New session when no tab is open", () => {
  assert.equal(focusTarget([], null), "/sessions/new");
  assert.equal(focusTarget([], "gone"), "/sessions/new");
});

test("storedProject reads a missing key as All projects", () => {
  assert.equal(storedProject(null, ["a", "b"]), null);
});

test("storedProject keeps a known project", () => {
  assert.equal(storedProject("b", ["a", "b"]), "b");
});

test("storedProject reads an unknown project as All projects", () => {
  assert.equal(storedProject("gone", ["a", "b"]), null);
});

const session = (id: string, last_at: string, project: string | null = "p", archived = false) =>
  ({ id, last_at, project, archived }) as Parameters<typeof pickSessions>[0][number];
const ids = (list: { id: string }[]) => list.map((s) => s.id);

test("pickSessions leaves out archived sessions", () => {
  const list = [session("a", "2026-12-02T00:00:00Z"), session("b", "2026-12-03T00:00:00Z", "p", true)];
  assert.deepEqual(ids(pickSessions(list, null)), ["a"]);
});

test("pickSessions puts the newest last_at first", () => {
  const list = [session("old", "2026-12-01T00:00:00Z"), session("new", "2026-12-03T00:00:00Z"), session("mid", "2026-12-02T00:00:00Z")];
  assert.deepEqual(ids(pickSessions(list, null)), ["new", "mid", "old"]);
  assert.deepEqual(ids(list), ["old", "new", "mid"]);
});

test("pickSessions keeps one project when set, and every session for All projects", () => {
  const list = [session("a", "2026-12-03T00:00:00Z", "one"), session("b", "2026-12-02T00:00:00Z", "two"), session("c", "2026-12-01T00:00:00Z", null)];
  assert.deepEqual(ids(pickSessions(list, "two")), ["b"]);
  assert.deepEqual(ids(pickSessions(list, null)), ["a", "b", "c"]);
  assert.deepEqual(pickSessions(list, "none"), []);
});

test("pickTarget switches to the tab of an open session", () => {
  assert.deepEqual(pickTarget("b", ["a", "b"]), { path: "/sessions/b", newTab: false });
});

test("pickTarget opens a new tab for any other session", () => {
  assert.deepEqual(pickTarget("c/d", ["a", "b"]), { path: "/sessions/c%2Fd", newTab: true });
});

test("boxProject starts the box on the picked project", () => {
  assert.equal(boxProject("b", "a", false), "b");
});

test("boxProject leaves the box as it is for All projects", () => {
  assert.equal(boxProject(null, "a", false), "a");
});

test("boxProject keeps a box project that is held", () => {
  assert.equal(boxProject("b", "a", true), "a");
});

const FIXED = ["files", "context", "goal", "subagents"] as const;
const empty = () => storedPanel(undefined);

test("a new panel shows Files and has no closable tab", () => {
  assert.deepEqual(empty(), { tabs: [], active: "files" });
});

test("opening a file twice gives one tab", () => {
  const once = openPanelTab(empty(), { file: "a.ts" });
  const twice = openPanelTab(openPanelTab(once, "context"), { file: "a.ts" });
  assert.deepEqual(twice, { tabs: [{ file: "a.ts" }], active: { file: "a.ts" } });
});

test("a file, its diff, and a subagent are different tabs", () => {
  let s = openPanelTab(empty(), { file: "a.ts" });
  s = openPanelTab(s, { diff: "a.ts" });
  s = openPanelTab(s, { subagent: "t1", harness: "h1", name: "Review" });
  assert.equal(new Set(s.tabs.map(tabKey)).size, 3);
});

test("closing the active tab activates its left neighbor", () => {
  let s = openPanelTab(openPanelTab(openPanelTab(empty(), { file: "a" }), { file: "b" }), { file: "c" });
  s = openPanelTab(s, { file: "b" });
  s = closePanelTab(s, { file: "b" }, [...FIXED]);
  assert.deepEqual(s.active, { file: "a" });
  s = closePanelTab(s, { file: "a" }, [...FIXED]);
  assert.equal(s.active, "subagents");
});

test("the left neighbor of the first closable tab skips a hidden Subagents", () => {
  const s = closePanelTab(openPanelTab(empty(), { file: "a" }), { file: "a" }, ["files", "context", "goal"]);
  assert.equal(s.active, "goal");
});

test("closing another tab keeps the active tab", () => {
  const s = closePanelTab(openPanelTab(openPanelTab(empty(), { file: "a" }), { file: "b" }), { file: "a" }, [...FIXED]);
  assert.deepEqual(s, { tabs: [{ file: "b" }], active: { file: "b" } });
});

test("at the file tab limit the oldest file tab closes and its diff tab stays", () => {
  let s = openPanelTab(empty(), { diff: "1" });
  for (const p of ["1", "2", "3", "4", "5"]) s = openFileTab(s, p, new Set()).state;
  const { state, dropped } = openFileTab(s, "6", new Set());
  assert.deepEqual(dropped, ["1"]);
  assert.deepEqual(state.tabs.map(tabKey), ["diff:1", "file:2", "file:3", "file:4", "file:5", "file:6"]);
  assert.deepEqual(openFileTab(s, "6", new Set(["1"])).dropped, ["2"]);
});

test("state for session A never shows in session B", () => {
  const all = { A: openPanelTab(empty(), { file: "a.ts" }) };
  assert.deepEqual(panelStateOf(all, "B"), { tabs: [], active: "files" });
  assert.deepEqual(panelStateOf(all, "A").active, { file: "a.ts" });
  assert.deepEqual(panelStateOf(all, "constructor"), { tabs: [], active: "files" });
});

test("an unknown stored tab is dropped", () => {
  const s = storedPanel({ tabs: [{ file: "a" }, "nope", { gone: "x" }, null, { file: 3 }, { subagent: "t" }, { file: "a" }], active: { gone: "x" } });
  assert.deepEqual(s, { tabs: [{ file: "a" }], active: "files" });
  assert.deepEqual(storedPanel({ tabs: [], active: { file: "not-open" } }).active, "files");
  assert.deepEqual(storedPanel({ tabs: "x", active: "goal" }), { tabs: [], active: "goal" });
});

const record = (id: string, started_at: string, extra: Partial<SubagentRow> = {}): SubagentRow => ({
  id, description: id, type: null, background: false, started_at, ended_at: started_at, state: "done", result_chars: 1, first_line: "ok", harness: "h", ...extra,
});

test("subagentGroups puts each subagent under its turn, newest turn first", () => {
  const turns = [{ key: "d:0", at: "2026-12-20T10:00:00Z" }, { key: "d:1", at: "2026-12-20T11:00:00Z" }, { key: "d:2", at: "2026-12-20T12:00:00Z" }];
  const running = record("c", "2026-12-20T11:05:00.200Z", { ended_at: null, state: "running", first_line: null });
  const groups = subagentGroups([running, record("b", "2026-12-20T11:01:00Z"), record("a", "2026-12-20T10:00:00.400Z")], turns);
  assert.deepEqual(groups.map((g) => [g.turn, g.at, g.rows.map((r) => r.id)]), [
    ["d:1", "2026-12-20T11:00:00Z", ["b", "c"]],
    ["d:0", "2026-12-20T10:00:00Z", ["a"]],
  ]);
  assert.equal(groups[0].rows[1].state, "running");
  assert.equal(subagentGlyph(groups[0].rows[1].state), "working");
});

test("subagentGroups keeps a subagent older than every turn, and one with no turns at all", () => {
  const r = record("a", "2026-12-20T09:00:00Z");
  assert.equal(subagentGroups([r], [{ key: "d:0", at: "2026-12-20T10:00:00Z" }])[0].turn, "d:0");
  assert.deepEqual(subagentGroups([r], []).map((g) => [g.turn, g.rows.length]), [["", 1]]);
});

test("firstLine is the first line with text of a multi-line result, without Markdown marks", () => {
  assert.equal(firstLine("\n\n## **Status:** DONE_WITH_CONCERNS\nMore text"), "Status: DONE_WITH_CONCERNS");
  assert.equal(firstLine("- `a_b.ts` works\n"), "a_b.ts works");
  assert.equal(firstLine(""), null);
  assert.equal(firstLine(null), null);
});

test("duration reads in minutes, then hours and minutes", () => {
  assert.equal(duration("2026-12-20T10:00:00Z", "2026-12-20T10:00:10Z"), "1 min");
  assert.equal(duration("2026-12-20T10:00:00Z", "2026-12-20T10:06:10Z"), "6 min");
  assert.equal(duration("2026-12-20T10:00:00Z", "2026-12-20T11:49:00Z"), "1 h 49 min");
});
