<script setup lang="ts">
// Archive a session, or take it out of the archive, in one click. The E key
// clicks the one on the focused row, else the one in the session page's header
// (lib/keyboard.ts finds it by data-archive).
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { archive, unarchive } from "@/lib/session-tabs"
import { ACTION_ICON } from "@/lib/icons"

const props = defineProps<{ id: string; title: string; archived: boolean }>()
const label = computed(() => (props.archived ? "Unarchive" : "Archive"))
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Button variant="ghost" size="icon-sm" data-archive class="text-muted-foreground" :aria-label="`${label} ${title}`"
        @click="archived ? unarchive([id]) : archive([id])">
        <component :is="archived ? ACTION_ICON.unarchive : ACTION_ICON.archive" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
