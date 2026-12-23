<script setup lang="ts">
// The session panel's Goal tab: one goal, beside the session. It shows the goal
// that ?goal= on the session page names, else the session's own goal. Top to
// bottom: the project, the goal id, and the ticket; the title with the goal's
// state glyph and its actions; its status; its summary. A session with no goal
// offers Attach goal.
import { computed, ref } from "vue"
import { RouterLink } from "vue-router"
import { Maximize2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AttachGoalButton from "./AttachGoalButton.vue"
import GoalStatusSelect from "./GoalStatusSelect.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import RowMenu from "./RowMenu.vue"
import StateGlyph from "./StateGlyph.vue"
import SummaryLine from "./SummaryLine.vue"
import TicketLink from "./TicketLink.vue"
import { plain } from "@/lib/format"
import { goalState } from "@/lib/goal-state"
import { goalMenu } from "@/lib/goalMenu"
import { attachGoal } from "@/lib/session-api"
import { goalById } from "@/lib/store"
import { goalTo } from "@/lib/ui"
import type { SessionLogs } from "@/lib/types"

const props = defineProps<{ goalId: string | null; log: SessionLogs }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()

const goal = computed(() => (props.goalId ? goalById.value.get(props.goalId) : undefined))
const state = computed(() => (goal.value ? goalState(goal.value) : null))

const busy = ref(false)
async function attach(id: string) {
  busy.value = true
  try {
    await attachGoal(props.log.chat.chat_id, id)
    emit("changed")
  } catch (e) {
    emit("error", (e as Error).message)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-5 px-4 py-4 text-sm">
    <template v-if="goal && state">
      <header class="flex flex-col gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <ProjectLink :slug="goal.project" />
          <RefBadge size="sm">{{ goal.goal ?? goal.id }}</RefBadge>
          <TicketLink v-if="goal.ticket_links?.length || (goal.ticket && goal.ticket !== 'none')" :goal="goal" />
          <Tooltip v-if="goal.goal">
            <TooltipTrigger as-child>
              <Button as-child variant="ghost" size="icon-xs" class="ml-auto">
                <RouterLink :to="goalTo(goal)" aria-label="Open as a page"><Maximize2 /></RouterLink>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open as a page</TooltipContent>
          </Tooltip>
        </div>
        <div class="flex items-start gap-2.5">
          <span class="mt-1 flex"><StateGlyph :glyph="state.glyph" /></span>
          <h2 class="line-clamp-3 min-w-0 flex-1 text-base leading-snug font-semibold" :title="plain(goal.title)">{{ plain(goal.title) }}</h2>
          <RowMenu :items="goalMenu(goal)" label="More actions" tip="More actions" />
        </div>
      </header>

      <GoalStatusSelect v-if="goal.goal" :goal="goal" inline />
      <SummaryLine :summary="goal.summary" />
    </template>

    <p v-else-if="goalId" class="text-muted-foreground">Goal {{ goalId }} not found</p>
    <div v-else class="flex flex-col items-start gap-3">
      <p class="text-muted-foreground">This session has no goal.</p>
      <AttachGoalButton v-if="log.chat.project" :project="log.chat.project" :attached="[]" :disabled="busy" @pick="attach" />
    </div>
  </div>
</template>
