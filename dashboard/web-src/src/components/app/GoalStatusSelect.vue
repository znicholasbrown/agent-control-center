<script setup lang="ts">
// A goal's status as a select: active, paused, done, abandoned. The details
// panel shows it with its label above; the goal page's header (inline) keeps
// the label for screen readers only.
import { computed } from "vue"
import { Loader2 } from "@lucide/vue"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { setGoalStatus } from "@/lib/actions"
import { isPending } from "@/lib/feedback"
import { STATUS_ICON } from "@/lib/icons"
import type { Goal } from "@/lib/types"

const props = defineProps<{ goal: Goal; inline?: boolean }>()
const STATUSES = ["active", "paused", "done", "abandoned"]
const status = computed({
  get: () => props.goal.status_raw ?? "",
  set: (v: string) => { if (v && v !== props.goal.status_raw) setGoalStatus(props.goal.id, v) },
})
const busy = computed(() => isPending(`goal:${props.goal.id}`))
</script>

<template>
  <div :class="inline && 'flex items-center gap-2'">
    <label :for="`status-${goal.id}`" class="flex items-center gap-2 text-xs font-medium text-muted-foreground" :class="inline ? 'sr-only' : 'mb-1.5'">
      Status <Loader2 v-if="busy && !inline" class="size-3.5 animate-spin" aria-label="Saving" />
    </label>
    <Select v-model="status" :disabled="busy">
      <SelectTrigger :id="`status-${goal.id}`" class="bg-background capitalize" :class="inline ? 'w-auto' : 'w-full'">
        <!-- Drawn here: the select's own value shows only the item's text, not its icon. -->
        <SelectValue :placeholder="goal.status_raw ? `Unknown: ${goal.status_raw}` : 'No status'">
          <span v-if="STATUS_ICON[status] && STATUSES.includes(status)" class="flex items-center gap-2">
            <component :is="STATUS_ICON[status]" class="size-4" aria-hidden="true" />{{ status }}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem v-for="st in STATUSES" :key="st" :value="st" class="capitalize"><component :is="STATUS_ICON[st]" aria-hidden="true" />{{ st }}</SelectItem>
      </SelectContent>
    </Select>
    <Loader2 v-if="busy && inline" class="size-3.5 animate-spin text-muted-foreground" aria-label="Saving" />
  </div>
</template>
