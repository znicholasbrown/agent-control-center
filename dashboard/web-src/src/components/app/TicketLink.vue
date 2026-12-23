<script setup lang="ts">
// A goal's tickets: each id in a badge, linked to its tracker (Linear,
// GitHub, Jira), with the tracker named in a tooltip. The server places bare
// ids (dashboard/server/tickets.ts); an id it cannot place stays plain text.
import { computed } from "vue"
import RefBadge from "./RefBadge.vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Goal } from "@/lib/types"

// bare: nothing for a goal with no ticket (the goal page header, where no label says "Ticket").
const props = defineProps<{ goal: Goal; bare?: boolean }>()
const TRACKER: Record<string, string> = { linear: "Linear", github: "GitHub", jira: "Jira" }
type Link = NonNullable<Goal["ticket_links"]>[number]
const links = computed<Link[]>(() => {
  const t = props.goal
  if (t.ticket_links) return t.ticket_links
  // An older server sends only the raw value.
  if (!t.ticket || t.ticket === "none") return []
  return [{ url: /^https:\/\//.test(t.ticket) ? t.ticket : null, label: /\b([A-Z][A-Z0-9]*-\d+)\b/.exec(t.ticket)?.[1] ?? t.ticket, kind: null }]
})
const tip = (l: Link) => {
  if (!l.url) return "No tracker link: set tracker: in the project's PROJECT.md"
  return l.kind && TRACKER[l.kind] ? `Open ${l.label} in ${TRACKER[l.kind]}` : `Open ${l.label}`
}
</script>

<template>
  <span v-if="links.length" class="inline-flex flex-wrap gap-1.5">
    <Tooltip v-for="l in links" :key="l.label">
      <TooltipTrigger as-child>
        <RefBadge :href="l.url" :tabindex="l.url ? undefined : 0">{{ l.label }}</RefBadge>
      </TooltipTrigger>
      <TooltipContent>{{ tip(l) }}</TooltipContent>
    </Tooltip>
  </span>
  <span v-else-if="!bare" class="text-muted-foreground">None</span>
</template>
