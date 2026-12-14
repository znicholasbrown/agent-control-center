<script setup lang="ts">
// A session that waits on you or works, as a card. Waiting: the ask is the
// headline (bell), what the session is doing sits under it. Working: what it
// is doing is the headline, your last message under it, and a ring and a
// light on the top edge move while it works. Icons stand for the words, with
// the words in tooltips. Idle, lost, and ended sessions stay rows (SessionRow).
// Clicking the card opens the details panel: the headline is a link whose
// ::after covers the card, as in ListRow.
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { Bell, Hourglass, MessageSquare } from "@lucide/vue"
import IconTip from "./IconTip.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import RowMenu from "./RowMenu.vue"
import WorkingRing from "./WorkingRing.vue"
import { ago, since, typed } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { isWaiting, sessionNeeds, sessionTitle } from "@/lib/sessions"
import { flashOf, isPending } from "@/lib/feedback"
import { itemTo, open, ui } from "@/lib/ui"
import { tasks } from "@/lib/store"
import { copy, removeSessions } from "@/lib/actions"
import type { Session } from "@/lib/types"

// desk: an entry inside a project desk (ProjectDesk): no border or project
// line of its own (the desk header names the project), more room, a larger headline.
const props = defineProps<{ session: Session; desk?: boolean }>()
const s = computed(() => props.session)
const waiting = computed(() => isWaiting(s.value))
const title = computed(() => sessionTitle(s.value))
const needs = computed(() => sessionNeeds(s.value))
const prompt = computed(() => typed(s.value.last_prompt))
const task = computed(() => tasks.value.find((t) => t.task && t.sessions.includes(s.value.id)))
const selected = computed(() => ui.selected?.kind === "session" && ui.selected?.id === s.value.id)
const busy = computed(() => isPending(`session:${s.value.id}`))
const flashN = computed(() => flashOf(`session:${s.value.id}`))
// Ticks every second; only working cards read it, so only they redraw.
const clock = useSecondClock()
const menu = computed(() => [
  { label: "Open details", run: () => open("session", s.value.id) },
  ...(task.value ? [{ label: "Open task", run: () => open("task", task.value!.id) }] : []),
  ...(s.value.resume ? [{ label: "Copy resume command", run: () => copy(s.value.resume!) }] : []),
  ...(s.value.state !== "working" ? [{ label: "Remove session", danger: true, run: () => removeSessions([s.value]) }] : []),
])
</script>

<template>
  <article class="group/row relative flex flex-col gap-3 overflow-hidden text-sm transition-opacity"
    :class="[desk ? ['border-t px-5 py-5 first:border-t-0', waiting ? 'bg-state-cleanup/5 hover:bg-state-cleanup/10' : 'hover:bg-muted/40']
      : ['rounded-lg border bg-card p-4 hover:bg-muted/40', !waiting && 'border-state-active-foreground/30'],
      selected && 'bg-muted ring-2 ring-ring/40', busy && 'opacity-60']" :aria-busy="busy || undefined">
    <span v-if="flashN" :key="flashN" class="changed-flash pointer-events-none absolute inset-0" aria-hidden="true" />
    <span v-if="!waiting" class="working-edge" aria-hidden="true" />

    <div v-if="!desk" class="flex min-h-7 items-center justify-between gap-3 text-xs text-muted-foreground">
      <span class="relative z-10 min-w-0 truncate">
        <ProjectLink v-if="s.project" :slug="s.project" />
        <RefBadge v-else size="sm">{{ s.cwd }}</RefBadge>
      </span>
      <div class="relative z-10 -my-1 -mr-1.5 shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
        <RowMenu :label="`More actions for session ${s.id.slice(0, 8)}`" :items="menu" />
      </div>
    </div>
    <div v-else class="absolute top-3.5 right-3 z-10 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
      <RowMenu :label="`More actions for session ${s.id.slice(0, 8)}`" :items="menu" />
    </div>

    <div class="flex items-start gap-2.5" :class="desk && 'pr-8'">
      <IconTip v-if="waiting" :icon="Bell" label="Needs you" icon-class="size-4 text-state-cleanup-foreground" class="relative z-10 mt-0.5 shrink-0" />
      <IconTip v-else-if="desk" :icon="WorkingRing" label="Working" icon-class="size-4" class="relative z-10 mt-0.5 shrink-0" />
      <RouterLink :to="itemTo('session', s.id)" data-row-open
        :class="desk ? 'text-base' : 'text-[15px]'" class="line-clamp-3 leading-snug font-semibold outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        :aria-current="selected ? 'true' : undefined">
        {{ waiting ? needs ?? title : title }}
      </RouterLink>
    </div>

    <p v-if="waiting && needs" class="line-clamp-2 pl-6.5 leading-relaxed text-muted-foreground">{{ title }}</p>
    <p v-else-if="!waiting && prompt" class="flex items-start gap-2 leading-relaxed text-muted-foreground" :class="desk && 'pl-6.5'">
      <IconTip :icon="MessageSquare" label="Your last message" icon-class="size-3.5" class="relative z-10 mt-1 shrink-0" />
      <span class="line-clamp-2">{{ prompt }}</span>
    </p>

    <!-- When the ask came (waiting), or how long the current turn has run (working). -->
    <div class="mt-auto flex min-w-0 items-center gap-3 text-xs text-muted-foreground" :class="(waiting || desk) && 'pl-6.5'">
      <IconTip v-if="waiting" :icon="Hourglass" :label="`Waiting for ${since(s.last_activity)}`" icon-class="size-3.5 text-state-cleanup-foreground"
        class="relative z-10 shrink-0 whitespace-nowrap">{{ ago(s.last_activity) }}</IconTip>
      <IconTip v-else-if="s.turn_started" :icon="WorkingRing" :label="`This turn has run for ${since(s.turn_started)}`" icon-class="size-3.5"
        class="relative z-10 shrink-0 font-medium whitespace-nowrap tabular-nums text-state-active-foreground">{{ elapsed(s.turn_started, clock) }}</IconTip>
      <!-- Records from before the hook kept turn_started: the last update instead. -->
      <IconTip v-else :icon="WorkingRing" :label="`Working, last update ${ago(s.last_activity)}`" icon-class="size-3.5"
        class="relative z-10 shrink-0 font-medium whitespace-nowrap text-state-active-foreground">{{ ago(s.last_activity) }}</IconTip>
      <RefBadge v-if="task" size="sm" class="relative z-10 min-w-0" :to="itemTo('task', task.id)">{{ task.task }}</RefBadge>
      <RefBadge v-else-if="s.worktree_id" size="sm" class="relative z-10 min-w-0" :to="itemTo('worktree', s.worktree_id)">{{ s.worktree_id.split("/").slice(1).join("/") }}</RefBadge>
    </div>
  </article>
</template>
