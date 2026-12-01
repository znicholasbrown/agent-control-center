<script setup lang="ts">
// One list row. Clicking anywhere on it opens the details panel: the title is
// a real button whose ::after covers the row, so keyboard and screen-reader
// users get one clear control. Controls in the side area sit above it.
import { computed } from "vue"
import { open, ui } from "@/lib/ui"

const props = defineProps<{
  rail: string                     // a bg-* class from lib/format
  title: string
  kind?: "task" | "worktree" | "session"
  id?: string
}>()
const selected = computed(() => !!props.kind && ui.selected?.kind === props.kind && ui.selected?.id === props.id)
</script>

<template>
  <div class="group/row relative grid grid-cols-[4px_minmax(0,1fr)] items-center gap-x-3 border-t py-2.5 pr-3 first:border-t-0 @3xl:grid-cols-[4px_minmax(0,1fr)_auto] hover:bg-muted/50"
    :class="selected && 'bg-muted'">
    <span class="self-stretch rounded-r-sm" :class="rail" aria-hidden="true" />
    <div class="min-w-0">
      <button v-if="kind" type="button" data-row-open
        class="block max-w-full truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        :aria-expanded="selected" @click="open(kind, id!)">
        {{ title }}
      </button>
      <div v-else class="truncate text-sm font-medium">{{ title }}</div>
      <div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <slot name="meta" />
      </div>
      <slot name="reasons" />
    </div>
    <div v-if="$slots.side || $slots.action || $slots.menu"
      class="col-start-2 mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 @3xl:col-start-3 @3xl:mt-0 @3xl:flex-nowrap">
      <slot name="side" />
      <div class="relative z-10 ml-auto flex shrink-0 items-center justify-end gap-1 @3xl:min-w-[7.5rem]">
        <slot name="action" />
        <slot name="menu" />
      </div>
    </div>
  </div>
</template>
