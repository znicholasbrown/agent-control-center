<script setup lang="ts">
// The ⋯ menu on a row or card: secondary actions, so rows stay quiet.
import { Ellipsis } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export interface MenuItem { label: string; run: () => void; danger?: boolean; separatorBefore?: boolean; disabled?: boolean }
defineProps<{ items: MenuItem[]; label: string; heading?: string }>()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" :aria-label="label"><Ellipsis /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-48">
      <DropdownMenuLabel v-if="heading">{{ heading }}</DropdownMenuLabel>
      <template v-for="item in items" :key="item.label">
        <DropdownMenuSeparator v-if="item.separatorBefore" />
        <DropdownMenuItem :disabled="item.disabled" :variant="item.danger ? 'destructive' : undefined" @select="item.run()">
          {{ item.label }}
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
