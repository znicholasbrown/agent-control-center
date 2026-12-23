// Where Focus opens (lib/tabs.ts focusTarget). Run: tests/web-focus.test.sh
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusTarget } from "../dashboard/web-src/src/lib/tabs.ts";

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
