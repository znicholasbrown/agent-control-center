<script setup lang="ts">
// A session or session state as one glyph (board S1), with the state's word in
// a tooltip and as its accessible name. Colors are the state tokens at full
// strength; the spin and the pulse stop for reduced motion (style.css).
// In a link or button, pass :focusable="false": the row takes the focus,
// and the glyph's name still reads as part of the row's name.
import { computed } from "vue"
import { Archive, Bell, Terminal, TriangleAlert } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import WorkingRing from "./WorkingRing.vue"
import { GLYPH_LABEL, type Glyph } from "@/lib/session-state"

const props = withDefaults(defineProps<{ glyph: Glyph; label?: string; focusable?: boolean }>(), { focusable: true })
const name = computed(() => props.label ?? GLYPH_LABEL[props.glyph])
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <span :tabindex="focusable ? 0 : undefined" role="img" :aria-label="name"
        class="inline-grid size-3.5 shrink-0 place-items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <WorkingRing v-if="glyph === 'working'" class="size-3" />
        <span v-else-if="glyph === 'needs-you'" class="grid size-3.5 place-items-center rounded-full bg-session-permission">
          <Bell class="size-2.5! text-white" :stroke-width="2.5" aria-hidden="true" />
        </span>
        <span v-else-if="glyph === 'unread'" class="size-2 rounded-full bg-foreground" />
        <span v-else-if="glyph === 'idle'" class="size-2 rounded-full border-[1.5px] border-session-idle" />
        <Terminal v-else-if="glyph === 'terminal'" class="terminal-pulse size-3.5! text-foreground" :stroke-width="2.25" aria-hidden="true" />
        <TriangleAlert v-else-if="glyph === 'lost'" class="size-3.5! text-session-lost" :stroke-width="2.25" aria-hidden="true" />
        <Archive v-else class="size-3.5! text-muted-foreground" aria-hidden="true" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{{ name }}</TooltipContent>
  </Tooltip>
</template>
