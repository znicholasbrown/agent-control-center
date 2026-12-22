<script setup lang="ts">
// The session panel's Goal tab (board G3): one goal, beside the session. It shows
// the goal that the goal list picked (?goal= on the session page), else the
// session's own goal. Top to bottom: the project, the goal id, and the ticket;
// the title with the goal's state glyph; the goal file's current state (else
// its next step); the worktrees, one line per repo with a count per stage
// (how far the work has gone, as on the track), which opens to one row per
// worktree; the goal's sessions (open sessions, New session, and a closed Archived
// group with its count). A session with no goal offers Attach goal.
import { computed, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { ChevronRight, Maximize2, MessagesSquare, Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AttachGoalButton from "./AttachGoalButton.vue"
import HarnessLogo from "./HarnessLogo.vue"
import IconTip from "./IconTip.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import StateGlyph from "./StateGlyph.vue"
import TicketLink from "./TicketLink.vue"
import { STEP_MARK, ago, plain, plural, trackModel } from "@/lib/format"
import { STAGE_LABEL, worktreeGroups } from "@/lib/goal-list"
import { allSessionsByGoal, goalState } from "@/lib/goal-state"
import { glyphOf } from "@/lib/last-seen"
import { agentLabel } from "@/lib/chat"
import { attachGoal } from "@/lib/session-api"
import { openTabs } from "@/lib/session-tabs"
import { renderMarkdown } from "@/lib/markdown"
import { goalById, repoOf, worktreesOf } from "@/lib/store"
import { sessionTo, goalTo, itemTo, newSessionTo, pageSessionId } from "@/lib/ui"
import type { SessionLogs, Worktree } from "@/lib/types"

const props = defineProps<{ goalId: string | null; log: SessionLogs }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()

const goal = computed(() => (props.goalId ? goalById.value.get(props.goalId) : undefined))
const state = computed(() => (goal.value ? goalState(goal.value) : null))
const record = computed(() => {
  const g = goal.value
  if (g?.current_state) return { label: "Current state", html: renderMarkdown(g.current_state).html }
  if (g?.next_step) return { label: "Next step", html: renderMarkdown(g.next_step).html }
  return null
})

// Worktrees: one group per repo, a count per stage; a group opens to its rows.
const stage = (w: Worktree) => trackModel(w, repoOf(w)).reached
const stageMark = (s: number) => (s ? STEP_MARK[s - 1] : "bg-muted-foreground/50")
const ws = computed(() => (goal.value ? worktreesOf(goal.value) : []))
const groups = computed(() => worktreeGroups(ws.value, stage))
const openRepos = ref(new Set<string>())
// A goal with one repo shows its rows at once.
watch(() => goal.value?.id, () => { openRepos.value = new Set(groups.value.length === 1 ? [groups.value[0].repo] : []) }, { immediate: true })
function toggleRepo(repo: string, open: boolean) {
  const s = new Set(openRepos.value)
  if (open) s.add(repo)
  else s.delete(repo)
  openRepos.value = s
}
const changes = (w: Worktree) => (w.dirty ?? 0) + (w.untracked ?? 0)

// Sessions: open ones newest first, then the archived ones in a closed group.
const goalSessions = computed(() => (goal.value ? allSessionsByGoal.value.get(goal.value.id) ?? [] : []))
const openSessions = computed(() => goalSessions.value.filter((c) => !c.archived))
const archived = computed(() => goalSessions.value.filter((c) => c.archived))
const archivedOpen = ref(false)
watch(() => goal.value?.id, () => { archivedOpen.value = false })
const tabbed = computed(() => new Set(openTabs.value))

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

const rowClass = "flex min-w-0 items-center gap-2.5 border-b px-3 outline-none last:border-b-0 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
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
          <h2 class="line-clamp-3 text-base leading-snug font-semibold" :title="plain(goal.title)">{{ plain(goal.title) }}</h2>
        </div>
      </header>

      <section v-if="record" :aria-label="record.label">
        <div class="prose-goal border-l-2 pl-3.5 text-sm text-foreground/80" v-html="record.html" />
      </section>

      <section v-if="ws.length" aria-labelledby="goal-tab-wt-h">
        <h3 id="goal-tab-wt-h" class="mb-1.5 text-[13px] font-semibold">Worktrees <span class="ml-1 font-normal text-muted-foreground tabular-nums">{{ ws.length }}</span></h3>
        <div class="overflow-hidden rounded-md border">
          <Collapsible v-for="g in groups" :key="g.repo" class="border-b last:border-b-0"
            :open="openRepos.has(g.repo)" @update:open="(o: boolean) => toggleRepo(g.repo, o)">
            <div class="flex h-9 items-center gap-2 px-3">
              <CollapsibleTrigger class="group/repo flex min-w-0 flex-1 items-center gap-2 self-stretch text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/repo:rotate-90" aria-hidden="true" />
                <span class="truncate font-semibold">{{ g.repo }}</span>
                <span class="sr-only">: {{ g.counts.map((c) => `${c.count} ${STAGE_LABEL[c.stage]}`).join(", ") }}</span>
              </CollapsibleTrigger>
              <Tooltip v-for="c in g.counts" :key="c.stage">
                <TooltipTrigger as-child>
                  <span class="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums" aria-hidden="true">
                    <span class="size-2 rounded-full" :class="stageMark(c.stage)" />{{ c.count }}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{ c.count }} {{ STAGE_LABEL[c.stage] }}</TooltipContent>
              </Tooltip>
            </div>
            <CollapsibleContent>
              <ul :aria-label="`Worktrees in ${g.repo}`" class="border-t">
                <li v-for="w in g.worktrees" :key="w.id">
                  <RouterLink :to="itemTo('worktree', w.id)" :class="[rowClass, 'h-8 pl-8 text-xs']">
                    <span class="size-2 shrink-0 rounded-full" :class="stageMark(stage(w))" aria-hidden="true" />
                    <span class="min-w-0 flex-1 truncate font-mono">{{ w.name }}</span>
                    <span v-if="changes(w)" class="shrink-0 text-state-cleanup-foreground">{{ plural(changes(w), "changed file") }}</span>
                    <span v-else class="max-w-[45%] shrink truncate text-muted-foreground">{{ trackModel(w, repoOf(w)).label }}</span>
                    <span class="w-14 shrink-0 text-right whitespace-nowrap text-muted-foreground tabular">{{ ago(w.last_activity) }}</span>
                  </RouterLink>
                </li>
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </section>

      <section aria-labelledby="goal-tab-sessions-h">
        <div class="mb-1.5 flex items-center">
          <h3 id="goal-tab-sessions-h" class="flex-1 text-[13px] font-semibold">Sessions</h3>
          <Button v-if="goal.goal" as-child variant="ghost" size="xs">
            <RouterLink :to="newSessionTo(goal.id)"><Plus />New session</RouterLink>
          </Button>
        </div>
        <p v-if="!openSessions.length" class="text-muted-foreground">No open sessions</p>
        <ul v-else aria-label="Open sessions" class="overflow-hidden rounded-md border">
          <li v-for="c in openSessions" :key="c.id">
            <RouterLink :to="sessionTo(c.id)" :aria-current="pageSessionId === c.id ? 'page' : undefined"
              :class="[rowClass, 'h-10', pageSessionId === c.id && 'bg-muted']">
              <StateGlyph :glyph="glyphOf(c)" :focusable="false" />
              <Tooltip v-if="c.agents[0]">
                <TooltipTrigger as-child><span class="flex"><HarnessLogo :agent="c.agents[0]" /></span></TooltipTrigger>
                <TooltipContent>{{ agentLabel(c.agents[0]) }}</TooltipContent>
              </Tooltip>
              <span class="min-w-0 flex-1 truncate" :class="glyphOf(c) === 'unread' && 'font-semibold'">{{ c.title }}</span>
              <IconTip v-if="tabbed.has(c.id)" :icon="MessagesSquare" label="Open as a tab" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
              <span class="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular">{{ ago(c.last_at) }}</span>
            </RouterLink>
          </li>
        </ul>
        <Collapsible v-if="archived.length" v-model:open="archivedOpen" class="mt-2">
          <CollapsibleTrigger class="group/arch flex items-center gap-1.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight class="size-3.5 transition-transform group-data-[state=open]/arch:rotate-90" aria-hidden="true" />
            Archived <span class="tabular-nums">{{ archived.length }}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul aria-label="Archived sessions" class="mt-1.5 overflow-hidden rounded-md border">
              <li v-for="c in archived" :key="c.id">
                <RouterLink :to="sessionTo(c.id)" :aria-current="pageSessionId === c.id ? 'page' : undefined"
                  :class="[rowClass, 'h-9 text-muted-foreground', pageSessionId === c.id && 'bg-muted']">
                  <StateGlyph glyph="archived" :focusable="false" />
                  <span class="min-w-0 flex-1 truncate">{{ c.title }}</span>
                  <span class="shrink-0 text-xs whitespace-nowrap tabular">{{ ago(c.last_at) }}</span>
                </RouterLink>
              </li>
            </ul>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </template>

    <p v-else-if="goalId" class="text-muted-foreground">Goal {{ goalId }} not found</p>
    <div v-else class="flex flex-col items-start gap-3">
      <p class="text-muted-foreground">This session has no goal.</p>
      <AttachGoalButton v-if="log.chat.project" :project="log.chat.project" :attached="[]" :disabled="busy" @pick="attach" />
    </div>
  </div>
</template>
