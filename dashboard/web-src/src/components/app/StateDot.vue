<script setup lang="ts">
// A colored dot and its label: the label always carries the meaning.
defineProps<{ mark: string; label: string }>()
</script>

<template>
  <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span class="size-2 shrink-0 rounded-full" :class="mark" aria-hidden="true" />{{ label }}
  </span>
</template>
