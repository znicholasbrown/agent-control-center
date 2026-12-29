// Unit tests for the status page's queue logic (dashboard/web-src/src/lib/queue.ts).
// Run: tests/web-queue.test.sh (node --test tests/web-queue.test.ts)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cardStuckMinutes, doublePress, goalPile, goalSessions, keepCurrent, newestSummary, nextInPile, pileOf, snoozedOf, snoozeTime, stepIndex, stuckMinutes } from "../dashboard/web-src/src/lib/queue.ts";
import type { HarnessSession, Session } from "../dashboard/web-src/src/lib/types.ts";

const s = (o: Partial<Session>): Session => ({ id: "x", project: "p", title: "t", created_at: "2026-12-20T00:00:00Z",
  last_at: "2026-12-20T00:00:00Z", state: "waiting", goals: [], agents: ["claude"], auto_title: null, title_source: "auto",
  turns: 1, auto_title_turns: null, archived: false, resume: null, terminal: null, snoozed_until: null, origin: "app", ...o });
const NOW = Date.parse("2026-12-22T12:00:00Z");

test("pileOf keeps every session not set aside: questions, the longest wait, then the rest by state", () => {
  const list = [
    s({ id: "a", last_at: "2026-12-21T00:00:00Z" }),
    s({ id: "b", last_at: "2026-12-20T00:00:00Z" }),
    s({ id: "q", last_at: "2026-12-21T05:00:00Z" }),
    s({ id: "e", state: "ended", origin: "terminal" }), s({ id: "i", state: "idle" }),
    s({ id: "w1", state: "working" }), s({ id: "w2", state: "working", origin: "terminal", last_at: "2026-12-22T00:00:00Z" }),
    s({ id: "l", state: "lost" }), s({ id: "t", origin: "terminal", last_at: "2026-12-18T00:00:00Z" }), s({ id: "r", archived: true }),
    s({ id: "z", snoozed_until: "2026-12-22T13:00:00Z" }), s({ id: "y", snoozed_until: "2026-12-22T11:00:00Z" }),
    s({ id: "n", state: "needs-you", last_at: "2026-12-19T00:00:00Z" }),
  ];
  assert.deepEqual(pileOf(list, (x) => x.id === "q", NOW).map((x) => x.id), ["q", "t", "n", "b", "y", "a", "l", "w2", "w1", "i", "e"]);
});

test("newestSummary reads the newest row that has a summary", () => {
  const row = (last_activity: string, asks: boolean | null) => ({ last_activity,
    summary: asks === null ? null : { doing: null, needs_you: null, asks, at: null, error: null } }) as HarnessSession;
  const old = row("2026-12-20T00:00:00Z", true), newer = row("2026-12-21T00:00:00Z", false);
  assert.equal(newestSummary([old, newer])!.asks, false);
  assert.equal(newestSummary([newer, old])!.asks, false);
  assert.equal(newestSummary([old, row("2026-12-22T00:00:00Z", null)])!.asks, true);
  assert.equal(newestSummary([]), null);
});

test("snoozeTime", () => {
  const mon9 = new Date(2026, 11, 21, 9, 0); // a Monday, local time
  assert.equal(snoozeTime("1h", mon9)!.getTime(), mon9.getTime() + 3600e3);
  assert.equal(snoozeTime("3h", mon9)!.getTime(), mon9.getTime() + 3 * 3600e3);
  assert.equal(snoozeTime("1d", mon9)!.getTime(), mon9.getTime() + 86400e3);
  assert.deepEqual(snoozeTime("mon10", mon9), new Date(2026, 11, 21, 10, 0));
  assert.deepEqual(snoozeTime("mon10", new Date(2026, 11, 21, 11, 0)), new Date(2026, 11, 28, 10, 0));
  assert.deepEqual(snoozeTime("mon10", new Date(2026, 11, 23, 8, 0)), new Date(2026, 11, 28, 10, 0));
  assert.equal(snoozeTime({ at: new Date(2026, 11, 21, 8, 0).toISOString() }, mon9), null);
  assert.equal(snoozeTime({ at: new Date(2028, 0, 1).toISOString() }, mon9), null);
});
test("doublePress counts a second press of the same key within the window", () => {
  const p = doublePress(400);
  assert.equal(p("ArrowDown", 1000), 1);
  assert.equal(p("ArrowDown", 1300), 2);
  assert.equal(p("ArrowDown", 1400), 1); // a third press starts over
  assert.equal(p("ArrowUp", 1500), 1);
  assert.equal(p("ArrowDown", 1600), 1); // another key in between
  assert.equal(p("ArrowDown", 2100), 1); // too late
});
test("keepCurrent follows the session id", () => {
  const pile = [s({ id: "a" }), s({ id: "b" })];
  assert.equal(keepCurrent(pile, "b"), 1);
  assert.equal(keepCurrent(pile, "gone"), 0);
  assert.equal(keepCurrent([], "a"), -1);
});

// lib/ui.ts needs the Vue toolchain, so this test reads its source.
test("Queue replaces Home in the views", () => {
  const src = readFileSync(new URL("../dashboard/web-src/src/lib/ui.ts", import.meta.url), "utf8");
  const views: string[] = JSON.parse(/export const VIEWS: View\[\] = (\[[^\]]*\])/.exec(src)![1]);
  assert.ok(!views.includes("home"));
  assert.ok(views.includes("queue"));
});

test("stuckMinutes: a working session with no new log item for 10 min or more", () => {
  const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
  assert.equal(stuckMinutes({ state: "working", last_item_at: at(11) }, NOW), 11);
  assert.equal(stuckMinutes({ state: "working", last_item_at: at(10) }, NOW), 10);
  assert.equal(stuckMinutes({ state: "working", last_item_at: at(9) }, NOW), null);
  for (const state of ["waiting", "ended", "lost"]) assert.equal(stuckMinutes({ state, last_item_at: at(60) }, NOW), null);
  assert.equal(stuckMinutes({ state: "working", last_item_at: null }, NOW), null);
});

test("cardStuckMinutes: the longest quiet time among the sessions that work now", () => {
  const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
  const card = (state: Session["state"], times: number[]) =>
    cardStuckMinutes(s({ state, working_item_at: Object.fromEntries(times.map((m, i) => [`d${i}`, at(m)])) }), NOW);
  assert.equal(card("working", [2, 14, 11]), 14);
  assert.equal(card("working", [9]), null);
  assert.equal(card("working", []), null);
  assert.equal(card("waiting", [60]), null);
});

test("goalSessions: the sessions attached to the goal now, newest first", () => {
  const list = [
    s({ id: "old", goals: ["p/g"], last_at: "2026-12-20T00:00:00Z" }),
    s({ id: "new", goals: ["p/other", "p/g"], last_at: "2026-12-22T00:00:00Z" }),
    s({ id: "detached", goals: ["p/other"], last_at: "2026-12-23T00:00:00Z" }),
    s({ id: "none", goals: [], last_at: "2026-12-23T00:00:00Z" }),
    s({ id: "ended", goals: ["p/g"], state: "ended", last_at: "2026-12-21T00:00:00Z" }),
  ];
  assert.deepEqual(goalSessions({ sessions: list }, "p/g").map((x) => x.id), ["new", "ended", "old"]);
  assert.deepEqual(goalSessions({ sessions: list }, "p/none"), []);
});

test("goalPile keeps the sessions not set aside in pile order", () => {
  const list = [
    s({ id: "a", last_at: "2026-12-21T00:00:00Z" }),
    s({ id: "b", last_at: "2026-12-20T00:00:00Z" }),
    s({ id: "q", last_at: "2026-12-21T05:00:00Z" }),
    s({ id: "w", state: "working" }), s({ id: "e", state: "ended" }), s({ id: "t", origin: "terminal" }),
    s({ id: "r", archived: true }), s({ id: "z", snoozed_until: "2026-12-22T13:00:00Z" }),
  ];
  assert.deepEqual(goalPile(list, (x) => x.id === "q", NOW).map((x) => x.id), ["q", "b", "t", "a", "w", "e"]);
  // A detached card leaves the pile; keepCurrent keeps the current one when it is still there.
  const pile = goalPile(list.filter((x) => x.id !== "b"), (x) => x.id === "q", NOW);
  assert.equal(pile[keepCurrent(pile, "a")].id, "a");
  assert.equal(keepCurrent(pile, "b"), 0);
});

test("stepIndex: the pile has no ends", () => {
  assert.equal(stepIndex(0, 1, 3), 1);
  assert.equal(stepIndex(2, 1, 3), 0);
  assert.equal(stepIndex(0, -1, 3), 2);
  assert.equal(stepIndex(0, 1, 1), 0);
});

test("nextInPile goes on from the first card, and never repeats the current one", () => {
  assert.deepEqual(nextInPile(["a", "b", "c", "d", "e"], 3, 3), ["e", "a", "b"]);
  assert.deepEqual(nextInPile(["a", "b"], 1, 3), ["a"]);
  assert.deepEqual(nextInPile(["a"], 0, 3), []);
  assert.deepEqual(nextInPile([], -1, 3), []);
});

test("snoozedOf: the snoozed sessions, the first to come back first", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const s = (id: string, snoozed_until: string | null, archived = false) => ({ id, snoozed_until, archived }) as Session;
  const list = [s("late", "2027-01-04T10:00:00Z"), s("open", null), s("soon", "2026-12-29T13:00:00Z"),
    s("over", "2026-12-29T11:00:00Z"), s("gone", "2027-01-04T10:00:00Z", true)];
  assert.deepEqual(snoozedOf(list, now).map((x) => x.id), ["soon", "late"]);
});
