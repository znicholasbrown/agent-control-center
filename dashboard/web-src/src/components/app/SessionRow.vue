<script setup lang="ts">
// A session as a list row: its state glyph, the title, what it needs from you,
// its project and goals, the harnesses, and the last activity. The checkbox
// selects it for the selection bar, and Archive is always in view. The row
// opens the session.
import { computed } from "vue"
import AppLink from "./AppLink.vue"
import ArchiveButton from "./ArchiveButton.vue"
import HarnessLogo from "./HarnessLogo.vue"
import ListRow from "./ListRow.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import StateGlyph from "./StateGlyph.vue"
import { copy } from "@/lib/actions"
import { agentLabel } from "@/lib/chat"
import { ago } from "@/lib/format"
import { goalsOf } from "@/lib/goal-state"
import { ACTION_ICON, WAITING_ICON } from "@/lib/icons"
import { glyphOf } from "@/lib/last-seen"
import { isSelected, selecting, setSelected } from "@/lib/selection"
import { leadRow, needsOf } from "@/lib/session-rows"
import { removeSessions } from "@/lib/session-tabs"
import { itemTo, open, sessionTo } from "@/lib/ui"
import type { Session } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const s = computed(() => props.session)
const row = computed(() => leadRow(s.value))
const needs = computed(() => (s.value.archived ? null : needsOf(s.value)))
const goals = computed(() => goalsOf(s.value))
const worktree = computed(() => (goals.value.length ? null : row.value?.worktree_id ?? null))
const menu = computed<MenuItem[]>(() => [
  ...goals.value.map((g) => ({ label: goals.value.length > 1 ? `Open goal ${g.split("/")[1]}` : "Open goal", icon: ACTION_ICON.goal, run: () => open("goal", g) })),
  ...(s.value.resume ? [{ label: "Copy resume command", icon: ACTION_ICON.copy, run: () => void copy(s.value.resume!) }] : []),
  ...(s.value.state !== "working" ? [{ label: "Delete session", icon: ACTION_ICON.remove, danger: true, run: () => void removeSessions([s.value.id]) }] : []),
])
</script>

<template>
  <ListRow :title="s.title" kind="session" :id="s.id" :to="sessionTo(s.id)" :checked="isSelected(s.id)">
    <template #select>
      <input type="checkbox" data-row-select :checked="isSelected(s.id)" :aria-label="`Select ${s.title}`"
        class="size-4 cursor-pointer accent-primary transition-opacity"
        :class="!isSelected(s.id) && !selecting && 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:opacity-100'"
        @change="setSelected([s.id], ($event.target as HTMLInputElement).checked)" />
    </template>
    <template v-if="needs" #detail>
      <p class="mt-1 flex min-w-0 items-start gap-1.5 text-sm text-foreground" :title="needs">
        <component :is="WAITING_ICON" class="mt-0.5 size-3.5 shrink-0 text-state-cleanup-foreground" aria-hidden="true" />
        <span class="line-clamp-2">{{ needs }}</span>
      </p>
    </template>
    <template #meta>
      <StateGlyph :glyph="s.archived ? 'archived' : glyphOf(s)" :focusable="false" />
      <ProjectLink v-if="s.project" :slug="s.project" />
      <RefBadge v-else-if="row" class="max-w-72">{{ row.cwd }}</RefBadge>
      <AppLink v-for="g in goals" :key="g" :to="itemTo('goal', g)">Goal {{ g.split("/")[1] }}</AppLink>
      <RefBadge v-if="worktree" :to="itemTo('worktree', worktree)">{{ worktree.split("/").slice(1).join("/") }}</RefBadge>
      <span v-if="s.agents.length" class="inline-flex items-center gap-1">
        <span v-for="a in s.agents" :key="a" class="inline-flex size-3.5 [&>svg]:size-full" :title="agentLabel(a)"><HarnessLogo :agent="a" /></span>
        <span class="sr-only">{{ s.agents.map(agentLabel).join(", ") }}</span>
      </span>
      <span class="tabular">{{ ago(s.last_at) }}</span>
    </template>
    <template v-if="menu.length" #menu><RowMenu :label="`More actions for ${s.title}`" :items="menu" /></template>
    <template #fixed><ArchiveButton :id="s.id" :title="s.title" :archived="s.archived" /></template>
  </ListRow>
</template>
