<script setup lang="ts">
// One project. Active tasks come first, on the left; the project card (goal,
// counts, code locations) is on the right, and moves below the tasks on a
// narrow page. Under the active tasks: what needs attention. The sidebar
// links to this project's own Tasks, Worktrees, and Sessions pages.
import { computed } from "vue"
import { ArrowRight } from "@lucide/vue"
import AttentionView from "./AttentionView.vue"
import AppLink from "@/components/app/AppLink.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import ProjectCard from "@/components/app/ProjectCard.vue"
import RowGroup from "@/components/app/RowGroup.vue"
import TaskRow from "@/components/app/TaskRow.vue"
import { projects, tasks } from "@/lib/store"
import { tasksTo, ui } from "@/lib/ui"
import { keepTask } from "@/lib/filters"

const p = computed(() => projects.value.find((x) => x.slug === ui.page))
const own = computed(() => tasks.value.filter((t) => t.project === ui.page && keepTask(t)))
const active = computed(() => own.value.filter((t) => t.bucket === "inflight"))
</script>

<template>
  <EmptyState v-if="!p" what="projects" title="Project not found" />
  <div v-else class="mt-6 grid items-start gap-x-8 gap-y-10 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @[100rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <!-- Its own size container: rows lay out by this column's width, not the page's. -->
    <div class="@container min-w-0">
      <RowGroup title="Active tasks" :select-ids="active.map((t) => t.id)" class="!mt-0">
        <template #action>
          <AppLink :to="tasksTo('active', p.slug)" class="inline-flex items-center gap-1 text-xs text-muted-foreground">All tasks<ArrowRight class="size-3.5" aria-hidden="true" /></AppLink>
        </template>
        <TaskRow v-for="t in active" :key="t.id" :task="t" />
        <p v-if="!active.length" class="px-4 py-6 text-sm text-muted-foreground">No active tasks.</p>
      </RowGroup>
      <AttentionView :with-sessions="true" :scope="p.slug" hide-empty hide-clones />
    </div>
    <ProjectCard :project="p" on-page show-goal :limit="4" />
  </div>
</template>
