<script setup lang="ts">
import RefBadge from "@/components/app/RefBadge.vue"
import ProjectLink from "@/components/app/ProjectLink.vue"
import { computed } from "vue"
import ListRow from "./ListRow.vue"
import RowMenu from "./RowMenu.vue"
import StateDot from "./StateDot.vue"
import AppLink from "./AppLink.vue"
import { SESSION, ago } from "@/lib/format"
import { isWaiting, sessionNeeds, sessionTitle } from "@/lib/sessions"
import { itemTo, open } from "@/lib/ui"
import { goals } from "@/lib/store"
import { continueInChat, copy, removeSessions } from "@/lib/actions"
import { canContinueInChat } from "@/lib/chat-search"
import { WAITING_ICON } from "@/lib/icons"
import type { Session } from "@/lib/types"

// showState: say the session's state on the row (a dot, or the loud line for
// one waiting on you), for lists that mix states. Grouped lists (Sessions,
// Needs attention) name the state in the heading, so their rows leave it out.
const props = defineProps<{ session: Session; showState?: boolean }>()
const s = computed(() => props.session)
const waiting = computed(() => isWaiting(s.value))
// The title names the work; for a session that waits, the line below
// says what it needs from you (lib/sessions.ts).
const title = computed(() => sessionTitle(s.value))
const needs = computed(() => sessionNeeds(s.value))
const goal = computed(() => goals.value.find((t) => t.goal && t.sessions.includes(s.value.id)))
</script>

<template>
  <ListRow :title="title" kind="session" :id="s.id">
    <template #meta>
      <StateDot v-if="showState && !waiting" :mark="SESSION[s.state].mark" :label="SESSION[s.state].label" />
      <AppLink v-if="goal" :to="itemTo('goal', goal.id)">Goal {{ goal.goal }}</AppLink>
      <ProjectLink v-if="s.project" :slug="s.project" />
      <RefBadge v-if="s.worktree_id" :to="itemTo('worktree', s.worktree_id)">{{ s.worktree_id.split("/").slice(1).join("/") }}</RefBadge>
      <RefBadge v-else-if="!s.project">{{ s.cwd }}</RefBadge>
      <span class="tabular">{{ ago(s.last_activity) }}</span>
    </template>
    <template v-if="waiting && (needs || showState)" #detail>
      <p class="mt-1 flex min-w-0 items-start gap-1.5 text-sm text-foreground" :title="needs ?? undefined">
        <component :is="WAITING_ICON" class="mt-0.5 size-3.5 shrink-0 text-state-cleanup-foreground" aria-hidden="true" />
        <span class="line-clamp-2">{{ needs ?? SESSION[s.state].label }}</span>
      </p>
    </template>
    <template #menu>
      <RowMenu :label="`More actions for session ${s.id.slice(0, 8)}`" :items="[
        { label: 'Open details', run: () => open('session', s.id) },
        ...(goal ? [{ label: 'Open goal', run: () => open('goal', goal!.id) }] : []),
        ...(canContinueInChat(s) ? [{ label: 'Continue in chat', run: () => continueInChat(s) }] : []),
        ...(s.resume ? [{ label: 'Copy resume command', run: () => copy(s.resume!) }] : []),
        ...(s.state !== 'working' ? [{ label: 'Remove session', danger: true, run: () => removeSessions([s]) }] : []),
      ]" />
    </template>
  </ListRow>
</template>
