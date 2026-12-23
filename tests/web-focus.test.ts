// Where Focus opens, the stored project filter (lib/tabs.ts), and the panel tabs (lib/panel-tabs.ts). Run: tests/web-focus.test.sh
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusTarget, storedProject } from "../dashboard/web-src/src/lib/tabs.ts";
import { closePanelTab, openFileTab, openPanelTab, panelStateOf, storedPanel, tabKey } from "../dashboard/web-src/src/lib/panel-tabs.ts";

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
