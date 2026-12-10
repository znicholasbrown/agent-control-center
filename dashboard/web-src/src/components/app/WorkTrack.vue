<script setup lang="ts">
// The five-step track: committed, pushed, PR open, merged, released.
// Hovering or focusing it, in a row or in the details panel, shows what each
// step means and where this worktree stands, so no page needs a permanent
// legend. The steps form (the task and worktree panels both use it, so they
// cannot drift apart) lists the steps top to bottom, each a link where one
// exists, and names each step by the state it shows.
import { computed } from "vue"
import { ChevronRight, CloudUpload, GitCommitHorizontal, GitMerge, GitPullRequest, Tag } from "@lucide/vue"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { STEPS, STEP_HELP, STEP_MARK, trackModel, type StepStyle } from "@/lib/format"
import { repoOf } from "@/lib/store"
import { RouterLink } from "vue-router"
import { branchUrl, commitUrl, worktreeRepo } from "@/lib/links"
import { releaseTo } from "@/lib/ui"
import { safeUrl } from "@/lib/format"
import type { Worktree } from "@/lib/types"

const props = withDefaults(defineProps<{ worktree: Worktree; size?: "sm" | "steps"; showLabel?: boolean }>(), {
  size: "sm",
  showLabel: false,
})
const model = computed(() => trackModel(props.worktree, repoOf(props.worktree)))
const SPECIAL: [StepStyle, number, string][] = [
  ["half", 3, "Merged into another branch"],
  ["draft", 2, "Draft PR"],
  ["bad", 2, "PR closed or branch deleted"],
  ["na", 4, "Repo has no releases"],
  ["unknown", 4, "Unknown"],
]

// The large form's caption for a step drawn in a special style.
const SPECIAL_NAME: Partial<Record<StepStyle, (i: number) => string>> = {
  half: () => "Merged into another branch",
  draft: () => "Draft PR",
  bad: (i) => (i === 1 ? "Remote branch deleted" : "PR closed"),
  na: () => "No releases",
  unknown: () => "Unknown",
}
// Shown with each step's name in the large and steps forms.
const STEP_ICON = [GitCommitHorizontal, CloudUpload, GitPullRequest, GitMerge, Tag]
// Where each reached step links: the commit, the branch, the PR, the merge
// commit (or the PR), and the repo's row on Releases.
const links = computed(() => {
  const w = props.worktree
  const r = worktreeRepo(w)
  const reached = (i: number) => model.value.steps[i] !== "off"
  const pr = w.pr ? safeUrl(w.pr.url) : undefined
  const out: ({ href?: string; to?: ReturnType<typeof releaseTo> } | null)[] = [
    reached(0) ? { href: commitUrl(r, w.head?.sha) } : null,
    reached(1) ? { href: branchUrl(r, w.branch) } : null,
    reached(2) ? { href: pr } : null,
    reached(3) ? { href: (w.pr?.mergeCommit && commitUrl(r, w.pr.mergeCommit)) || pr } : null,
    reached(4) && r?.release.tag ? { to: releaseTo(r.key) } : null,
  ]
  return out
})
// The step the summary belongs to: the last one reached or drawn specially.
const noteAt = computed(() => Math.max(0, model.value.steps.reduce((at, st, i) => (st !== "off" ? i : at), -1)))
const stepName = (i: number) => SPECIAL_NAME[model.value.steps[i]]?.(i) ?? STEPS[i]

function stepClass(style: StepStyle, i: number) {
  switch (style) {
    case "on": return STEP_MARK[i]
    case "half": return "bg-[linear-gradient(90deg,var(--track-merged)_50%,transparent_50%)] ring-1 ring-inset ring-track-merged"
    case "draft": return "outline-[1.5px] outline-dashed outline-track-pr -outline-offset-[1.5px]"
    case "bad": return "bg-track-bad"
    case "na": return "outline-1 outline-dotted outline-track-empty -outline-offset-1"
    case "unknown": return "bg-[repeating-linear-gradient(135deg,var(--track-empty)_0_1.5px,transparent_1.5px_4px)]"
    default: return "ring-1 ring-inset ring-track-empty"
  }
}
</script>

<template>
  <!-- Steps form, for the task and worktree panels: each step on its own line,
       a link where one exists, with the summary under the step it describes. -->
  <div v-if="size === 'steps'" role="group" :aria-label="`Progress: ${model.full}`">
    <ol class="flex flex-col">
      <li v-for="(_, i) in STEPS" :key="i" class="relative grid grid-cols-[0.875rem_minmax(0,1fr)] gap-x-2.5 pb-2.5 text-sm last:pb-0"
        :class="i < model.reached ? 'text-foreground' : 'text-muted-foreground'">
        <span v-if="i < STEPS.length - 1" class="absolute top-4 bottom-0 left-[0.375rem] w-0.5 bg-border" aria-hidden="true" />
        <span class="relative mt-1 size-3.5 rounded-full" :class="stepClass(model.steps[i], i)" aria-hidden="true" />
        <span class="grid min-w-0 grid-cols-[0.875rem_minmax(0,1fr)] gap-x-1.5">
          <component :is="STEP_ICON[i]" class="mt-[3px] size-3.5 shrink-0 opacity-70" aria-hidden="true" />
          <span class="min-w-0">
            <a v-if="links[i]?.href" :href="links[i]!.href" target="_blank" rel="noopener"
              class="underline-offset-4 hover:underline focus-visible:underline outline-none">{{ stepName(i) }}</a>
            <RouterLink v-else-if="links[i]?.to" :to="links[i]!.to!" class="underline-offset-4 hover:underline focus-visible:underline outline-none">{{ stepName(i) }}</RouterLink>
            <template v-else>{{ stepName(i) }}</template>
          </span>
          <!-- Lined up with the step's name, not its icon. -->
          <span v-if="i === noteAt" class="col-start-2 text-xs text-muted-foreground">{{ model.full }}</span>
        </span>
      </li>
    </ol>
  </div>
  <HoverCard v-else :open-delay="250" :close-delay="80">
    <HoverCardTrigger as-child>
      <!-- Compact form for rows: five circles joined by a line, like the
           drawer's steps laid out in a row. Hover or focus shows the words. -->
      <span tabindex="0" class="relative z-10 inline-flex min-w-0 items-center gap-2.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" role="img" :aria-label="`Progress: ${model.full}`">
        <span class="inline-flex shrink-0 items-center">
          <template v-for="(s, i) in model.steps" :key="i">
            <span v-if="i" class="h-0.5 w-2.5 bg-border" aria-hidden="true" />
            <span class="size-2.5 rounded-full" :class="stepClass(s, i)" />
          </template>
        </span>
        <span v-if="showLabel" class="truncate text-xs text-muted-foreground">{{ model.label }}</span>
      </span>
    </HoverCardTrigger>
    <HoverCardContent class="w-80 p-5" side="top" align="start">
      <p class="text-sm font-medium">{{ model.full }}</p>
      <span class="mt-1.5 inline-flex items-center" aria-hidden="true">
        <template v-for="(s, i) in model.steps" :key="i">
          <span v-if="i" class="h-0.5 w-2.5 bg-border" />
          <span class="size-2.5 rounded-full" :class="stepClass(s, i)" />
        </template>
      </span>
      <!-- The key is folded away: the card leads with where this work stands.
           Each swatch sits in a box one text line high, so it lines up with
           its label's first line even when the label wraps. -->
      <details class="group/key mt-3 border-t pt-2">
        <summary class="flex cursor-pointer list-none items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight class="size-3.5 transition-transform group-open/key:rotate-90" aria-hidden="true" />Key
        </summary>
        <ol class="mt-2 flex flex-col gap-1.5 text-xs leading-4">
          <li v-for="(name, i) in STEPS" :key="name" class="flex items-start gap-2">
            <span class="flex h-4 shrink-0 items-center"><span class="size-2.5 rounded-full" :class="stepClass('on', i)" /></span>
            <span><span class="font-medium">{{ name }}:</span> {{ STEP_HELP[i] }}</span>
          </li>
        </ol>
        <ul class="mt-3 flex flex-col gap-1.5 text-xs leading-4">
          <li v-for="[style, i, text] in SPECIAL" :key="text" class="flex items-start gap-2">
            <span class="flex h-4 shrink-0 items-center"><span class="size-2.5 rounded-full" :class="stepClass(style, i)" /></span>{{ text }}
          </li>
          <li class="flex items-start gap-2">
            <span class="flex h-4 shrink-0 items-center"><span class="size-2.5 rounded-full" :class="stepClass('off', 0)" /></span>Not reached
          </li>
        </ul>
      </details>
    </HoverCardContent>
  </HoverCard>
</template>
