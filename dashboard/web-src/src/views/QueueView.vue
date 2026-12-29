<script setup lang="ts">
// The Queue (/queue): every session that is not archived or snoozed, in the card
// stack. With no card, the page offers a new session; the snoozed sessions are
// below it, their heading at the bottom edge of the window. The URL names the
// current card (/queue/<id>), so a reload, Back, and a link all show it.
import { computed, watch } from "vue"
import { Layers, Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Kbd } from "@/components/ui/kbd"
import QueueStack from "@/components/app/QueueStack.vue"
import SnoozedSessions from "@/components/app/SnoozedSessions.vue"
import { setAside, snoozedOf } from "@/lib/queue"
import { currentId, front, queuePile, showInQueue } from "@/lib/queue-actions"
import { now, sessions } from "@/lib/store"
import { queueUrlId, router, ui, withQuery } from "@/lib/ui"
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

/** The card for the URL; none while the Queue is empty. */
const urlId = computed(() => (pile.value.length || front.value ? currentId.value : null))
function toUrl() {
  if (ui.view !== "queue" || queueUrlId.value === urlId.value) return
  void router.replace(withQuery({}, urlId.value ? `/queue/${encodeURIComponent(urlId.value)}` : "/queue"))
}
// The URL goes first: it picks the card the page opens on.
watch(queueUrlId, (id) => { if (id && id !== currentId.value) void showInQueue(id); else toUrl() }, { immediate: true })
watch(urlId, toUrl, { immediate: true })
const snoozed = computed(() => snoozedOf(sessions.value, now.value))
</script>

<template>
  <!-- The stack opens on the card you left. -->
  <QueueStack data-queue-page :sessions="pile" :start="currentId ?? undefined" active>
    <template #empty="{ newSession }">
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="flex flex-col" :class="snoozed.length ? 'min-h-[calc(100%-3.5rem)]' : 'min-h-full'">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Layers aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>Queue is empty</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button @click="newSession()"><Plus />New session <span class="flex gap-0.5" aria-hidden="true"><Kbd>⇧</Kbd><Kbd>↑</Kbd></span></Button>
            </EmptyContent>
          </Empty>
        </div>
        <SnoozedSessions v-if="snoozed.length" :sessions="snoozed" class="mx-auto max-w-[1120px] px-5 pb-10" />
      </div>
    </template>
  </QueueStack>
</template>

<style>
/* The window never scrolls here, so it keeps no scrollbar gutter: the card gets the full width.
   Cards that leave move over the icon rail and the header, and are cut only at the window's edge. */
:root:has([data-queue-page]) { overflow: hidden; scrollbar-gutter: auto; }
</style>
