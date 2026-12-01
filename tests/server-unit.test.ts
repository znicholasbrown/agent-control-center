// Unit tests for the pure functions of dashboard/server.
// Run: tests/server-unit.test.sh (node --test tests/server-unit.test.ts)
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Center } from "../dashboard/server/scan.ts";
import {
  firstLine, iso, normalizeStatus, parseFrontmatter, parseTime, pySplitLines, pyStrip, section,
} from "../dashboard/server/util.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 86400;

test("parseFrontmatter reads scalars, lists of maps, and nested maps", () => {
  const fm = parseFrontmatter([
    "---",
    'name: "Demo"  # a comment',
    "status: active # set by hand",
    "# a commented line",
    "repos:",
    "  - name: repo",
    "    remote: git@github.com:a/b.git",
    "  - plain",
    "tracker:",
    "  type: linear",
    "empty:",
    "list: []",
    "nothing: ~",
    "---",
    "body: not frontmatter",
  ].join("\n"));
  assert.deepEqual(fm, {
    name: "Demo", status: "active",
    repos: [{ name: "repo", remote: "git@github.com:a/b.git" }, "plain"],
    tracker: { type: "linear" }, empty: null, list: [], nothing: null,
  });
  assert.equal(JSON.stringify(Object.keys(fm)), JSON.stringify(["name", "status", "repos", "tracker", "empty", "list", "nothing"]));
});

test("parseFrontmatter needs an opening --- line", () => {
  assert.deepEqual(parseFrontmatter("name: x\n"), {});
  assert.deepEqual(parseFrontmatter(""), {});
});

test("normalizeStatus keeps the leading word", () => {
  assert.equal(normalizeStatus("Active (waiting on review)"), "active");
  assert.equal(normalizeStatus("in-review"), "in-review");
  assert.equal(normalizeStatus(""), "unknown");
  assert.equal(normalizeStatus(null), "unknown");
  assert.equal(normalizeStatus("42"), "unknown");
  assert.equal(normalizeStatus([]), "unknown");
});

test("section extracts a body without HTML comments, case-insensitively", () => {
  const text = "# T\n\n## Goal\n\n<!-- hint -->\n1. Ship it.\n\n## next steps\n- a\n";
  assert.equal(section(text, "Goal"), "1. Ship it.");
  assert.equal(section(text, "Next steps"), "- a");
  assert.equal(section(text, "Outcome"), "");
  assert.equal(firstLine(section(text, "Goal")), "Ship it.");
  assert.equal(firstLine("\n\n- item\n"), "item");
});

test("parseTime handles dates, offsets, and junk like the original scanner", () => {
  const cases: [string, string | null][] = [
    ["2026-12-01", "2026-12-01T00:00:00+00:00"],
    ["2026-12-01T10:00:00Z", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01T10:00:00+02:00", "2026-12-01T08:00:00+00:00"],
    ["2026-12-01 10:00", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01T10:00:00.999999Z", "2026-12-01T10:00:00+00:00"],
    ["20261201T100000Z", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01junk", "2026-12-01T00:00:00+00:00"],
    ["junk", null],
    ["", null],
  ];
  for (const [s, want] of cases) assert.equal(iso(parseTime(s)), want, s);
  assert.equal(parseTime(null), null);
});

test("Python string helpers", () => {
  assert.equal(pyStrip("\x1fa b\x1f\n"), "a b");
  assert.deepEqual(pySplitLines("a\r\nb\n\nc\n"), ["a", "b", "", "c"]);
  assert.deepEqual(pySplitLines("a\nb", true), ["a\n", "b"]);
  assert.deepEqual(pySplitLines(""), []);
});

test("classify a synthetic task", () => {
  const center = new Center(ROOT);
  const project = { slug: "p", status: "active" };
  const recent = iso(Date.now() / 1000 - DAY);
  const task = (over: object) => ({ status: "active", status_raw: "active", worktree_key: null, last_activity: recent, ...over });
  const wt = (merge: object, extra: object = {}) => ({ id: "p/r/w", missing: false, merge, cleanup: { safe: true }, ...extra });

  assert.deepEqual(center.classify(task({}), project, null, []), ["inflight", []]);
  assert.deepEqual(center.classify(task({ status: "paused" }), project, null, []), ["paused", []]);

  const [b1, r1] = center.classify(task({}), project, wt({ state: "merged", label: "Merged into main" }, { pr: { number: 7 } }), []);
  assert.equal(b1, "dangling");
  assert.deepEqual(r1, [{ code: "merged-not-done", text: "Merged into main (PR #7); mark the task done" }]);

  const [b2, r2] = center.classify(task({ status: "done" }), project, wt({ state: "merged" }), []);
  assert.equal(b2, "archived");
  assert.equal(r2[0].code, "done-worktree");

  const [b3, r3] = center.classify(task({ status: "weird", status_raw: "weird" }), project, null, []);
  assert.equal(b3, "inflight");
  assert.equal(r3[0].code, "unknown-status");

  const old = iso(Date.now() / 1000 - 20 * DAY);
  const [b4, r4] = center.classify(task({ last_activity: old }), project, null, []);
  assert.equal(b4, "dangling");
  assert.deepEqual(r4, [{ code: "stale", text: "No activity for 20 days" }]);

  const [b5, r5] = center.classify(task({ worktree_key: "code/r/gone" }), project, null, [{ state: "lost", id: "abcdef0123" }]);
  assert.equal(b5, "dangling");
  assert.deepEqual(r5.map((r) => r.code), ["worktree-missing", "session-lost"]);
  const [, r6] = center.classify(task({}), project, wt({}), [{ state: "lost", id: "abcdef0123" }]);
  assert.deepEqual(r6, [{ code: "session-lost", text: "A session on this task ended without saving its state (abcdef01)" }]);

  assert.equal(center.classify(task({}), { slug: "p", status: "done" }, null, [])[0], "archived");
});

test("firstParagraph joins wrapped lines and stops at the next item", async () => {
  const { firstParagraph } = await import("../dashboard/server/util.ts");
  assert.equal(firstParagraph("Give the template a view\nof all work.\n\nSecond paragraph."), "Give the template a view of all work.");
  assert.equal(firstParagraph("1. Rebuild per the plan\n   (decided in an interview).\n2. Next item."), "Rebuild per the plan (decided in an interview).");
  assert.equal(firstParagraph("- one\n- two"), "one");
  assert.equal(firstParagraph(""), "");
});
