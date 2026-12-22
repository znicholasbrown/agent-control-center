<script setup lang="ts">
// A goal's details: its written record (next step, current state, sessions,
// the goal file file) on the left, and its status, progress, and facts on the
// right. The details panel shows it with columns that scroll on their own;
// the goal page (page) lets the page scroll and keeps the facts in view.
// Drag the line between the columns to share the width; the share is kept.
import TicketLink from "./TicketLink.vue"
import RefBadge from "@/components/app/RefBadge.vue"
import { isPending } from "@/lib/feedback"
import { computed, ref, watch } from "vue"
import { Copy, Loader2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import SessionRow from "./SessionRow.vue"
import WorktreeFacts from "./WorktreeFacts.vue"
import { ago, lastEvent } from "@/lib/format"
import { getJSON, repoOf, worktreesOf } from "@/lib/store"
import { openSessionsByGoal } from "@/lib/goal-state"
import { copy, setGoalStatus } from "@/lib/actions"
import { renderMarkdown } from "@/lib/markdown"
import { ACTION_ICON, BUCKET_ICON, STATUS_ICON } from "@/lib/icons"
import { sessionTo, newSessionTo } from "@/lib/ui"
import { RouterLink } from "vue-router"
import type { Goal } from "@/lib/types"

const props = defineProps<{ goal: Goal; page?: boolean }>()
const goal = computed(() => props.goal)
// Every worktree of the goal; the first carries the goal's own facts and actions.
const ws = computed(() => worktreesOf(goal.value))
const goalSessions = computed(() => openSessionsByGoal.value.get(goal.value.id) ?? [])
// The newest one: the panel offers to open it before a new one.
const latest = computed(() => goalSessions.value[0])

// The goal file file, loaded on demand and reloaded when the goal's file changes.
// A reload of the same goal keeps the current text on screen until the new
// text arrives, and keeps it when the text is the same, so nothing flashes.
const goalFile = ref<{ state: "idle" | "loading" | "error" | "ok"; text?: string; error?: string; id?: string }>({ state: "idle" })
async function loadGoalFile() {
  const id = goal.value?.goal ? goal.value.id : null
  if (!id) { goalFile.value = { state: "idle" }; return }
  if (goalFile.value.id !== id || goalFile.value.state !== "ok") goalFile.value = { state: "loading", id }
  try {
    const j = await getJSON<{ text: string }>(`/api/goal/file?id=${encodeURIComponent(id)}`)
    if (goal.value?.id !== id) return   // another goal opened while this one loaded
    if (goalFile.value.state !== "ok" || goalFile.value.text !== j.text) goalFile.value = { state: "ok", text: j.text, id }
  } catch (e) {
    if (goal.value?.id === id) goalFile.value = { state: "error", error: (e as Error).message, id }
  }
}
// One getter per value: a getter that returns a new array would count every
// snapshot as a change, and the drawer reloaded on each one.
watch([() => goal.value?.id, () => goal.value?.updated, () => goal.value?.status_raw], loadGoalFile, { immediate: true })
const rendered = computed(() => (goalFile.value.text ? renderMarkdown(goalFile.value.text) : null))

const STATUSES = ["active", "paused", "done", "abandoned"]
const status = computed({
  get: () => goal.value?.status_raw ?? "",
  set: (v: string) => { if (goal.value && v && v !== goal.value.status_raw) setGoalStatus(goal.value.id, v) },
})
const last = computed(() => lastEvent(goal.value, ws.value, goalSessions.value.map((s) => s.last_at), repoOf))

// The facts column's share of the panel's width, kept across visits.
const storedShare = Number(localStorage.getItem("acc.panelRailShare"))
const railShare = ref(storedShare > 0 && storedShare < 1 ? storedShare : 0.3)
const cols = ref<HTMLElement | null>(null)
function setShare(f: number) {
  railShare.value = Math.min(0.6, Math.max(0.18, Math.round(f * 1000) / 1000))
  localStorage.setItem("acc.panelRailShare", String(railShare.value))
}
function startSplit(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => {
    const r = cols.value?.getBoundingClientRect()
    if (r) setShare((r.right - ev.clientX) / r.width)
  }
  const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up) }
  handle.addEventListener("pointermove", move)
  handle.addEventListener("pointerup", up)
}
</script>

<template>
  <div ref="cols" :class="page ? 'sm:grid' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain sm:grid sm:overflow-hidden'"
    :style="{ gridTemplateColumns: `minmax(16rem, ${1 - railShare}fr) auto minmax(14rem, ${railShare}fr)` }">
    <!-- The written record -->
    <div class="flex min-w-0 flex-col gap-6 overflow-x-hidden pt-5 pb-8" :class="page ? 'pr-8' : 'px-6 sm:overflow-y-auto sm:overscroll-contain'">
      <ul v-if="goal.reasons.length" class="flex flex-col gap-1 rounded-lg border bg-muted/40 p-4 text-sm">
        <!-- Cleanup is housekeeping: shown plainly, with a broom, not as an alert. -->
        <li v-for="r in goal.reasons" :key="r.code + r.text" class="flex items-start gap-2">
          <component :is="BUCKET_ICON.dangling" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{{ r.text }}
        </li>
      </ul>
      <section v-if="goal.next_step">
        <h3 class="mb-1 text-xs font-medium text-muted-foreground">Next step</h3>
        <div class="prose-goal text-sm" v-html="renderMarkdown(goal.next_step).html" />
      </section>
      <section v-if="goal.current_state">
        <h3 class="mb-1 text-xs font-medium text-muted-foreground">Current state</h3>
        <div class="prose-goal text-sm" v-html="renderMarkdown(goal.current_state).html" />
      </section>
      <section v-if="goalSessions.length" :class="(goal.next_step || goal.current_state) && 'border-t pt-5'">
        <h3 class="mb-2 text-xs font-medium text-muted-foreground">Sessions</h3>
        <div class="@container overflow-hidden rounded-lg border bg-card">
          <SessionRow v-for="s in goalSessions" :key="s.id" :session="s" />
        </div>
      </section>
      <section v-if="goal.goal" :class="(goal.next_step || goal.current_state || goalSessions.length > 0) && 'border-t pt-5'">
        <h3 class="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground">
          Goal file <RefBadge size="sm" class="font-normal">{{ goal.goal_rel }}</RefBadge>
        </h3>
        <p v-if="goalFile.state === 'loading'" class="text-sm text-muted-foreground">Loading…</p>
        <div v-else-if="goalFile.state === 'error'" class="flex items-center gap-3 text-sm">
          <span>Could not load: {{ goalFile.error }}.</span>
          <Button variant="outline" size="sm" @click="loadGoalFile">Try again</Button>
        </div>
        <template v-else-if="rendered">
          <pre v-if="rendered.frontmatter" class="mb-3 whitespace-pre-wrap font-mono text-xs text-muted-foreground">{{ rendered.frontmatter }}</pre>
          <div class="prose-goal text-sm" v-html="rendered.html" />
        </template>
      </section>
    </div>

    <!-- Drag (or focus and use the arrow keys) to share the width between the columns.
         The share is a fraction, so both columns grow as the panel widens. -->
    <div role="separator" aria-orientation="vertical" aria-label="Resize the columns" tabindex="0"
      :aria-valuenow="Math.round((1 - railShare) * 100)" aria-valuemin="0" aria-valuemax="100"
      class="group/split relative hidden w-px cursor-col-resize bg-border outline-none sm:block"
      @pointerdown="startSplit" @keydown.left.prevent="setShare(railShare + 0.03)" @keydown.right.prevent="setShare(railShare - 0.03)">
      <span class="absolute inset-y-0 -left-1.5 w-3" aria-hidden="true" />
      <span class="absolute inset-y-0 -left-px w-[3px] bg-transparent transition-colors group-hover/split:bg-ring group-focus-visible/split:bg-ring" aria-hidden="true" />
    </div>
    <!-- Status, progress, and facts -->
    <aside aria-label="Goal facts" class="flex min-w-0 flex-col gap-6 overflow-x-hidden border-t px-5 pt-5 pb-8 sm:border-t-0"
      :class="page ? 'self-start sm:sticky sm:top-[calc(var(--header-h,4.5rem)+1rem)]' : 'bg-muted/30 sm:overflow-y-auto sm:overscroll-contain'">
      <section v-if="goal.goal">
        <label :for="`status-${goal.id}`" class="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          Status <Loader2 v-if="isPending(`goal:${goal.id}`)" class="size-3.5 animate-spin" aria-label="Saving" />
        </label>
        <Select v-model="status" :disabled="isPending(`goal:${goal.id}`)">
          <SelectTrigger :id="`status-${goal.id}`" class="w-full bg-background capitalize">
            <!-- Drawn here: the select's own value shows only the item's text, not its icon. -->
            <SelectValue :placeholder="goal.status_raw ? `Unknown: ${goal.status_raw}` : 'No status'">
              <span v-if="STATUS_ICON[status] && STATUSES.includes(status)" class="flex items-center gap-2">
                <component :is="STATUS_ICON[status]" class="size-4" aria-hidden="true" />{{ status }}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="st in STATUSES" :key="st" :value="st" class="capitalize"><component :is="STATUS_ICON[st]" aria-hidden="true" />{{ st }}</SelectItem>
          </SelectContent>
        </Select>
      </section>
      <WorktreeFacts v-for="(w, i) in ws" :key="w.id" :worktree="w" show-name :show-blocker="goal.bucket === 'archived'"
        :class="i > 0 && 'border-t pt-6'">
        <template v-if="i === 0" #facts>
          <template v-if="goal.goal">
            <dt>Ticket</dt>
            <dd><TicketLink :goal="goal" /></dd>
          </template>
          <template v-if="last"><dt>Updated</dt><dd>{{ ago(last.at) }} <span class="text-muted-foreground">({{ last.what.toLowerCase() }})</span></dd></template>
        </template>
        <template v-if="i === 0" #actions>
          <Button v-if="latest?.resume" variant="outline" size="sm" class="bg-background" :title="`From the session active ${ago(latest.last_at)}`" @click="copy(latest.resume)"><Copy />Copy resume command</Button>
          <Button v-if="latest" as-child variant="outline" size="sm" class="bg-background"><RouterLink :to="sessionTo(latest.id)"><component :is="ACTION_ICON.session" />Open session</RouterLink></Button>
          <Button v-if="goal.goal" as-child variant="outline" size="sm" class="bg-background"><RouterLink :to="newSessionTo(goal.id)"><component :is="ACTION_ICON.newSession" />New session</RouterLink></Button>
        </template>
      </WorktreeFacts>
      <template v-if="!ws.length">
        <!-- A goal with no worktree: only the goal's own facts. -->
        <dl class="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm [&_dt]:text-muted-foreground">
          <template v-if="goal.goal"><dt>Worktree</dt><dd class="text-muted-foreground">None</dd></template>
          <template v-if="goal.goal">
            <dt>Ticket</dt>
            <dd class="min-w-0"><TicketLink :goal="goal" /></dd>
          </template>
          <template v-if="last"><dt>Updated</dt><dd class="min-w-0">{{ ago(last.at) }} <span class="text-muted-foreground">({{ last.what.toLowerCase() }})</span></dd></template>
        </dl>
        <div v-if="latest?.resume || goal.goal" class="flex flex-col items-start gap-2">
          <Button v-if="latest?.resume" variant="outline" size="sm" class="bg-background" :title="`From the session active ${ago(latest.last_at)}`" @click="copy(latest.resume)"><Copy />Copy resume command</Button>
          <Button v-if="latest" as-child variant="outline" size="sm" class="bg-background"><RouterLink :to="sessionTo(latest.id)"><component :is="ACTION_ICON.session" />Open session</RouterLink></Button>
          <Button v-if="goal.goal" as-child variant="outline" size="sm" class="bg-background"><RouterLink :to="newSessionTo(goal.id)"><component :is="ACTION_ICON.newSession" />New session</RouterLink></Button>
        </div>
      </template>
    </aside>
  </div>
</template>
