<script setup lang="ts">
// A session that waits on you or works, as an entry in a project's desk on
// Home (ProjectDesk). Waiting: the ask is the headline (bell), what the
// session is doing sits under it. Working: what it is doing is the headline,
// your last message under it, and a ring and a light on the top edge move
// while it works. Icons stand for the words, with the words in tooltips.
// Archive is always in view. Clicking the card opens the session: the headline
// is a link whose ::after covers the card, as in ListRow.
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { Bell, Hourglass, MessageSquare } from "@lucide/vue"
import ArchiveButton from "./ArchiveButton.vue"
import IconTip from "./IconTip.vue"
import RefBadge from "./RefBadge.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import WorkingRing from "./WorkingRing.vue"
import { ago, since, typed } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { goalsOf } from "@/lib/goal-state"
import { ACTION_ICON } from "@/lib/icons"
import { isWaiting } from "@/lib/sessions"
import { leadRow, needsOf } from "@/lib/session-rows"
import { removeSessions } from "@/lib/session-tabs"
import { flashOf, isPending } from "@/lib/feedback"
import { itemTo, open, sessionTo } from "@/lib/ui"
import { copy } from "@/lib/actions"
import type { Session } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const s = computed(() => props.session)
const row = computed(() => leadRow(s.value))
const waiting = computed(() => isWaiting(s.value))
const needs = computed(() => needsOf(s.value))
const prompt = computed(() => typed(row.value?.last_prompt))
const goal = computed(() => goalsOf(s.value)[0])
const worktree = computed(() => row.value?.worktree_id)
const busy = computed(() => isPending(`session:${s.value.id}`))
const flashN = computed(() => flashOf(`session:${s.value.id}`))
// Ticks every second; only working cards read it, so only they redraw.
const clock = useSecondClock()
const menu = computed<MenuItem[]>(() => [
  ...(goal.value ? [{ label: "Open goal", icon: ACTION_ICON.goal, run: () => open("goal", goal.value!) }] : []),
  ...(s.value.resume ? [{ label: "Copy resume command", icon: ACTION_ICON.copy, run: () => void copy(s.value.resume!) }] : []),
  ...(waiting.value ? [{ label: "Delete session", icon: ACTION_ICON.remove, danger: true, run: () => void removeSessions([s.value.id]) }] : []),
])
</script>

<template>
  <article class="group/row relative flex flex-col gap-3 overflow-hidden border-t px-5 py-5 text-sm transition-opacity first:border-t-0"
    :class="[waiting ? 'bg-state-cleanup/5 hover:bg-state-cleanup/10' : 'hover:bg-muted/40', busy && 'opacity-60']" :aria-busy="busy || undefined">
    <span v-if="flashN" :key="flashN" class="changed-flash pointer-events-none absolute inset-0" aria-hidden="true" />
    <span v-if="!waiting" class="working-edge" aria-hidden="true" />

    <div class="absolute top-3.5 right-3 z-10 flex items-center">
      <div v-if="menu.length" class="opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
        <RowMenu :label="`More actions for ${s.title}`" :items="menu" />
      </div>
      <ArchiveButton :id="s.id" :title="s.title" :archived="s.archived" />
    </div>

    <div class="flex items-start gap-2.5 pr-16">
      <IconTip v-if="waiting" :icon="Bell" label="Needs you" icon-class="size-4 text-state-cleanup-foreground" class="relative z-10 mt-0.5 shrink-0" />
      <IconTip v-else :icon="WorkingRing" label="Working" icon-class="size-4" class="relative z-10 mt-0.5 shrink-0" />
      <RouterLink :to="sessionTo(s.id)" data-row-open
        class="line-clamp-3 text-base leading-snug font-semibold outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
        {{ waiting ? needs ?? s.title : s.title }}
      </RouterLink>
    </div>

    <p v-if="waiting && needs" class="line-clamp-2 pl-6.5 leading-relaxed text-muted-foreground">{{ s.title }}</p>
    <p v-else-if="!waiting && prompt" class="flex items-start gap-2 pl-6.5 leading-relaxed text-muted-foreground">
      <IconTip :icon="MessageSquare" label="Your last message" icon-class="size-3.5" class="relative z-10 mt-1 shrink-0" />
      <span class="line-clamp-2">{{ prompt }}</span>
    </p>

    <!-- When the ask came (waiting), or how long the current turn has run (working). -->
    <div class="mt-auto flex min-w-0 items-center gap-3 pl-6.5 text-xs text-muted-foreground">
      <IconTip v-if="waiting" :icon="Hourglass" :label="`Waiting for ${since(s.last_at)}`" icon-class="size-3.5 text-state-cleanup-foreground"
        class="relative z-10 shrink-0 whitespace-nowrap">{{ ago(s.last_at) }}</IconTip>
      <IconTip v-else-if="row?.turn_started" :icon="WorkingRing" :label="`This turn has run for ${since(row.turn_started)}`" icon-class="size-3.5"
        class="relative z-10 shrink-0 font-medium whitespace-nowrap tabular-nums text-state-active-foreground">{{ elapsed(row.turn_started, clock) }}</IconTip>
      <!-- Records from before the hook kept turn_started: the last update instead. -->
      <IconTip v-else :icon="WorkingRing" :label="`Working, last update ${ago(s.last_at)}`" icon-class="size-3.5"
        class="relative z-10 shrink-0 font-medium whitespace-nowrap text-state-active-foreground">{{ ago(s.last_at) }}</IconTip>
      <RefBadge v-if="goal" size="sm" class="relative z-10 min-w-0" :to="itemTo('goal', goal)">{{ goal.split("/")[1] }}</RefBadge>
      <RefBadge v-else-if="worktree" size="sm" class="relative z-10 min-w-0" :to="itemTo('worktree', worktree)">{{ worktree.split("/").slice(1).join("/") }}</RefBadge>
      <RefBadge v-else-if="!s.project && row" size="sm" class="relative z-10 min-w-0">{{ row.cwd }}</RefBadge>
    </div>
  </article>
</template>
