<script setup lang="ts">
// The last item of a folded list: one more row in the same list, with the
// same left edge as the row titles, a smaller label, and a fainter background
// than the rows, so it reads as a control and not as another item.
import { ChevronDown, ChevronUp } from "@lucide/vue"
defineProps<{ hidden: number; open: boolean }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button type="button" :aria-expanded="open"
    class="grid w-full grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-4 border-t bg-muted/40 py-2 pr-4 pl-4 text-left text-xs font-medium text-muted-foreground outline-none hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    @click="$emit('toggle')">
    <component :is="open ? ChevronUp : ChevronDown" class="size-4" aria-hidden="true" />
    <span>{{ open ? "Show fewer" : `Show ${hidden} more` }}</span>
  </button>
</template>
