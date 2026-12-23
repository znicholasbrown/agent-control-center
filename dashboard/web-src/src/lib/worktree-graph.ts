// A goal's worktrees as the branch graph draws them (spec 7): one graph per
// repo, with the merged branches apart and the rest in PR stacks. Pure, so the
// unit tests run it in node (tests/web-worktree.test.ts).
import type { PullRequest, Worktree } from "./types.ts"
import { orderWorktrees, STAGES, stageOf, type Stage } from "./worktree-stage.ts"

export type Node = { worktree: Worktree; pr: PullRequest | null; stage: Stage; draft: boolean }
/** Bottom first: each node's PR targets the branch of the node below it. */
export type Stack = { nodes: Node[] }
export type RepoGraph = { repo: string; merged: Node[]; stacks: Stack[]; counts: Record<Stage, number> }

function toNode(worktree: Worktree): Node {
  const pr = worktree.pr && !worktree.pr.stale ? worktree.pr : null
  return { worktree, pr, stage: stageOf(worktree, pr), draft: pr?.state === "OPEN" && pr.isDraft }
}

/**
 * The node a stack leads with: its first node in stage order (spec 8.2), so a
 * stack with review comments anywhere leads with them. A folded stack draws
 * this node, and the stacks sort by it.
 */
export const leadOf = (s: Stack): Node => orderWorktrees(s.nodes, (n) => n.stage)[0]

/**
 * The newest time of the nodes' activity and head commits, compared as times:
 * `last_activity` is UTC, but a commit date keeps the committer's offset, so
 * the strings do not sort as text. Null when none is known.
 */
export function newestAt(nodes: Node[]): string | null {
  let best: string | null = null
  for (const d of nodes.flatMap((n) => [n.worktree.last_activity, n.worktree.head?.date])) {
    if (d && !Number.isNaN(Date.parse(d)) && (best === null || Date.parse(d) > Date.parse(best))) best = d
  }
  return best
}

/**
 * The stacks of one repo's nodes that are not merged, in the stage order of
 * their lead node (leadOf), ties in the order of their top node. A stack is one line of branches: when two PRs target the same
 * branch, the first in stage order continues the stack and the other starts its
 * own. The main checkout is the trunk, so no PR stacks on it.
 */
function stacksOf(nodes: Node[]): Stack[] {
  const branches = new Map(nodes.flatMap((n) => (n.worktree.branch && !n.worktree.is_main ? [[n.worktree.branch, n]] : [])))
  const above = new Map<Node, Node>()
  const linked = new Set<Node>()
  for (const n of orderWorktrees(nodes, (x) => x.stage)) {
    const below = n.pr ? branches.get(n.pr.baseRefName) : undefined
    if (!below || below === n || above.has(below)) continue
    above.set(below, n)
    linked.add(n)
  }
  const placed = new Set<Node>()
  const stacks: Stack[] = []
  // Bottoms first. What is left then is a loop of PRs that target each other.
  for (const start of [...nodes.filter((n) => !linked.has(n)), ...nodes]) {
    const chain: Node[] = []
    for (let n: Node | undefined = start; n && !placed.has(n); n = above.get(n)) {
      chain.push(n)
      placed.add(n)
    }
    if (chain.length) stacks.push({ nodes: chain })
  }
  const top = (s: Stack) => s.nodes[s.nodes.length - 1]
  stacks.sort((a, b) => nodes.indexOf(top(a)) - nodes.indexOf(top(b)))
  return orderWorktrees(stacks, (s) => leadOf(s).stage)
}

/**
 * The graphs of the worktrees named by `ids`, repos in the order of their first
 * stage (spec 8.2), then by name. Each worktree carries its own PR (`w.pr`, as
 * the session card reads it).
 */
export function goalGraph(ids: string[], worktrees: Worktree[]): RepoGraph[] {
  const byId = new Map(worktrees.map((w) => [w.id, w]))
  const repos = new Map<string, Node[]>()
  for (const id of new Set(ids)) {
    const w = byId.get(id)
    if (w) repos.set(w.repo, [...(repos.get(w.repo) ?? []), toNode(w)])
  }
  const first = (g: RepoGraph) => STAGES.findIndex((s) => g.counts[s] > 0)
  return [...repos].map(([repo, nodes]) => {
    const counts = Object.fromEntries(STAGES.map((s) => [s, nodes.filter((n) => n.stage === s).length])) as Record<Stage, number>
    return {
      repo,
      merged: nodes.filter((n) => n.stage === "merged"),
      stacks: stacksOf(nodes.filter((n) => n.stage !== "merged")),
      counts,
    }
  }).sort((a, b) => first(a) - first(b) || a.repo.localeCompare(b.repo))
}
