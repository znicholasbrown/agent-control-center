<script setup lang="ts">
// One project. Active goals come first, on the left; the project card (goal,
// counts, code locations) is on the right, and moves below the goals on a
// narrow page. Under the active goals: what needs attention. The sidebar
// links to this project's own Goals, Worktrees, and Sessions pages.
import { computed } from "vue"
import { ArrowRight } from "@lucide/vue"
import AttentionView from "./AttentionView.vue"
import AppLink from "@/components/app/AppLink.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import ProjectCard from "@/components/app/ProjectCard.vue"
import RowGroup from "@/components/app/RowGroup.vue"
import SummaryLine from "@/components/app/SummaryLine.vue"
import GoalRow from "@/components/app/GoalRow.vue"
import { projects, goals } from "@/lib/store"
import { goalsTo, ui } from "@/lib/ui"
import { keepGoal } from "@/lib/filters"

const p = computed(() => projects.value.find((x) => x.slug === ui.page))
const own = computed(() => goals.value.filter((t) => t.project === ui.page && keepGoal(t)))
const active = computed(() => own.value.filter((t) => t.bucket === "inflight"))
</script>

<template>
  <EmptyState v-if="!p" what="projects" title="Project not found" />
  <div v-else class="mt-6">
    <SummaryLine :summary="p.summary" class="mb-6" />
    <div class="grid items-start gap-x-8 gap-y-10 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @[100rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <!-- Its own size container: rows lay out by this column's width, not the page's. -->
      <div class="@container min-w-0">
        <RowGroup title="Active goals" :select-ids="active.map((t) => t.id)" class="!mt-0">
          <template #action>
            <AppLink :to="goalsTo('active', p.slug)" class="inline-flex items-center gap-1 text-xs text-muted-foreground">All goals<ArrowRight class="size-3.5" aria-hidden="true" /></AppLink>
          </template>
          <GoalRow v-for="t in active" :key="t.id" :goal="t" />
          <p v-if="!active.length" class="px-4 py-6 text-sm text-muted-foreground">No active goals.</p>
        </RowGroup>
        <AttentionView :with-sessions="true" :scope="p.slug" hide-empty hide-clones />
      </div>
      <ProjectCard :project="p" on-page show-goal :limit="4" />
    </div>
  </div>
</template>
