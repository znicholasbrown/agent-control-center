<script setup lang="ts">
// A link to GitHub (or another https page), with a mark that says it leaves the app.
import { ExternalLink } from "@lucide/vue"
import { safeUrl } from "@/lib/format"
defineProps<{ href: string | null | undefined; mark?: boolean }>()
</script>

<template>
  <a v-if="safeUrl(href)" :href="safeUrl(href)" target="_blank" rel="noopener"
    class="relative z-10 rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring"><slot /><ExternalLink v-if="mark" class="ml-1 inline size-3 align-[-1px] opacity-70" aria-label="opens GitHub" /></a>
  <span v-else><slot /></span>
</template>
