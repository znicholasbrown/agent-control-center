// Unit tests for the worktree stages (dashboard/web-src/src/lib/worktree-stage.ts)
// and the worktree graph model (lib/worktree-graph.ts).
// Run: tests/web-worktree.test.sh (node --test tests/web-worktree.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { orderWorktrees, stageOf, type Stage } from "../dashboard/web-src/src/lib/worktree-stage.ts";
import { goalGraph, leadOf, newestAt, type RepoGraph } from "../dashboard/web-src/src/lib/worktree-graph.ts";
import { agoDate, stageWords } from "../dashboard/web-src/src/lib/format.ts";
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

/** A worktree of a branch; `base` gives it a PR into that branch. */
const node = (id: string, m: MergeState, base?: string, o: Partial<Worktree> = {}): Worktree => w({ id, branch: id, m,
  pr: base ? { ...pr(m === "merged" ? "MERGED" : m === "closed" ? "CLOSED" : "OPEN"), baseRefName: base } : undefined, ...o });
const graph = (ws: Worktree[]) => goalGraph(ws.map((x) => x.id), ws);
const stacks = (g: RepoGraph) => g.stacks.map((s) => s.nodes.map((n) => n.worktree.id));
const merged = (g: RepoGraph) => g.merged.map((n) => n.worktree.id);

test("goalGraph: repos in the order of their first stage, then by name", () => {
  const got = graph([node("a", "merged", undefined, { repo: "alpha" }), node("b", "open", "main", { repo: "zulu" }),
    node("c", "pushed", undefined, { repo: "mike" }), node("d", "open", "main", { repo: "bravo" })]);
  assert.deepEqual(got.map((g) => g.repo), ["mike", "bravo", "zulu", "alpha"]);
});
test("goalGraph: a stack of three branches is bottom first", () => {
  const [g] = graph([node("top", "open", "mid"), node("low", "open", "main"), node("mid", "open", "low")]);
  assert.deepEqual(stacks(g), [["low", "mid", "top"]]);
});
test("goalGraph: a merged middle branch splits the stack and moves to merged", () => {
  const [g] = graph([node("low", "open", "main"), node("mid", "merged", "low"), node("top", "open", "mid")]);
  assert.deepEqual(stacks(g), [["low"], ["top"]]);
  assert.deepEqual(merged(g), ["mid"]);
});
test("goalGraph: stacks in the order of their first stage (spec 8.2), ties by their top branch", () => {
  const [g] = graph([node("low", "open", "main"), node("top", "open", "low"), node("lone", "pushed"),
    node("base", "pushed"), node("late", "closed", "base")]);
  assert.deepEqual(stacks(g), [["lone"], ["base", "late"], ["low", "top"]]);
});
test("goalGraph: a stack with review comments anywhere leads with them, before local changes", () => {
  const comments = { ...pr("OPEN"), baseRefName: "main", unanswered: 2 };
  const [g] = graph([node("edit", "local"), node("low", "open", "main", { pr: comments }), node("top", "open", "low")]);
  assert.deepEqual(stacks(g), [["low", "top"], ["edit"]]);
  assert.equal(leadOf(g.stacks[0]).worktree.id, "low");
  assert.equal(leadOf(g.stacks[0]).stage, "comments");
});
test("goalGraph: a link stays in its repo", () => {
  const got = graph([node("low", "open", "main", { repo: "one" }), node("top", "open", "low", { repo: "two" })]);
  assert.deepEqual(got.map(stacks), [[["low"]], [["top"]]]);
});
test("goalGraph: two branches on one base: one continues the stack, the other stands alone", () => {
  const [g] = graph([node("low", "open", "main"), node("x", "open", "low"), node("y", "open", "low", { dirty: 1 })]);
  assert.deepEqual(stacks(g), [["low", "y"], ["x"]]);
});
test("goalGraph: branches that target each other appear once", () => {
  const [g] = graph([node("a", "open", "b"), node("b", "open", "a")]);
  assert.deepEqual(stacks(g), [["a", "b"]]);
});
test("goalGraph: the main checkout is not the bottom of a stack", () => {
  const [g] = graph([node("main", "trunk", undefined, { is_main: true, dirty: 1 }), node("top", "open", "main")]);
  assert.deepEqual(stacks(g), [["main"], ["top"]]);
});
test("goalGraph: counts every worktree by stage, merged included", () => {
  const [g] = graph([node("a", "open", "main"), node("b", "open", "main"), node("c", "pushed"), node("d", "merged", "main")]);
  assert.deepEqual(g.counts, { comments: 0, local: 0, pushed: 1, open: 2, closed: 0, merged: 1 });
});
test("goalGraph: only an open draft PR sets draft, and a stale PR does not count", () => {
  const draft = { ...pr("OPEN"), isDraft: true };
  const [g] = graph([node("a", "open", undefined, { pr: draft }), node("b", "closed", undefined, { pr: { ...draft, state: "CLOSED" } }),
    node("c", "pushed", undefined, { pr: { ...draft, baseRefName: "a", stale: true } })]);
  const by = new Map(g.stacks.flatMap((s) => s.nodes).map((n) => [n.worktree.id, n]));
  assert.deepEqual(["a", "b", "c"].map((id) => by.get(id)!.draft), [true, false, false]);
  assert.equal(by.get("c")!.pr, null);
  assert.equal(by.get("c")!.stage, "pushed");
  assert.equal(g.stacks.length, 3);
});
test("goalGraph: the ids pick the worktrees; an unknown id is skipped", () => {
  const got = goalGraph(["a", "gone", "a"], [node("a", "pushed"), node("b", "pushed")]);
  assert.deepEqual(got.map(stacks), [[["a"]]]);
});
test("newestAt: compares times, not text, across time offsets; null when none is known", () => {
  // 18:30+02:00 is 16:30 UTC, older than 17:00Z, though it sorts later as text.
  const a = w({ id: "a", last_activity: "2026-12-23T17:00:00Z", head: { sha: "x", subject: "s", date: "2026-12-23T18:30:00+02:00" } });
  const [g] = goalGraph(["a"], [a]);
  assert.equal(newestAt(g.stacks[0].nodes), "2026-12-23T17:00:00Z");
  const b = w({ id: "b", last_activity: null, head: { sha: "x", subject: "s", date: "2026-12-23T20:00:00+02:00" } });
  assert.equal(newestAt(goalGraph(["a", "b"], [a, b])[0].stacks.flatMap((s) => s.nodes)), "2026-12-23T20:00:00+02:00");
  const c = w({ id: "c", last_activity: null, head: undefined });
  assert.equal(newestAt(goalGraph(["c"], [c])[0].stacks[0].nodes), null);
});

test("agoDate: weeks, months, and years for an old message", () => {
  const now = Date.now(), at = (days: number) => new Date(now - days * 86400e3 - 1000).toISOString();
  assert.equal(agoDate(at(0), now), "just now");
  assert.equal(agoDate(at(1), now), "1 day ago");
  assert.equal(agoDate(at(6), now), "6 days ago");
  assert.equal(agoDate(at(7), now), "1 week ago");
  assert.equal(agoDate(at(14), now), "2 weeks ago");
  assert.equal(agoDate(at(45), now), "1 month ago");
  assert.equal(agoDate(at(800), now), "2 years ago");
});
