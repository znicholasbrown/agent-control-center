<script setup lang="ts">
// One goal as a full page (/projects/<slug>/goals/<goal>): the goal view. The
// page title shows where it sits.
import { computed } from "vue"
import EmptyState from "@/components/app/EmptyState.vue"
import GoalView from "@/components/app/GoalView.vue"
import { goalById } from "@/lib/store"
import { pageGoalId } from "@/lib/ui"

const goal = computed(() => (pageGoalId.value ? goalById.value.get(pageGoalId.value) : undefined))
</script>

<template>
  <EmptyState v-if="!goal" what="goals" title="Goal not found" />
  <!-- Keyed: another goal's page starts with its overlay closed. -->
  <GoalView v-else :key="goal.id" :goal="goal" />
</template>
