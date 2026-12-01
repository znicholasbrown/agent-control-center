<script setup lang="ts">
// A titled group of rows: heading, one sentence on what to do, an optional
// bulk action at the right, then the rows in one bordered list.
defineProps<{ title: string; note?: string }>()
</script>

<template>
  <section class="mt-6 first:mt-2">
    <div class="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 class="text-sm font-semibold">{{ title }}</h2>
      <p v-if="note" class="text-xs text-muted-foreground">{{ note }}</p>
      <div class="ml-auto"><slot name="action" /></div>
    </div>
    <div class="overflow-hidden rounded-lg border bg-card">
      <slot />
    </div>
    <slot name="after" />
  </section>
</template>
