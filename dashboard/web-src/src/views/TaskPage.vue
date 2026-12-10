<script setup lang="ts">
// One task as a full page (/projects/<slug>/tasks/<task>): the same details
// as the panel, with room to read. The page title shows where it sits.
import RefBadge from "@/components/app/RefBadge.vue"
import { computed } from "vue"
import EmptyState from "@/components/app/EmptyState.vue"
import TaskDetail from "@/components/app/TaskDetail.vue"
import { BUCKET, plain } from "@/lib/format"
import { BUCKET_ICON } from "@/lib/icons"
import { taskById } from "@/lib/store"
import { pageTaskId } from "@/lib/ui"

const task = computed(() => (pageTaskId.value ? taskById.value.get(pageTaskId.value) : undefined))
</script>

<template>
  <EmptyState v-if="!task" what="tasks" title="Task not found" />
  <article v-else class="mt-6">
    <header class="max-w-5xl">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5"><component :is="BUCKET_ICON[task.bucket]" class="size-3.5" aria-hidden="true" />{{ BUCKET[task.bucket].label }}</span>
        <RefBadge size="sm">{{ task.task ?? task.id }}</RefBadge>
      </div>
      <h2 class="mt-1.5 text-2xl font-semibold leading-snug tracking-tight">{{ plain(task.title) }}</h2>
    </header>
    <div class="mt-4 border-t">
      <TaskDetail :task="task" page />
    </div>
  </article>
</template>
