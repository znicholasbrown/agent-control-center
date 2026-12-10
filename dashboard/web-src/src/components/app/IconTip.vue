<script setup lang="ts">
// An icon that stands for a word, with that word in a tooltip and as its
// accessible name. Focusable, so keyboard users get the tooltip too.
// Put other content (a count) in the slot; it shows after the icon.
import type { Component } from "vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

// Tooltip renders no element of its own, so classes and other attributes
// go on the visible span.
defineOptions({ inheritAttrs: false })
defineProps<{ icon: Component; label: string; iconClass?: string }>()
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <span v-bind="$attrs" tabindex="0" role="img" :aria-label="label"
        class="inline-flex items-center gap-1 rounded-sm align-middle outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <component :is="icon" :class="iconClass ?? 'size-3.5'" aria-hidden="true" /><slot />
      </span>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
