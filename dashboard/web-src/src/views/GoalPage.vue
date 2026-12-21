<script setup lang="ts">
// One goal as a full page (/projects/<slug>/goals/<goal>): the same details
// as the panel, with room to read. The page title shows where it sits.
import RefBadge from "@/components/app/RefBadge.vue"
import { computed } from "vue"
import EmptyState from "@/components/app/EmptyState.vue"
import GoalDetail from "@/components/app/GoalDetail.vue"
import { BUCKET, plain } from "@/lib/format"
import { BUCKET_ICON } from "@/lib/icons"
import { goalById } from "@/lib/store"
import { pageGoalId } from "@/lib/ui"

const goal = computed(() => (pageGoalId.value ? goalById.value.get(pageGoalId.value) : undefined))
</script>

<template>
  <EmptyState v-if="!goal" what="goals" title="Goal not found" />
  <article v-else class="mt-6">
    <header class="max-w-5xl">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5"><component :is="BUCKET_ICON[goal.bucket]" class="size-3.5" aria-hidden="true" />{{ BUCKET[goal.bucket].label }}</span>
        <RefBadge size="sm">{{ goal.goal ?? goal.id }}</RefBadge>
      </div>
      <h2 class="mt-1.5 text-2xl font-semibold leading-snug tracking-tight">{{ plain(goal.title) }}</h2>
    </header>
    <div class="mt-4 border-t">
      <GoalDetail :goal="goal" page />
    </div>
  </article>
</template>
