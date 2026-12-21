<script setup lang="ts">
// One project on Home: its sessions waiting on you, its working sessions, and
// its active goals, together. Asks and working sessions get room (SessionCard
// in its desk form); goals with no live session are compact rows with the
// five-step track. The header counts what waits and what works, with icons.
// The desk folds (kept per project in this browser), and a long goal list
// shows its first few with a "Show more" row.
import { computed, ref } from "vue"
import { RouterLink } from "vue-router"
import { Bell, ChevronRight, GitPullRequest, ListTodo } from "@lucide/vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import IconTip from "./IconTip.vue"
import ProjectLink from "./ProjectLink.vue"
import SessionCard from "./SessionCard.vue"
import ShowMoreRow from "./ShowMoreRow.vue"
import WorkTrack from "./WorkTrack.vue"
import WorkingRing from "./WorkingRing.vue"
import { ago, plain, plural } from "@/lib/format"
import { projectName, worktreesOf } from "@/lib/store"
import { itemTo, ui } from "@/lib/ui"
import type { Session, Goal } from "@/lib/types"

const props = defineProps<{ slug: string | null; asks: Session[]; working: Session[]; goals: Goal[]; folded: boolean }>()
const emit = defineEmits<{ fold: [folded: boolean] }>()

const SHOWN = 5
const allGoals = ref(false)
const shownGoals = computed(() => (allGoals.value || props.goals.length <= SHOWN + 1 ? props.goals : props.goals.slice(0, SHOWN)))
const name = computed(() => (props.slug ? projectName(props.slug) : "Outside projects"))
const prsOf = (t: Goal) => worktreesOf(t).flatMap((w) => (w.pr ? [w.pr] : []))
const selected = (t: Goal) => ui.selected?.kind === "goal" && ui.selected?.id === t.id
</script>

<template>
  <Collapsible :open="!folded" class="mb-5 break-inside-avoid" @update:open="(o: boolean) => emit('fold', !o)">
    <section class="overflow-hidden rounded-lg border bg-card text-sm" :aria-label="name">
      <header class="flex items-center gap-2.5 px-4 py-3" :class="!folded && 'border-b'">
        <CollapsibleTrigger class="-ml-1 grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="folded ? `Show ${name}` : `Fold ${name}`">
          <ChevronRight class="size-4 transition-transform" :class="!folded && 'rotate-90'" aria-hidden="true" />
        </CollapsibleTrigger>
        <h2 class="min-w-0 flex-1 truncate text-sm font-semibold">
          <ProjectLink v-if="slug" :slug="slug" size="md" />
          <template v-else>{{ name }}</template>
        </h2>
        <div class="flex shrink-0 items-center gap-3 text-xs font-semibold">
          <IconTip v-if="asks.length" :icon="Bell" :label="`${plural(asks.length, 'session')} waiting on you`" icon-class="size-3.5 text-state-cleanup-foreground">{{ asks.length }}</IconTip>
          <IconTip v-if="working.length" :icon="WorkingRing" :label="`${plural(working.length, 'session')} working`" icon-class="size-3.5" class="text-state-active-foreground">{{ working.length }}</IconTip>
          <IconTip v-if="goals.length" :icon="ListTodo" :label="plural(goals.length, 'active goal')" icon-class="size-3.5" class="text-muted-foreground">{{ goals.length }}</IconTip>
        </div>
      </header>
      <CollapsibleContent>
        <SessionCard v-for="s in asks" :key="s.id" :session="s" desk />
        <SessionCard v-for="s in working" :key="s.id" :session="s" desk />
        <ul v-if="goals.length" :class="{ 'border-t': asks.length + working.length > 0 }">
          <li v-for="t in shownGoals" :key="t.id"
            class="group/row relative grid grid-cols-[5.75rem_minmax(0,1fr)_auto_auto] items-center gap-3 border-t px-4 py-2.5 first:border-t-0 hover:bg-muted/50"
            :class="selected(t) && 'bg-muted'">
            <!-- One track per worktree, stacked. -->
            <span class="relative z-10 flex flex-col gap-1"><WorkTrack v-for="w in worktreesOf(t)" :key="w.id" :worktree="w" /></span>
            <RouterLink :to="itemTo('goal', t.id)" :title="plain(t.title)" data-row-open
              class="truncate font-mono text-[14.5px] outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              :aria-current="selected(t) ? 'true' : undefined">{{ t.goal }}</RouterLink>
            <span class="flex flex-col items-end gap-0.5">
              <IconTip v-for="pr in prsOf(t)" :key="pr.url" :icon="GitPullRequest" :label="`PR #${pr.number}`" icon-class="size-3"
                class="relative z-10 text-xs text-state-active-foreground">#{{ pr.number }}</IconTip>
            </span>
            <span class="text-xs whitespace-nowrap text-muted-foreground">{{ ago(t.last_activity) }}</span>
          </li>
        </ul>
        <ShowMoreRow v-if="goals.length > SHOWN + 1" :hidden="goals.length - SHOWN" :open="allGoals" @toggle="allGoals = !allGoals" />
      </CollapsibleContent>
    </section>
  </Collapsible>
</template>
