<script setup lang="ts">
// The short summary under a goal or project title, with when it was written.
import { computed } from "vue"
import { ago } from "@/lib/format"
import { now } from "@/lib/store"

const props = defineProps<{ summary: { text: string; at: string } | null }>()
// Reading the store's clock keeps the time current.
const updated = computed(() => (now.value && props.summary ? `Updated ${ago(props.summary.at)}` : ""))
</script>

<template>
  <p v-if="summary" class="max-w-3xl text-sm break-words">
    {{ summary.text }} <span class="whitespace-nowrap text-muted-foreground">{{ updated }}</span>
  </p>
</template>
