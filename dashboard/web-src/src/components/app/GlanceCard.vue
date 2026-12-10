<script setup lang="ts">
// A short summary of one list on Home: a heading with the list's icon, a few
// items, and a link to the full page, where the actions are.
import type { Component } from "vue"
import type { RouteLocationRaw } from "vue-router"
import { ArrowRight } from "@lucide/vue"
import AppLink from "./AppLink.vue"
defineProps<{ title: string; icon: Component; to: RouteLocationRaw; linkLabel: string; empty?: string; isEmpty?: boolean }>()
</script>

<template>
  <section class="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
    <header class="flex items-center gap-2 border-b px-4 py-3">
      <component :is="icon" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <h3 class="text-sm font-semibold">{{ title }}</h3>
      <AppLink :to="to" class="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground">{{ linkLabel }}<ArrowRight class="size-3.5" aria-hidden="true" /></AppLink>
    </header>
    <p v-if="isEmpty" class="px-4 py-5 text-sm text-muted-foreground">{{ empty }}</p>
    <ul v-else class="divide-y"><slot /></ul>
  </section>
</template>
