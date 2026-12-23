<script setup lang="ts">
// Empty states must not state false facts: with a filter on, say so.
import type { Component } from "vue"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, EmptyContent } from "@/components/ui/empty"
import { ui } from "@/lib/ui"

/** unfiltered: the page does not use the filter query. */
defineProps<{ what: string; title: string; description?: string; icon?: Component; unfiltered?: boolean }>()
</script>

<template>
  <Empty class="mt-6 border border-dashed">
    <EmptyHeader>
      <EmptyMedia v-if="icon" variant="icon"><component :is="icon" aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ ui.query && !unfiltered ? `No ${what} match “${ui.query}”` : title }}</EmptyTitle>
      <EmptyDescription v-if="(!ui.query || unfiltered) && description">{{ description }}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent v-if="ui.query && !unfiltered">
      <Button variant="outline" size="sm" @click="ui.query = ''">Clear filter</Button>
    </EmptyContent>
  </Empty>
</template>
