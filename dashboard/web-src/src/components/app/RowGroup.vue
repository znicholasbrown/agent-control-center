<script setup lang="ts">
// A titled group of rows: heading, an optional action at the right, then the
// rows in one bordered list. No count: it repeated what the list shows. The title slot can hold links.
// With selectIds, a checkbox before the title selects or clears every row
// in the group (lib/selection.ts). icon: the status the group stands for, so
// the rows under it need not repeat it; loud for a group that needs you.
import { computed } from "vue"
import { selection, setSelected } from "@/lib/selection"

import type { Component } from "vue"
// cards: the rows are cards in a grid (SessionCard), not lines in one bordered list.
const props = defineProps<{ title: string; selectIds?: string[]; icon?: Component; loud?: boolean; cards?: boolean }>()
const picked = computed(() => (props.selectIds ?? []).filter((id) => selection.value.has(id)).length)
const all = computed(() => !!props.selectIds?.length && picked.value === props.selectIds.length)
</script>

<template>
  <section class="group/rowgroup mt-10 first:mt-6">
    <!-- Card groups line the heading up with the cards. Otherwise the checkbox column is always kept, at the same place as the rows'
         checkbox column, so every heading's title lines up with its rows'
         titles whether or not the group can be selected. -->
    <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1" :class="cards ? 'pl-1' : 'pl-[17px]'">
      <span v-if="!selectIds?.length" :class="cards ? 'hidden' : 'size-4 shrink-0'" aria-hidden="true" />
      <input v-else type="checkbox" :checked="all" :indeterminate.prop="picked > 0 && !all"
        :aria-label="`Select all ${selectIds.length} in ${title}`"
        class="size-4 shrink-0 cursor-pointer accent-primary transition-opacity"
        :class="!picked && 'opacity-0 group-hover/rowgroup:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'"
        @change="setSelected(selectIds, !all)" />
      <h2 class="flex items-center gap-2 text-sm font-semibold">
        <component :is="icon" v-if="icon" class="size-4 shrink-0 self-center" :class="loud ? 'text-state-cleanup-foreground' : 'text-muted-foreground'" aria-hidden="true" />
        <slot name="title">{{ title }}</slot>
      </h2>
      <div class="ml-auto"><slot name="action" /></div>
    </div>
    <div v-if="cards" class="grid gap-3.5 @3xl:grid-cols-2 @6xl:grid-cols-3">
      <slot />
    </div>
    <div v-else class="overflow-hidden rounded-lg border bg-card">
      <slot />
    </div>
    <slot name="after" />
  </section>
</template>
