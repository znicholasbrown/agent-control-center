<script setup lang="ts">
// The dotted card first in the goal page's session cards row: it starts a
// session on the goal. Same size as a small session card.
import { Plus } from "@lucide/vue"
import { RouterLink } from "vue-router"
import { newSessionTo } from "@/lib/ui"

defineProps<{ goal: string }>()
</script>

<template>
  <RouterLink :to="newSessionTo(goal)"
    class="flex h-39 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dotted text-sm font-medium text-muted-foreground outline-none hover:border-foreground/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
    <Plus class="size-5" aria-hidden="true" />New session
  </RouterLink>
</template>
