// Unit tests for the worktree stages (dashboard/web-src/src/lib/worktree-stage.ts).
// Run: tests/web-worktree.test.sh (node --test tests/web-worktree.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { orderWorktrees, stageOf, type Stage } from "../dashboard/web-src/src/lib/worktree-stage.ts";
import { stageWords } from "../dashboard/web-src/src/lib/format.ts";
import type { MergeState, PullRequest, Worktree } from "../dashboard/web-src/src/lib/types.ts";

const w = (o: Partial<Worktree> & { m?: MergeState } = {}): Worktree => ({ id: "w", project: "p", repo: "r", name: "n", path: "/x",
  rel: "x", is_main: false, branch: "b", missing: false, dirty: 0, untracked: 0, local_only: 0, goal_id: null, goal_status: null,
  last_activity: null, merge: o.m ? { state: o.m, label: "" } : undefined, ...o });
const pr = (state: PullRequest["state"], unanswered: number | null = 0): PullRequest => ({ number: 7, title: "t", state,
  baseRefName: "main", url: "https://x", isDraft: false, mergedAt: null, reviewDecision: null, unanswered, headRefOid: "a", mergeCommit: null });

test("stageOf: an open PR with comments without a reply is comments", () => {
  assert.equal(stageOf(w({ m: "open" }), pr("OPEN", 2)), "comments");
});
test("stageOf: local work wins over the merge state", () => {
  assert.equal(stageOf(w({ m: "merged", local_only: 1 }), pr("MERGED")), "local");
  assert.equal(stageOf(w({ m: "open", dirty: 3 }), pr("OPEN")), "local");
  assert.equal(stageOf(w({ m: "local", local_only: 2 }), null), "local");
});
test("stageOf: clean worktrees map their merge state", () => {
  assert.equal(stageOf(w({ m: "pushed" }), null), "pushed");
  assert.equal(stageOf(w({ m: "open" }), pr("OPEN")), "open");
  assert.equal(stageOf(w({ m: "closed" }), pr("CLOSED")), "closed");
  assert.equal(stageOf(w({ m: "merged" }), pr("MERGED")), "merged");
});
test("stageOf: an unknown count of comments, or a missing one, reads as none", () => {
  assert.equal(stageOf(w({ m: "open" }), pr("OPEN", null)), "open");
  const cached = { ...pr("OPEN"), unanswered: undefined } as unknown as PullRequest;
  assert.equal(stageOf(w({ m: "open" }), cached), "open");
});
test("orderWorktrees puts the stages in order and keeps ties stable", () => {
  const items: Stage[] = ["merged", "open", "comments", "local", "closed", "pushed"];
  assert.deepEqual(orderWorktrees(items, (s) => s), ["comments", "local", "pushed", "open", "closed", "merged"]);
  const tied = [{ id: 1, s: "open" as Stage }, { id: 2, s: "local" as Stage }, { id: 3, s: "open" as Stage }];
  assert.deepEqual(orderWorktrees(tied, (t) => t.s).map((t) => t.id), [2, 1, 3]);
});

test("stageOf: a stale merged PR (an earlier use of the branch name) does not make the worktree merged", () => {
  const stale = { ...pr("MERGED"), stale: true };
  assert.equal(stageOf(w({ m: "pushed" }), stale), "pushed");
  assert.equal(stageOf(w({ m: "local", local_only: 1 }), stale), "local");
});
test("stageOf: merge states outside the five steps", () => {
  assert.equal(stageOf(w({ m: "fresh" }), null), "local");
  assert.equal(stageOf(w({ m: "missing", missing: true }), null), "local");
  assert.equal(stageOf(w({ m: "unknown" }), null), "local");
  assert.equal(stageOf(w({ m: "gone" }), null), "pushed");
  assert.equal(stageOf(w({ m: "merged-elsewhere" }), null), "merged");
  assert.equal(stageOf(w({ m: "trunk" }), null), "merged");
});
test("stageWords: the app's words for every merge state", () => {
  const words = (o: Parameters<typeof w>[0]) => stageWords(w(o));
  assert.equal(words({ m: "fresh" }), "No commits yet");
  assert.equal(words({ m: "missing", missing: true }), "Folder is missing");
  assert.equal(words({ m: "unknown" }), "Unknown");
  assert.equal(words({ m: "gone" }), "Remote branch deleted");
  assert.equal(words({ m: "merged-elsewhere" }), "Merged into another branch");
  assert.equal(words({ merge: { state: "trunk", label: "Reference checkout of main" } }), "Reference checkout of main");
  assert.equal(words({ m: "local", local_only: 2 }), "Not pushed");
  assert.equal(words({ m: "pushed" }), "Pushed, no PR");
  assert.equal(words({ m: "pushed", local_only: 2 }), "Pushed, 2 commits not pushed");
  assert.equal(words({ m: "open", pr: pr("OPEN") }), "PR open");
  assert.equal(words({ m: "closed" }), "PR closed");
  assert.equal(words({ m: "merged", released: { state: "no-releases" } }), "Merged");
  assert.equal(words({ m: "merged", released: { state: "no-releases" }, local_only: 1 }), "Merged, 1 commit not pushed");
  assert.equal(words({ m: "open", dirty: 3 }), "Has changes");
});
