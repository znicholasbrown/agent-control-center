// Where Focus opens and the stored project filter (lib/tabs.ts). Run: tests/web-focus.test.sh
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusTarget, storedProject } from "../dashboard/web-src/src/lib/tabs.ts";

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
