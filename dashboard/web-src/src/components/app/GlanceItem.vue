<script setup lang="ts">
// One line in a GlanceCard: the item's name, a little context, and a time or
// count at the right. The whole line is a link.
import type { RouteLocationRaw } from "vue-router"
import { RouterLink } from "vue-router"
defineProps<{ to: RouteLocationRaw }>()
</script>

<template>
  <li class="relative flex min-w-0 items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/50">
    <RouterLink :to="to" class="min-w-0 flex-1 truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
      <slot />
    </RouterLink>
    <span v-if="$slots.context" class="hidden max-w-[45%] min-w-0 items-center gap-2 text-xs text-muted-foreground sm:flex"><slot name="context" /></span>
    <span v-if="$slots.side" class="relative shrink-0 text-right text-xs text-muted-foreground tabular"><slot name="side" /></span>
  </li>
</template>
