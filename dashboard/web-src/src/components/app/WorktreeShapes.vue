<script setup lang="ts">
// The worktrees a session wrote to, as one shape per worktree in stage order
// (lib/worktree-stage.ts, spec 8.1 and 8.2): up to `max` shapes, then "+N",
// then the count of review comments without a reply. Hover or focus opens a
// light popover with each worktree's repo and branch, its stage in words,
// and its PR number. Shapes follow the goal view's node shapes (spec 7).
import { computed } from "vue"
import { MessageSquare } from "@lucide/vue"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import IconTip from "./IconTip.vue"
import { plural, stageWords } from "@/lib/format"
import { repoOf, worktreeById } from "@/lib/store"
import { orderWorktrees, stageOf, type Stage } from "@/lib/worktree-stage"
import type { Worktree } from "@/lib/types"

// HoverCard renders no element of its own, so classes go on the trigger.
defineOptions({ inheritAttrs: false })
const props = defineProps<{ ids: string[]; max: number }>()

const SHAPE: Record<Stage, string> = {
  comments: "bg-track-pr outline-2 outline-offset-1 outline-state-cleanup",
  local: "border-[1.5px] border-dashed border-track-empty",
  pushed: "border-2 border-track-pushed",
  open: "bg-track-pr",
  closed: "border-2 border-dashed border-state-cleanup",
  merged: "bg-track-merged",
}

const rows = computed(() => orderWorktrees(
  props.ids.map((id) => worktreeById.value.get(id)).filter((w): w is Worktree => !!w)
    .map((w) => ({ w, stage: stageOf(w, w.pr ?? null), unanswered: w.pr?.state === "OPEN" ? w.pr.unanswered ?? 0 : 0 })),
  (r) => r.stage,
).map((r) => ({ ...r, words: stageWords(r.w, repoOf(r.w)), pr: r.w.pr && !r.w.pr.stale ? r.w.pr.number : null })))
const shown = computed(() => rows.value.slice(0, props.max))
const more = computed(() => rows.value.length - shown.value.length)
const unanswered = computed(() => rows.value.reduce((n, r) => n + r.unanswered, 0))
const commentsLabel = (n: number) => `${plural(n, "review comment")} without a reply`
const totalLabel = (n: number) => `Review comments without a reply: ${n}`
const label = computed(() => rows.value
  .map((r) => `${r.w.repo} ${r.w.branch ?? r.w.name}: ${r.words}${r.pr ? ` #${r.pr}` : ""}`).join("; "))
</script>

<template>
  <HoverCard v-if="rows.length" :open-delay="250" :close-delay="80">
    <HoverCardTrigger as-child>
      <span v-bind="$attrs" tabindex="0" role="img" :aria-label="label + (unanswered ? `; ${totalLabel(unanswered)}` : '')"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span v-for="r in shown" :key="r.w.id" class="size-2.5 shrink-0 rounded-full" :class="SHAPE[r.stage]" aria-hidden="true" />
        <span v-if="more > 0" class="text-xs text-muted-foreground tabular-nums" aria-hidden="true">+{{ more }}</span>
        <IconTip v-if="unanswered > 0" :icon="MessageSquare" :label="totalLabel(unanswered)" :focusable="false"
          class="ml-0.5 gap-0.5 text-xs font-medium text-state-cleanup-foreground tabular-nums">{{ unanswered }}</IconTip>
      </span>
    </HoverCardTrigger>
    <HoverCardContent class="w-auto max-w-md p-2" side="bottom" align="end">
      <ul class="flex flex-col gap-0.5 text-xs">
        <li v-for="r in rows" :key="r.w.id" class="flex min-w-0 items-center gap-2 rounded-sm px-1.5 py-1">
          <span class="size-2.5 shrink-0 rounded-full" :class="SHAPE[r.stage]" aria-hidden="true" />
          <span class="shrink-0 font-semibold">{{ r.w.repo }}</span>
          <span class="min-w-0 truncate font-mono">{{ r.w.branch ?? r.w.name }}</span>
          <span class="ml-auto shrink-0 pl-3 text-muted-foreground">{{ r.words }}</span>
          <span v-if="r.pr" class="shrink-0 font-mono text-muted-foreground">#{{ r.pr }}</span>
          <IconTip v-if="r.unanswered" :icon="MessageSquare" :label="commentsLabel(r.unanswered)" :focusable="false"
            class="shrink-0 gap-0.5 font-medium text-state-cleanup-foreground tabular-nums">{{ r.unanswered }}</IconTip>
        </li>
      </ul>
    </HoverCardContent>
  </HoverCard>
</template>
