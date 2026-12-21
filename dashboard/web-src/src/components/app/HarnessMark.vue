<script setup lang="ts">
// A harness as an icon: its logo (HarnessLogo), or the generic agent icon
// when it has none. The harness name is in a tooltip and is the accessible
// name, so the icon can replace the name.
import { computed } from "vue"
import { Bot } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import HarnessLogo from "./HarnessLogo.vue"
import { AGENTS, agentLabel } from "@/lib/chat"

// Tooltip renders no element of its own, so classes and other attributes go on the visible span.
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ agent: string; label?: string; iconClass?: string }>(), { iconClass: "size-4" })
const hasLogo = computed(() => AGENTS.includes(props.agent))
const name = computed(() => props.label ?? agentLabel(props.agent))
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <span v-bind="$attrs" tabindex="0" role="img" :aria-label="name"
        class="inline-flex shrink-0 items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <!-- HarnessLogo sets its own size: the span sets it here. -->
        <span v-if="hasLogo" :class="iconClass" class="inline-flex [&>svg]:size-full"><HarnessLogo :agent="agent" /></span>
        <Bot v-else :class="[iconClass, 'text-muted-foreground']" aria-hidden="true" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{{ name }}</TooltipContent>
  </Tooltip>
</template>
