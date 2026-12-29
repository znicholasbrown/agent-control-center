<script setup lang="ts">
// A tab on one edge of the Queue card: a button for each action of that edge,
// with its icon, its keys, and the action's words in a tooltip. The side tabs
// stack the icon and the keys, so they stay narrow. `hidden` fades the tab out.
import type { Component } from "vue"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface KeyAction { label: string; icon: Component; keys: string[]; run: () => void; disabled?: boolean }
defineProps<{ side: "top" | "bottom" | "left" | "right"; actions: KeyAction[]; hidden?: boolean }>()

// No border and no round corner on the side that touches the card.
const EDGE = {
  top: "flex-row rounded-t-lg border-b-0",
  bottom: "flex-row rounded-b-lg border-t-0",
  left: "flex-col rounded-l-lg border-r-0",
  right: "flex-col rounded-r-lg border-l-0",
}
</script>

<template>
  <div class="flex w-fit gap-1 border bg-background p-1 shadow-sm transition-opacity duration-200" :class="[EDGE[side], hidden && 'pointer-events-none opacity-0']">
    <Tooltip v-for="a in actions" :key="a.label">
      <TooltipTrigger as-child>
        <button type="button" :aria-label="a.label" :disabled="a.disabled"
          :class="(side === 'left' || side === 'right') && 'flex-col gap-1'"
          class="flex items-center gap-1.5 rounded-md px-1.5 py-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          @click="a.run()">
          <component :is="a.icon" class="size-4" aria-hidden="true" />
          <Kbd v-for="(k, i) in a.keys" :key="i">{{ k }}</Kbd>
        </button>
      </TooltipTrigger>
      <TooltipContent :side="side">{{ a.label }}</TooltipContent>
    </Tooltip>
  </div>
</template>
