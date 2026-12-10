<script setup lang="ts">
// Empty states must not state false facts: with a filter on, say so.
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle, EmptyContent } from "@/components/ui/empty"
import { ui } from "@/lib/ui"

defineProps<{ what: string; title: string; description?: string }>()
</script>

<template>
  <Empty class="mt-6 border border-dashed">
    <EmptyHeader>
      <EmptyTitle>{{ ui.query ? `No ${what} match “${ui.query}”` : title }}</EmptyTitle>
      <EmptyDescription v-if="!ui.query && description">{{ description }}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent v-if="ui.query">
      <Button variant="outline" size="sm" @click="ui.query = ''">Clear filter</Button>
    </EmptyContent>
  </Empty>
</template>
