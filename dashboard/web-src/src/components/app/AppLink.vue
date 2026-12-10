<script setup lang="ts">
// An in-app link inside a row or panel. It sits above the row's click area,
// so it opens its own target, and it is a real link: ⌘-click opens a new tab.
import { RouterLink, type RouteLocationRaw } from "vue-router"
defineProps<{ to: RouteLocationRaw }>()
</script>

<template>
  <RouterLink :to="to" class="relative z-10 rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring">
    <slot />
  </RouterLink>
</template>
