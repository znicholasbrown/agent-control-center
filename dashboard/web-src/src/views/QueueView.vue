<script setup lang="ts">
// The Queue (/queue): every session that is not archived or snoozed, in the card stack.
import { computed } from "vue"
import { Layers } from "@lucide/vue"
import EmptyState from "@/components/app/EmptyState.vue"
import QueueStack from "@/components/app/QueueStack.vue"
import { setAside } from "@/lib/queue"
import { currentId, front, queuePile } from "@/lib/queue-actions"
import { now, sessions } from "@/lib/store"
import type { Session } from "@/lib/types"

/** The Queue's sessions, with a card that an undo put back although it is not one of them yet. */
const pile = computed<Session[]>(() => {
  const list = [...queuePile.value]
  if (front.value && !list.some((s) => s.id === front.value)) {
    const back = sessions.value.find((s) => s.id === front.value)
    if (back && !setAside(back, now.value)) list.unshift(back)
  }
  return list
})
</script>

<template>
  <!-- The stack opens on the card you left. -->
  <QueueStack data-queue-page :sessions="pile" :start="currentId ?? undefined" active>
    <template #empty>
      <div class="p-6">
        <EmptyState what="sessions" title="Queue" :icon="Layers" unfiltered />
      </div>
    </template>
  </QueueStack>
</template>

<style>
/* The page never scrolls, so it keeps no scrollbar gutter: the card gets the full width. */
:root:has([data-queue-page]) { scrollbar-gutter: auto; }
</style>
