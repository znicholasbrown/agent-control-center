<script setup lang="ts">
// The details panel for a goal, worktree, or session. Every action for the
// item lives here. A goal's body is GoalDetail, shared with the goal page;
// the button beside Close opens that page (a link, so it can open in a new tab).
// The header and the close button stay in view. Drag the left edge to resize.
import RefBadge from "@/components/app/RefBadge.vue"
import ProjectLink from "@/components/app/ProjectLink.vue"
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import WorktreeFacts from "./WorktreeFacts.vue"
import AppLink from "./AppLink.vue"
import { BUCKET, SESSION, plain } from "@/lib/format"
import GoalDetail from "./GoalDetail.vue"
import SessionDetail from "./SessionDetail.vue"
import WorkingRing from "./WorkingRing.vue"
import { Maximize2 } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { RouterLink } from "vue-router"
import { sessions, goalById, worktreeById } from "@/lib/store"
import { findSession } from "@/lib/dispatch"
import { itemTo, releaseTo, goalTo, ui } from "@/lib/ui"
import { repoUrl, worktreeRepo } from "@/lib/links"
import { BUCKET_ICON, SESSION_ICON } from "@/lib/icons"
import type { Worktree } from "@/lib/types"
import { isWaiting, sessionTitle } from "@/lib/sessions"

const isOpen = computed({
  get: () => !!ui.selected,
  set: (v: boolean) => { if (!v) ui.selected = null },
})
const goal = computed(() => (ui.selected?.kind === "goal" ? goalById.value.get(ui.selected.id) : undefined))
const worktree = computed<Worktree | undefined>(() => {
  if (ui.selected?.kind === "worktree") return worktreeById.value.get(ui.selected.id)
  return goal.value?.worktree_id ? worktreeById.value.get(goal.value.worktree_id) : undefined
})
// findSession: a Codex dispatch's row id changes after its first turn; the dispatch id still finds it.
const session = computed(() => (ui.selected?.kind === "session" ? findSession(sessions.value, ui.selected.id) : undefined))
const repo = computed(() => (worktree.value ? worktreeRepo(worktree.value) : undefined))
const linkedGoal = computed(() => {
  if (worktree.value?.goal_id && ui.selected?.kind === "worktree") return goalById.value.get(worktree.value.goal_id)
  if (session.value) return [...goalById.value.values()].find((t) => t.sessions.includes(session.value!.id))
  return undefined
})

// The panel's width: dragged from its left edge, kept across visits.
const MIN_W = 560
const maxW = () => Math.round(window.innerWidth * 0.95)
const stored = Number(localStorage.getItem("acc.panelWidth"))
const width = ref(stored >= MIN_W ? stored : Math.round(Math.min(1200, Math.max(MIN_W, window.innerWidth * 0.7))))
function setWidth(px: number) {
  width.value = Math.round(Math.min(maxW(), Math.max(MIN_W, px)))
  localStorage.setItem("acc.panelWidth", String(width.value))
}
function startResize(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => setWidth(window.innerWidth - ev.clientX)
  const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up) }
  handle.addEventListener("pointermove", move)
  handle.addEventListener("pointerup", up)
}
</script>

<template>
  <Sheet v-model:open="isOpen">
    <SheetContent class="gap-0 overflow-hidden data-[side=right]:w-full data-[side=right]:sm:max-w-none"
      :style="{ width: `min(100vw, ${width}px)` }">
      <!-- Drag the left edge (or focus it and press the arrow keys) to resize. -->
      <div role="separator" aria-orientation="vertical" aria-label="Resize the panel" tabindex="0"
        :aria-valuenow="width" :aria-valuemin="MIN_W" :aria-valuemax="maxW()"
        class="group/resize absolute inset-y-0 -left-1 z-30 hidden w-2 cursor-col-resize outline-none sm:block"
        @pointerdown="startResize" @keydown.left.prevent="setWidth(width + 48)" @keydown.right.prevent="setWidth(width - 48)">
        <span class="absolute inset-y-0 left-[3px] w-0.5 bg-transparent transition-colors group-hover/resize:bg-ring group-focus-visible/resize:bg-ring" aria-hidden="true" />
      </div>
      <!-- Goal: the header stays; each column scrolls on its own. -->
      <template v-if="goal">
        <Tooltip v-if="goal.goal">
          <TooltipTrigger as-child>
            <Button as-child variant="ghost" size="icon-sm" class="absolute top-3 right-12 z-20">
              <RouterLink :to="goalTo(goal)" aria-label="Open as a page"><Maximize2 /></RouterLink>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open as a page</TooltipContent>
        </Tooltip>
        <SheetHeader class="border-b px-6 pt-6 pb-4 pr-24">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span class="inline-flex items-center gap-1.5"><component :is="BUCKET_ICON[goal.bucket]" class="size-3.5" aria-hidden="true" />{{ BUCKET[goal.bucket].label }}</span>
            <ProjectLink :slug="goal.project" />
            <RefBadge size="sm">{{ goal.goal ?? goal.id }}</RefBadge>
          </div>
          <SheetTitle class="line-clamp-2 text-lg leading-snug" :title="plain(goal.title)">{{ plain(goal.title) }}</SheetTitle>
          <SheetDescription class="sr-only">Goal details</SheetDescription>
        </SheetHeader>
        <GoalDetail :goal="goal" />
      </template>

      <!-- Worktree or session: one scrolling column -->
      <div v-else class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
      <!-- Worktree (alone, or as part of a goal) -->
      <template v-if="ui.selected?.kind === 'worktree' && worktree">
        <SheetHeader class="sticky top-0 z-10 border-b bg-popover px-6 pt-6 pb-4 pr-14">
          <div class="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <ProjectLink :slug="worktree.project" />
            <RefBadge size="sm" :to="repo?.release.tag ? releaseTo(repo.key) : undefined" :href="repo?.release.tag ? undefined : repoUrl(repo)">{{ worktree.repo }}</RefBadge>
          </div>
          <SheetTitle class="text-lg">{{ worktree.name }}</SheetTitle>
          <SheetDescription v-if="linkedGoal">
            Goal <AppLink :to="itemTo('goal', linkedGoal.id)" class="underline">{{ linkedGoal.goal }}</AppLink>
          </SheetDescription>
          <SheetDescription v-else-if="!worktree.is_main" class="text-state-cleanup-foreground">No goal</SheetDescription>
        </SheetHeader>
      </template>
      <WorktreeFacts v-if="worktree && ui.selected?.kind === 'worktree'" :worktree="worktree" show-sessions show-blocker class="px-6 pt-5 pb-8" />

      <!-- Session: the state, the project and goal, and the work as the title; the body is SessionDetail. -->
      <template v-if="session">
        <SheetHeader class="sticky top-0 z-10 border-b bg-popover px-6 pt-6 pb-4 pr-14">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span class="inline-flex items-center gap-1.5 font-medium"
              :class="isWaiting(session) ? 'text-foreground' : session.state === 'working' ? 'text-state-active-foreground' : ''">
              <WorkingRing v-if="session.state === 'working'" class="size-3.5" />
              <component :is="SESSION_ICON[session.state]" v-else class="size-3.5" :class="isWaiting(session) && 'text-state-cleanup-foreground'" aria-hidden="true" />
              {{ SESSION[session.state].label }}
            </span>
            <ProjectLink v-if="session.project" :slug="session.project" />
            <RefBadge v-if="linkedGoal" size="sm" :to="itemTo('goal', linkedGoal.id)">{{ linkedGoal.goal }}</RefBadge>
          </div>
          <SheetTitle class="line-clamp-2 text-lg leading-snug">{{ sessionTitle(session) }}</SheetTitle>
          <SheetDescription class="sr-only">Session details</SheetDescription>
        </SheetHeader>
        <SessionDetail :session="session" />
      </template>

      </div>
    </SheetContent>
  </Sheet>
</template>
