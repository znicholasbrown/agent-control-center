<script setup lang="ts">
// The snoozed sessions, under the empty Queue: a small card for each, the next
// one to come back first, with the end of its snooze. A click opens the
// session in Focus; End snooze puts it back in the Queue.
import { AlarmClockOff, Clock } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import SessionSmallCard from "./SessionSmallCard.vue"
import { shortTime } from "@/lib/format"
import { snoozeSessions } from "@/lib/session-api"
import { sessionWrite } from "@/lib/session-tabs"
import { fetchState } from "@/lib/store"
import { router, sessionTo } from "@/lib/ui"
import type { Session } from "@/lib/types"

defineProps<{ sessions: Session[] }>()

const fullTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })
async function endSnooze(id: string) {
  if (await sessionWrite(() => snoozeSessions([id], null))) await fetchState()
}
</script>

<template>
  <section aria-labelledby="queue-snoozed-h" class="flex flex-col gap-4">
    <h2 id="queue-snoozed-h" class="flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
      <Clock class="size-4" aria-hidden="true" />Snoozed <span class="tabular-nums">{{ sessions.length }}</span>
    </h2>
    <ul class="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3" aria-labelledby="queue-snoozed-h">
      <li v-for="s in sessions" :key="s.id" class="min-w-0">
        <SessionSmallCard :session="s" show-project @open="router.push(sessionTo(s.id))">
          <template #time>
            <span class="relative ml-auto flex shrink-0 items-center gap-1" @click.stop>
              <IconTip :icon="Clock" :label="`Snoozed until ${fullTime(s.snoozed_until!)}`" class="text-xs text-muted-foreground tabular-nums">{{ shortTime(s.snoozed_until!) }}</IconTip>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="ghost" size="icon-xs" aria-label="End snooze" class="text-muted-foreground" @click="endSnooze(s.id)"><AlarmClockOff /></Button>
                </TooltipTrigger>
                <TooltipContent>End snooze</TooltipContent>
              </Tooltip>
            </span>
          </template>
        </SessionSmallCard>
      </li>
    </ul>
  </section>
</template>
