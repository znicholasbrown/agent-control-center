<script setup lang="ts">
// The Goals page: one section per goal state (Active, Paused, Needs cleanup,
// Finished), like the Worktrees page, with each row naming its project. A long
// section shows its most recent rows and a "Show N more" row. ?tab=<state>
// (from older links and redirects) opens that section and scrolls to it.
import { computed, nextTick, onMounted, ref } from "vue"
import RowGroup from "@/components/app/RowGroup.vue"
import GoalRow from "@/components/app/GoalRow.vue"
import ShowMoreRow from "@/components/app/ShowMoreRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { goals } from "@/lib/store"
import { keepGoal } from "@/lib/filters"
import { TAB_ICON } from "@/lib/icons"
import { TAB_BUCKET, TAB_TITLE, GOAL_TABS, goalTab, ui, type GoalTab } from "@/lib/ui"
import type { Goal } from "@/lib/types"

const FOLD_OVER = 8
const SHOWN = 5
const recent = (a: Goal, b: Goal) => (b.last_activity ?? "").localeCompare(a.last_activity ?? "") || a.id.localeCompare(b.id)

const sections = computed(() => GOAL_TABS.map((tab) => ({
  tab, title: TAB_TITLE[tab], icon: TAB_ICON[tab],
  rows: goals.value.filter((t) => t.bucket === TAB_BUCKET[tab] && keepGoal(t)).sort(recent),
})).filter((s) => s.rows.length))

const expanded = ref(new Set<GoalTab>(goalTab.value !== "active" ? [goalTab.value] : []))
const folds = (n: number) => !ui.query && n > FOLD_OVER
const shown = (tab: GoalTab, ts: Goal[]) => (folds(ts.length) && !expanded.value.has(tab) ? ts.slice(0, SHOWN) : ts)
const toggle = (tab: GoalTab) => {
  const next = new Set(expanded.value)
  if (!next.delete(tab)) next.add(tab)
  expanded.value = next
}
// After the router's own scroll to the top, which runs once this page has rendered.
onMounted(() => {
  if (goalTab.value === "active") return
  void nextTick(() => setTimeout(() => document.getElementById(`goals-${goalTab.value}`)?.scrollIntoView({ block: "start" }), 50))
})
</script>

<template>
  <RowGroup v-for="s in sections" :id="`goals-${s.tab}`" :key="s.tab" :title="s.title" :icon="s.icon"
    :select-ids="shown(s.tab, s.rows).map((t) => t.id)" class="scroll-mt-24">
    <GoalRow v-for="t in shown(s.tab, s.rows)" :key="t.id" :goal="t" :show-project="!ui.scope" />
    <ShowMoreRow v-if="folds(s.rows.length)" :hidden="s.rows.length - SHOWN" :open="expanded.has(s.tab)" @toggle="toggle(s.tab)" />
  </RowGroup>
  <EmptyState v-if="!sections.length" what="goals" title="No goals" />
</template>
