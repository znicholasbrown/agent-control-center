<script setup lang="ts">
// A goal's worktrees as one branch graph per repo (spec 7, boards X3 and Y1
// to Y3). The repo line names the repo and counts its worktrees by stage.
// Under it, the left line is the repo's default branch. Each stack
// (lib/worktree-graph.ts, bottom first) or lone branch branches off it, in
// spec 8.2 order, with a line that joins the nodes of a stack; merged branches
// sit on it at the bottom. A stack whose bottom PR targets another branch
// names that branch instead. Repos and stacks fold; a folded stack draws its
// lead node. Rows show facts a node cannot (files, commits not pushed, release
// tag) and the review marks; hover on a node or branch shows the stage in
// words.
// No links to sessions.
import { computed, ref } from "vue"
import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, MessageSquare } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import RefBadge from "./RefBadge.vue"
import StageNode from "./StageNode.vue"
import { ago, localParts, plural, reviewWords, safeUrl, stageWords } from "@/lib/format"
import { repoOf, worktrees } from "@/lib/store"
import { goalGraph, leadOf, newestAt, type Node, type RepoGraph } from "@/lib/worktree-graph"
import { STAGES } from "@/lib/worktree-stage"

const props = defineProps<{ ids: string[] }>()
const graphs = computed(() => goalGraph(props.ids, worktrees.value))

/** Folded repos (by name) and stacks (by the id of their bottom worktree). Everything starts open. */
const folded = ref(new Set<string>())
const isOpen = (key: string) => !folded.value.has(key)
function toggle(key: string) {
  const s = new Set(folded.value)
  if (!s.delete(key)) s.add(key)
  folded.value = s
}

type Row = {
  key: string
  /** One node, or the whole stack when it is folded (the top node is last). */
  nodes: Node[]
  onMain: boolean
  /** The stack's line goes on above or below this row. */
  joinUp: boolean
  joinDown: boolean
  /** This row's branch starts at the default branch (an elbow from the left line). */
  fromMain: boolean
  /** The branch the PR targets, when it is not the default branch. */
  base: string | null
  /** The fold key, on the first row of a stack of two or more. */
  fold: string | null
}

const trunkOf = (g: RepoGraph) => {
  const w = [...g.merged, ...g.stacks.flatMap((s) => s.nodes)][0]?.worktree
  return (w && repoOf(w)?.default_branch) || w?.trunk?.ref || null
}

function rowsOf(g: RepoGraph): Row[] {
  const trunk = trunkOf(g)
  const rows: Row[] = []
  for (const s of g.stacks) {
    const bottom = s.nodes[0]
    const target = bottom.pr?.baseRefName ?? null
    const fromMain = !target || target === trunk
    const base = fromMain ? null : target
    const fold = s.nodes.length > 1 ? bottom.worktree.id : null
    if (fold && !isOpen(fold)) {
      rows.push({ key: fold, nodes: s.nodes, onMain: false, joinUp: false, joinDown: false, fromMain, base, fold })
      continue
    }
    s.nodes.forEach((n, i) => rows.push({
      key: n.worktree.id, nodes: [n], onMain: false, joinUp: i > 0, joinDown: i < s.nodes.length - 1,
      fromMain: i === 0 && fromMain, base: i === 0 ? base : null, fold: i === 0 ? fold : null,
    }))
  }
  // Merged last (spec 8.2): on the left line, at the bottom of the repo.
  for (const n of g.merged) rows.push({ key: n.worktree.id, nodes: [n], onMain: true, joinUp: false, joinDown: false, fromMain: false, base: null, fold: null })
  return rows
}

/** The left line runs from the repo's first row down to the last row that sits on it or branches off it. */
const lastOnMain = (rows: Row[]) => rows.reduce((last, r, i) => (r.onMain || r.fromMain ? i : last), -1)

const top = (r: Row) => r.nodes[r.nodes.length - 1]
/** The node a row draws: a folded stack draws its lead node (its first stage in spec 8.2 order). */
const shown = (r: Row) => (r.nodes.length > 1 ? leadOf({ nodes: r.nodes }) : r.nodes[0])
const words = (n: Node) => stageWords(n.worktree, repoOf(n.worktree))
const branch = (n: Node) => n.worktree.branch ?? n.worktree.name
const prs = (r: Row) => r.nodes.flatMap((n) => (n.pr ? [n.pr] : []))
const unanswered = (r: Row) => r.nodes.reduce((k, n) => k + (n.pr?.state === "OPEN" ? n.pr.unanswered ?? 0 : 0), 0)
const commentsLabel = (k: number) => `${plural(k, "review comment")} without a reply`

/** The approval mark: changes requested on any open PR wins, else approved when every open PR is approved. */
function approval(r: Row) {
  const open = prs(r).filter((p) => p.state === "OPEN")
  if (!open.length) return null
  const say = (p: (typeof open)[number]) => (r.nodes.length > 1 ? `#${p.number} ` : "") + reviewWords(p.reviewDecision)
  const label = open.filter((p) => p.reviewDecision).map(say).join(", ")
  const upper = label.charAt(0).toUpperCase() + label.slice(1)
  if (open.some((p) => p.reviewDecision === "CHANGES_REQUESTED")) return { icon: CircleAlert, label: upper, cls: "text-state-cleanup-foreground" }
  if (open.every((p) => p.reviewDecision === "APPROVED")) return { icon: CircleCheck, label: upper, cls: "text-track-released" }
  return null
}

/** One count per stage on the repo line, with the stage words of its worktrees in the tooltip. */
function counts(g: RepoGraph) {
  const nodes = [...g.merged, ...g.stacks.flatMap((s) => s.nodes)]
  return STAGES.filter((s) => g.counts[s] > 0).map((stage) => {
    // The stage words say nothing of review comments, so that count adds them (as the session card does).
    const said = [...new Set(nodes.filter((n) => n.stage === stage)
      .map((n) => (stage === "comments" ? `${words(n)}, ${commentsLabel(n.pr?.unanswered ?? 0)}` : words(n))))].join("; ")
    return { stage, n: g.counts[stage], label: `${said}: ${g.counts[stage]}` }
  })
}

const view = computed(() => graphs.value.map((g) => {
  const rows = rowsOf(g)
  return { g, rows, last: lastOnMain(rows), trunk: trunkOf(g), counts: counts(g) }
}))

const foldLabel = (open: boolean) => (open ? "Show less" : "Show more")
</script>

<template>
  <section v-if="view.length" class="mt-10" aria-labelledby="goal-worktrees">
    <h3 id="goal-worktrees" class="mb-3 text-xs font-medium text-muted-foreground">Worktrees</h3>
    <div class="flex flex-col gap-3">
      <section v-for="{ g, rows, last, trunk, counts: repoCounts } in view" :key="g.repo" class="rounded-xl border bg-card" :aria-label="g.repo">
        <div class="flex items-center gap-3 px-4 py-2.5">
          <h4 class="min-w-0 truncate text-sm font-semibold">{{ g.repo }}</h4>
          <ul class="flex flex-wrap items-center gap-3 text-xs tabular-nums">
            <li v-for="c in repoCounts" :key="c.stage">
              <Tooltip>
                <TooltipTrigger as-child>
                  <span tabindex="0" role="img" :aria-label="c.label"
                    class="inline-flex items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <StageNode :stage="c.stage" /><span aria-hidden="true">{{ c.n }}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{ c.label }}</TooltipContent>
              </Tooltip>
            </li>
          </ul>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="outline" size="icon-xs" class="ml-auto bg-background" :aria-expanded="isOpen(g.repo)"
                :aria-label="foldLabel(isOpen(g.repo))" @click="toggle(g.repo)">
                <component :is="isOpen(g.repo) ? ChevronUp : ChevronDown" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ foldLabel(isOpen(g.repo)) }}</TooltipContent>
          </Tooltip>
        </div>

        <ul v-if="isOpen(g.repo)" class="border-t px-4 py-2 text-sm">
          <!-- The default branch: the left line starts here. -->
          <li v-if="trunk" class="flex min-h-8 items-center">
            <span class="relative w-10 shrink-0 self-stretch" aria-hidden="true">
              <span v-if="last >= 0" class="absolute top-1/2 bottom-0 left-[6px] w-0.5 bg-foreground/25" />
              <span class="absolute top-1/2 left-[2px] h-0.5 w-2.5 -translate-y-1/2 bg-foreground/25" />
            </span>
            <RefBadge>{{ trunk }}</RefBadge>
          </li>
          <li v-for="(r, i) in rows" :key="r.key" class="flex min-h-9 items-center gap-3" :data-graph-row="r.key">
            <!-- The tooltip opens from the node and branch name only; the row's empty space takes none. -->
            <span class="flex min-w-0 flex-1 self-stretch">
              <Tooltip>
                <TooltipTrigger as-child>
                  <span tabindex="0" class="flex min-w-0 items-center self-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span class="relative w-10 shrink-0 self-stretch" aria-hidden="true">
                      <!-- The left line, above and below this row's middle. -->
                      <span v-if="i <= last" class="absolute top-0 left-[6px] h-1/2 w-0.5 bg-foreground/25" />
                      <span v-if="i < last" class="absolute top-1/2 bottom-0 left-[6px] w-0.5 bg-foreground/25" />
                      <!-- The stack's line, and the elbow from the left line. -->
                      <span v-if="r.joinUp" class="absolute top-0 left-[26px] h-1/2 w-0.5 bg-foreground/25" />
                      <span v-if="r.joinDown" class="absolute top-1/2 bottom-0 left-[26px] w-0.5 bg-foreground/25" />
                      <span v-if="r.fromMain" class="absolute top-1/2 left-[6px] h-0.5 w-5 -translate-y-1/2 bg-foreground/25" />
                      <span class="absolute top-1/2 -translate-y-1/2" :class="r.onMain ? 'left-0' : 'left-5'">
                        <StageNode :stage="shown(r).stage" :draft="shown(r).draft" :stacked="r.nodes.length > 1" />
                      </span>
                    </span>
                    <span class="flex min-w-0 items-center gap-2">
                      <RefBadge>{{ branch(top(r)) }}</RefBadge>
                      <span v-if="r.base" class="flex min-w-0 shrink items-center gap-1 text-xs text-muted-foreground">into <RefBadge size="sm">{{ r.base }}</RefBadge></span>
                    </span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  <span v-if="r.nodes.length === 1">{{ words(r.nodes[0]) }}</span>
                  <span v-else class="flex flex-col gap-0.5">
                    <span v-for="n in [...r.nodes].reverse()" :key="n.worktree.id"><span class="font-mono">{{ branch(n) }}</span>: {{ words(n) }}</span>
                  </span>
                </TooltipContent>
              </Tooltip>
            </span>

            <span class="flex shrink-0 items-center gap-3 text-xs text-muted-foreground tabular-nums">
              <template v-if="r.nodes.length === 1">
                <span v-for="part in localParts(r.nodes[0].worktree)" :key="part">{{ part }}</span>
                <RefBadge v-if="r.nodes[0].worktree.released?.state === 'released' && r.nodes[0].worktree.released.tag" size="sm">{{ r.nodes[0].worktree.released.tag }}</RefBadge>
              </template>
              <IconTip v-if="unanswered(r)" :icon="MessageSquare" :label="commentsLabel(unanswered(r))"
                class="gap-0.5 font-medium text-state-cleanup-foreground">{{ unanswered(r) }}</IconTip>
              <IconTip v-if="approval(r)" :icon="approval(r)!.icon" :label="approval(r)!.label" :class="approval(r)!.cls" />
              <span v-if="prs(r).length" class="flex items-center gap-1.5 font-mono">
                <a v-for="p in prs(r)" :key="p.number" :href="safeUrl(p.url)" target="_blank" rel="noopener"
                  class="rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">#{{ p.number }}</a>
              </span>
            </span>
            <span class="w-20 shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">{{ newestAt(r.nodes) ? ago(newestAt(r.nodes)) : "" }}</span>
            <span class="flex w-6 shrink-0 justify-end">
              <Tooltip v-if="r.fold">
                <TooltipTrigger as-child>
                  <Button variant="outline" size="icon-xs" class="bg-background" :aria-expanded="isOpen(r.fold)"
                    :aria-label="foldLabel(isOpen(r.fold))" @click="toggle(r.fold)">
                    <component :is="isOpen(r.fold) ? ChevronUp : ChevronDown" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{{ foldLabel(isOpen(r.fold)) }}</TooltipContent>
              </Tooltip>
            </span>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>
