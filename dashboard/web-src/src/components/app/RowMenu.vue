<script setup lang="ts">
// The ⋯ menu on a row or card: secondary actions, so rows stay quiet.
import { computed, type Component } from "vue"
import { Ellipsis } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

// icon: from lib/icons.ts, so each status and action looks the same everywhere.
export interface MenuItem { label: string; run: () => void; icon?: Component; danger?: boolean; separatorBefore?: boolean; disabled?: boolean }
// tip: a tooltip on the button, for a menu that stands alone (a page header) rather than in a row.
const props = defineProps<{ items: MenuItem[]; label: string; heading?: string; tip?: string }>()
// Destructive actions always go last, after one separator, whatever order the
// caller gives: they are rare, and the bottom keeps them out of the way.
const ordered = computed(() => {
  const safe = props.items.filter((i) => !i.danger)
  const danger = props.items.filter((i) => i.danger)
  return [
    ...safe.map((i, n) => ({ ...i, separatorBefore: n > 0 && i.separatorBefore })),
    ...danger.map((i, n) => ({ ...i, separatorBefore: n === 0 && safe.length > 0 })),
  ]
})
</script>

<template>
  <DropdownMenu>
    <Tooltip v-if="tip">
      <TooltipTrigger as-child>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" :aria-label="label"><Ellipsis /></Button>
        </DropdownMenuTrigger>
      </TooltipTrigger>
      <TooltipContent>{{ tip }}</TooltipContent>
    </Tooltip>
    <DropdownMenuTrigger v-else as-child>
      <Button variant="ghost" size="icon-sm" :aria-label="label"><Ellipsis /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-52 p-1.5">
      <DropdownMenuLabel v-if="heading" class="px-2.5 py-2">{{ heading }}</DropdownMenuLabel>
      <template v-for="item in ordered" :key="item.label">
        <DropdownMenuSeparator v-if="item.separatorBefore" />
        <DropdownMenuItem :disabled="item.disabled" :variant="item.danger ? 'destructive' : undefined" class="px-2.5 py-2" @select="item.run()">
          <component :is="item.icon" v-if="item.icon" aria-hidden="true" />{{ item.label }}
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
