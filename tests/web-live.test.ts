// Unit tests for the page's events stream control (dashboard/web-src/src/lib/live.ts).
// Run: tests/web-live.test.sh
import assert from "node:assert/strict";
import { test } from "node:test";
import { liveControl } from "../dashboard/web-src/src/lib/live.ts";
import { noticeText, QUEUE, showsNotice, type Notice } from "../dashboard/web-src/src/lib/notices.ts";

function fake() {
  const timers = new Map<number, () => void>();
  let id = 0;
  const s = {
    hidden: false, open: 0, streams: 0, timers,
    deps: {
      hidden: () => s.hidden,
      isOpen: () => s.streams > 0,
      open: () => { s.open++; s.streams++ },
      close: () => { s.streams = 0 },
      setTimeout: (fn: () => void) => { timers.set(++id, fn); return id },
      clearTimeout: (t: number) => { timers.delete(t) },
    },
    fire: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach((f) => f()) },
  };
  return s;
}

test("a reconnect timer from an error opens no second stream", () => {
  const s = fake();
  const live = liveControl(s.deps);
  live.resume();
  live.failed();           // the stream errors; a retry is scheduled
  s.hidden = true; live.pause();
  s.hidden = false; live.resume();
  s.fire();                // the old retry fires
  assert.equal(s.streams, 1);
  s.hidden = true; live.pause();
  assert.equal(s.streams, 0, "a hidden tab holds no stream");
});

test("a retry while hidden does not open a stream", () => {
  const s = fake();
  const live = liveControl(s.deps);
  live.resume();
  live.failed();
  s.hidden = true;
  s.fire();
  assert.equal(s.streams, 0);
});

test("a retry while visible reconnects once", () => {
  const s = fake();
  const live = liveControl(s.deps);
  live.resume();
  live.failed();
  live.failed();           // a second error schedules no second retry
  assert.equal(s.timers.size, 1);
  s.fire();
  assert.equal(s.streams, 1);
});

const notice = (kind: Notice["kind"], text: string): Notice => ({ session: "s1", agent: "claude", kind, title: "Login work", text });

test("a notification names the session, the agent, and what happened", () => {
  assert.deepEqual(noticeText(notice("finished", "\n## **Done**: tests pass\nMore")), { title: "Login work", body: "Claude finished: Done: tests pass" });
  assert.equal(noticeText(notice("question", "Which color?")).body, "Claude asks a question: Which color?");
  assert.equal(noticeText({ ...notice("failed", ""), agent: "codex" }).body, "Codex could not finish");
  assert.equal(noticeText(notice("finished", "x".repeat(300))).body.length, 160);
});

test("no notification for what the focused window shows", () => {
  const n = notice("finished", "");
  assert.equal(showsNotice(n, "s1"), false);
  assert.equal(showsNotice(n, QUEUE), false);
  assert.equal(showsNotice(n, "s2"), true);
  assert.equal(showsNotice(n, null), true);
});
