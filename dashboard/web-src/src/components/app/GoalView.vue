<script setup lang="ts">
// The goal page (spec 7): a header with the goal's title, status, ticket,
// More actions, and its short summary; the session cards row (the dotted New
// session card, then one small card per session attached to the goal); and the
// worktree graph. A small card opens the Queue card stack over the dimmed page,
// with the goal's open sessions as its pile. The stack keeps its own current
// card, so the Queue page's stays. As a card is addressed, its spot in the row
// shows it coming back.
import { computed, nextTick, onBeforeUnmount, ref } from "vue"
import { FocusScope } from "reka-ui"
import { Layers } from "@lucide/vue"
import EmptyState from "./EmptyState.vue"
import NewSessionCard from "./NewSessionCard.vue"
import GoalStatusSelect from "./GoalStatusSelect.vue"
import ProjectLink from "./ProjectLink.vue"
import QueueStack from "./QueueStack.vue"
import RowMenu from "./RowMenu.vue"
import SessionSmallCard from "./SessionSmallCard.vue"
import TicketLink from "./TicketLink.vue"
import WorktreeGraph from "./WorktreeGraph.vue"
import { ago, plain } from "@/lib/format"
import { goalMenu } from "@/lib/goalMenu"
import { UNDO_MS, goalPile, goalSessions, setAside } from "@/lib/queue"
import { asking } from "@/lib/queue-actions"
import { now, sessions } from "@/lib/store"
import { pageGoalId } from "@/lib/ui"
import type { Goal } from "@/lib/types"

const props = defineProps<{ goal: Goal }>()

/** The goal's worktrees: those its goal file lists and those its sessions wrote to (spec 10.2). */
const graphIds = computed(() => [...props.goal.worktree_ids, ...props.goal.session_worktrees])
const list = computed(() => goalSessions({ sessions: sessions.value }, props.goal.id))
// Reading the store's clock keeps the time current.
const updated = computed(() => (now.value && props.goal.summary ? `Updated ${ago(props.goal.summary.at)}` : ""))

// ---- the overlay -------------------------------------------------------------
const overlay = ref(false)
/** The card the stack opens on. */
const startId = ref<string | null>(null)
/**
 * A card the stack shows although it is not in the pile (a working session you
 * selected, or a reply you undid), until you archive or snooze it.
 */
const extra = ref<string | null>(null)
const pile = computed(() => goalPile(list.value, (s) => asking.value.has(s.id), now.value))
const stackSessions = computed(() => {
  const x = extra.value ? list.value.find((s) => s.id === extra.value) : undefined
  return x && !setAside(x, now.value) && !pile.value.some((s) => s.id === x.id) ? [x, ...pile.value] : pile.value
})
const stack = ref<InstanceType<typeof QueueStack> | null>(null)

/** The stack fills the place it fills on the Queue page: right of the icon rail, under the page header. */
const box = ref<Record<string, string>>({})
function place() {
  const main = document.getElementById("content")?.parentElement
  const header = main?.querySelector(":scope > header")
  box.value = { left: `${main?.getBoundingClientRect().left ?? 0}px`, top: `${header?.getBoundingClientRect().height ?? 0}px` }
}

function openCard(id: string) {
  place()
  extra.value = id
  startId.value = id
  overlay.value = true
  window.addEventListener("resize", place)
}
/** Focus starts on the overlay itself, not on a control: Tab then goes to the reply box, as on the Queue page. */
function focusOverlay(e: Event) {
  e.preventDefault()
  ;(e.currentTarget as HTMLElement | null)?.focus()
}
let closeTimer = 0
function close() {
  window.clearTimeout(closeTimer)
  overlay.value = false
  extra.value = null
  window.removeEventListener("resize", place)
  const id = startId.value
  void nextTick(() => document.querySelector<HTMLElement>(`[data-goal-card="${CSS.escape(id ?? "")}"] button`)?.focus())
}
onBeforeUnmount(() => { window.removeEventListener("resize", place); window.clearTimeout(closeTimer) })

/** The card whose spot shows it coming back; n restarts the motion for the same card. */
const returning = ref<{ id: string; n: number } | null>(null)
let returnTimer = 0
function onAddressed(id: string, left: number) {
  // The last card: the stack stays open, empty, while its action can be undone (Cmd+Z, or a write that fails, brings the card back).
  if (!left) {
    window.clearTimeout(closeTimer)
    closeTimer = window.setTimeout(() => { if (stack.value?.empty) close() }, UNDO_MS)
  }
  returning.value = { id, n: (returning.value?.n ?? 0) + 1 }
  window.clearTimeout(returnTimer)
  returnTimer = window.setTimeout(() => { returning.value = null }, 400)
}

let alive = true
onBeforeUnmount(() => { alive = false })
/** An undone reply's card shows on this page while you are still on it; else the Queue page shows it. */
function showReturned(id: string): boolean {
  if (!alive || pageGoalId.value !== props.goal.id || !list.value.some((s) => s.id === id)) return false
  if (!overlay.value) openCard(id)
  else {
    extra.value = id
    void nextTick(() => stack.value?.bringBack(id))
  }
  return true
}
</script>

<template>
  <article class="mt-6">
    <header>
      <div class="text-xs text-muted-foreground"><ProjectLink :slug="goal.project" /></div>
      <div class="mt-1.5 flex items-start gap-3">
        <h2 class="min-w-0 flex-1 text-2xl font-semibold leading-snug tracking-tight">{{ plain(goal.title) }}</h2>
        <div class="mt-1 shrink-0"><RowMenu :items="goalMenu(goal)" label="More actions" tip="More actions" /></div>
      </div>
      <div v-if="goal.goal" class="mt-3 flex flex-wrap items-center gap-3">
        <GoalStatusSelect :goal="goal" inline />
        <TicketLink :goal="goal" bare />
      </div>
      <p v-if="goal.summary" class="mt-3 max-w-3xl text-sm">
        {{ goal.summary.text }} <span class="text-muted-foreground">{{ updated }}</span>
      </p>
    </header>

    <ul class="mt-6 grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3" aria-label="Sessions">
      <li v-if="goal.goal" class="min-w-0"><NewSessionCard :goal="goal.id" /></li>
      <li v-for="s in list" :key="returning?.id === s.id ? `${s.id}.${returning.n}` : s.id" class="min-w-0"
        :data-goal-card="s.id" :class="returning?.id === s.id && 'goal-card-return'">
        <SessionSmallCard :session="s" @open="openCard(s.id)" />
      </li>
    </ul>

    <WorktreeGraph :ids="graphIds" />
  </article>

  <Teleport to="body">
    <!-- A dialog to the page's shortcuts, which stop under it; the stack's own keys still work. -->
    <!-- Focus stays inside; menus and dialogs opened from the stack take it over while they are open. -->
    <FocusScope v-if="overlay" as-child trapped loop @mount-auto-focus="focusOverlay" @unmount-auto-focus.prevent>
    <div data-goal-overlay role="dialog" aria-modal="true" data-state="open" :aria-label="plain(goal.title)" tabindex="-1" class="fixed inset-0 z-40 outline-none">
      <div class="goal-overlay-dim absolute inset-0 bg-black/30" aria-hidden="true" @click="close" />
      <div class="absolute right-0 bottom-0 flex flex-col" :style="box">
        <QueueStack ref="stack" own :sessions="stackSessions" :start="startId ?? undefined" active :show-returned="showReturned"
          @close="close" @addressed="onAddressed">
          <template #empty>
            <div class="px-6"><div class="rounded-xl bg-background">
              <EmptyState what="sessions" title="Queue" :icon="Layers" unfiltered />
            </div></div>
          </template>
        </QueueStack>
      </div>
    </div>
    </FocusScope>
  </Teleport>
</template>

<style>
/* The page under the overlay does not scroll. Its scrollbar gutter goes, as on the Queue page, so the card gets the same width. */
:root:has([data-goal-overlay]) { overflow: hidden; scrollbar-gutter: auto; }
.goal-overlay-dim { animation: goal-overlay-in 150ms ease-out; }
@keyframes goal-overlay-in { from { opacity: 0; } }
/* An addressed card shrinks back into its spot. */
.goal-card-return { animation: goal-card-return 260ms ease-out; }
@keyframes goal-card-return { from { opacity: 0; transform: scale(1.12); } }
@media (prefers-reduced-motion: reduce) {
  .goal-card-return { animation: goal-card-fade 150ms linear; }
  @keyframes goal-card-fade { from { opacity: 0; } }
}
</style>
