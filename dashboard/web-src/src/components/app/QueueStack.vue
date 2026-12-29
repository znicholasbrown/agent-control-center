<script setup lang="ts">
// A pile of sessions as one large card at a time (spec 6): the Queue page's
// stack, and the overlay over a goal page. The card's size depends only on the
// window: the bands around it are fixed. The top and left key tabs lie over the
// page header and the icon rail, and fade out while you use those. Keys:
// Left and Right mark the card read and move, with no ends (after the last card
// comes the first; a single card only moves a little and comes back),
// Shift+Left snoozes, Down archives (twice: with no dialog), Up starts a
// follow-up session, Shift+Up a new one, Cmd or Ctrl+Z undoes, and Esc closes a
// stack that can close. While the card asks a question, 1 to 9 pick a choice and
// Enter goes to the next question or sends.
//
// Motion: the next card grows out of the pile under the card, and the pile moves
// up. A sent card leaves up, an archived one down, a snoozed one left, and one
// you page past right; paging back brings it in from there.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { Archive, ArchiveX, ArrowLeft, ArrowRight, Clock, Layers, MessageSquarePlus, Plus, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import NewSessionForm from "@/components/app/NewSessionForm.vue"
import ProjectIcon from "@/components/app/ProjectIcon.vue"
import QueueCard from "@/components/app/QueueCard.vue"
import QueueKeyTab, { type KeyAction } from "@/components/app/QueueKeyTab.vue"
import SnoozeMenu from "@/components/app/SnoozeMenu.vue"
import StateGlyph from "@/components/app/StateGlyph.vue"
import { readDraft, writeDraft } from "@/lib/drafts"
import { ago } from "@/lib/format"
import { overlayOpen } from "@/lib/keyboard"
import { glyphOf, markSeen } from "@/lib/last-seen"
import { doublePress, keepCurrent, nextInPile, snoozeTime, stepIndex, type SnoozeRule } from "@/lib/queue"
import { currentId as queueCurrent, front as queueFront, held, holdReply, inNav, remember, startInQueue, undoLast, type ReplyPayload } from "@/lib/queue-actions"
import { snoozeSessions } from "@/lib/session-api"
import { archive, sessionWrite, unarchive } from "@/lib/session-tabs"
import { ApiError, fetchState, getJSON, post, projects, sessions as allSessions } from "@/lib/store"
import { confirm, confirmState, open } from "@/lib/ui"
import type { Session } from "@/lib/types"

const props = defineProps<{
  /** The pile, already in order. */
  sessions: Session[]
  /** The card the stack opens on; the first one when unset. */
  start?: string
  /** Keys are handled only while true. */
  active: boolean
  /** The @close listener. Only with one does the stack show Close and take Esc. */
  onClose?: () => void
  /** Keeps its own current card, so the Queue page's current card stays as it was (the goal page's overlay). */
  own?: boolean
  /** Shows a card whose sent reply was undone; false, or none given, lets the Queue page show it. */
  showReturned?: (id: string) => boolean
}>()
/** An archive, a snooze, or a sent reply moved this card off; `left` is the number of cards still in the stack. */
const emit = defineEmits<{ addressed: [id: string, left: number] }>()
// Read once: a stack does not switch between its own state and the Queue page's.
const currentId = props.own ? ref<string | null>(null) : queueCurrent
const front = props.own ? ref<string | null>(null) : queueFront

// ---- the pile --------------------------------------------------------------
/** Sessions that an action took away, until the snapshot says so too. */
const leaving = ref(new Set<string>())
const pile = computed(() => props.sessions.filter((s) => !leaving.value.has(s.id)))
// Each time the stack becomes active, it opens on `start`.
watch(() => props.active, (active) => {
  if (!active) return
  const id = props.start ?? props.sessions[0]?.id
  if (!id) return
  if (id !== front.value) front.value = null
  currentId.value = id
}, { immediate: true })
const index = computed(() => keepCurrent(pile.value, currentId.value))
const current = computed(() => pile.value[index.value] ?? null)
// While a card that was put on top is not in the snapshot yet, it stays the one to show.
watch([() => current.value?.id, front], ([id]) => { if (props.active && id && (!front.value || id === front.value)) currentId.value = id }, { immediate: true })
const behind = computed(() => nextInPile(pile.value, index.value, 3))
const projectOf = (s: Session) => projects.value.find((p) => p.slug === s.project)

// ---- moves -----------------------------------------------------------------
/** How the card leaves: paged past ("next"), put back under ("prev"), or addressed (up, down, left). */
const direction = ref<"next" | "prev" | "up" | "down" | "left">("next")
const layout = ref<HTMLElement | null>(null)
/** With no other card: the card and its tabs move a little that way, and spring back. */
function nudge(by: -1 | 1) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
  const x = (px: number) => `translateX(${by * px}px)`
  layout.value?.animate([
    { transform: x(0), easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
    { transform: x(12), offset: 0.3, easing: "cubic-bezier(0.4, 0, 0.3, 1)" },
    { transform: x(-3), offset: 0.7, easing: "ease-out" },
    { transform: x(0) },
  ], 420)
}
function step(by: -1 | 1) {
  const s = current.value
  if (!s) return
  markSeen(s.id, s.last_at)
  if (pile.value.length < 2) return nudge(by)
  const next = pile.value[stepIndex(index.value, by, pile.value.length)]
  direction.value = by === 1 ? "next" : "prev"
  front.value = null
  currentId.value = next.id
}
/** Leaves the current card for the next one. */
function advance(to: typeof direction.value) {
  const [next] = nextInPile(pile.value, index.value, 1)
  direction.value = to
  front.value = null
  currentId.value = next?.id ?? null
}

/** Takes a card out of the pile while its write runs; resolves with the write's result. */
function takeAway(id: string, to: typeof direction.value, write: () => Promise<boolean>): Promise<boolean> {
  if (current.value?.id === id) advance(to)
  leaving.value = new Set(leaving.value).add(id)
  emit("addressed", id, pile.value.length)
  const writing = write()
  void writing.then(async (ok) => {
    await fetchState()
    leaving.value = new Set([...leaving.value].filter((x) => x !== id))
    if (!ok) currentId.value = id
  })
  return writing
}
/** Puts a card back on top, once the snapshot shows that its action is undone. */
function bringBack(id: string) {
  leaving.value = new Set([...leaving.value].filter((x) => x !== id))
  front.value = id
  currentId.value = id
}
defineExpose({ bringBack, empty: computed(() => !current.value) })
/** Cmd+Z after an archive or a snooze. The reverse write starts only when the first one ended, so they cannot cross. */
function rememberReverse(id: string, writing: Promise<boolean>, reverse: () => Promise<boolean>) {
  remember(async () => {
    if (!(await writing) || !(await reverse())) return
    await fetchState()
    bringBack(id)
  })
}

function archiveNow(id: string) {
  rememberReverse(id, takeAway(id, "down", () => archive([id])), () => unarchive([id]))
}
let askingArchive = false
async function askArchive() {
  const s = current.value
  if (!s) return
  askingArchive = true
  const r = await confirm({ title: "Archive session", paragraphs: [s.title], ok: "Archive" })
  askingArchive = false
  if (r.ok) archiveNow(s.id)
}
/** The second Down: confirms the open dialog. */
function confirmArchive() {
  const req = confirmState.value
  if (!req) return
  confirmState.value = null
  req.resolve({ ok: true, checked: [] })
}

// The last snooze choice is kept on the server. RULE_KEY is where this browser kept it before.
const RULE_KEY = "acc.queue.snoozeRule"
const lastRule = ref<SnoozeRule>("1h")
/** True after a snooze on this page: that choice is newer than a late answer. */
let ruleChosen = false
const saveRule = (rule: SnoozeRule) => post("/api/settings/queue", { snooze_rule: rule })
function localRule(): SnoozeRule | null {
  try {
    return JSON.parse(localStorage.getItem(RULE_KEY) ?? "null") as SnoozeRule | null
  } catch {
    return null
  }
}
async function loadRule() {
  const saved = (await getJSON<{ queue: { snooze_rule: SnoozeRule | null } }>("/api/settings")).queue.snooze_rule
  if (ruleChosen) return
  const old = saved ? null : localRule()
  const rule = saved ?? old
  if (rule) lastRule.value = rule
  // The server refuses a value that this page did not write; that one is dropped too.
  if (old) await saveRule(old).catch((e) => { if (!(e instanceof ApiError && e.status === 400)) throw e })
  localStorage.removeItem(RULE_KEY)
}
// With no answer, the default stays and the old value waits for the next load.
onMounted(() => void loadRule().catch(() => {}))
const snoozeOpen = ref(false)
function snooze(rule: SnoozeRule) {
  const id = current.value?.id
  const until = snoozeTime(rule, new Date())
  if (!id || !until) return
  lastRule.value = rule
  ruleChosen = true
  void saveRule(rule).catch(() => {})
  const writing = takeAway(id, "left", () => sessionWrite(() => snoozeSessions([id], until.toISOString())))
  rememberReverse(id, writing, () => sessionWrite(() => snoozeSessions([id], null)))
}

/** How long a sent card shows as sending before it leaves. */
const SENDING_BEAT_MS = 450
function onSent(s: Session, reply: ReplyPayload) {
  holdReply(s.id, reply, props.showReturned)
  // The delay also lets the reply box clear its draft before the card goes.
  // The last card stays on show as sending; it is addressed all the same.
  window.setTimeout(() => {
    if (current.value?.id !== s.id || !held.value.has(s.id)) return
    if (pile.value.length > 1) advance("up")
    emit("addressed", s.id, pile.value.length - 1)
  }, SENDING_BEAT_MS)
}

// ---- new session ------------------------------------------------------------
/** The open form: a follow-up of a session (its project, its goal, its logs), or a session on its own. */
const starting = ref<{ from: string | null; project: string } | null>(null)
const startGoals = ref<string[]>([])
/** The session whose logs the agent gets; you can take it off in the form. */
const follows = ref<string | null>(null)
const startError = ref<string | null>(null)
const startKey = computed(() => (starting.value?.from ? `followup.${starting.value.from}` : "queue-new"))
const startOpen = computed({ get: () => !!starting.value, set: (v: boolean) => { if (!v) starting.value = null } })
function openForm(from: string | null, project: string | null, goals: string[]) {
  startError.value = null
  startGoals.value = goals
  follows.value = from
  starting.value = { from, project: project ?? "" }
}
/** Drafts from before began with a link to the session. The session is its own part of the form now. */
function dropLink(key: string, id: string) {
  const d = readDraft(key) as { text?: unknown } | null
  if (typeof d?.text !== "string") return
  const link = d.text.match(/^https?:\/\/\S+\/sessions\/(\S+)\s*/)
  if (link?.[1] !== encodeURIComponent(id)) return
  const text = d.text.slice(link[0].length)
  writeDraft(key, text ? { ...d, text } : null)
}
function openFollowUp() {
  const s = current.value
  if (!s) return
  dropLink(`followup.${s.id}`, s.id)
  openForm(s.id, s.project, s.goals.slice(0, 1))
}
/** In the project of the current card; with none, of the newest session. */
function openNew() {
  const open = projects.value.filter((p) => p.status !== "done").map((p) => p.slug)
  const wanted = [current.value?.project, ...allSessions.value.map((s) => s.project)].find((p) => p && open.includes(p))
  openForm(null, wanted ?? open[0] ?? null, [])
}
// A goal of another project does not stay attached.
watch(() => starting.value?.project, (p) => { startGoals.value = startGoals.value.filter((g) => g.startsWith(`${p}/`)) })
/** The new session shows as the current card: you stay in the stack. */
async function start(b: ReplyPayload) {
  if (!starting.value) return
  const key = startKey.value
  direction.value = "up"
  await startInQueue(starting.value.project, startGoals.value, follows.value, b, props.showReturned)
  writeDraft(key, null)
  starting.value = null
}
function focusEnd(e: Event) {
  const box = (e.target as HTMLElement).querySelector("textarea")
  if (!box) return
  e.preventDefault()
  box.focus()
  box.setSelectionRange(box.value.length, box.value.length)
}

// ---- keys ------------------------------------------------------------------
const card = ref<InstanceType<typeof QueueCard> | null>(null)
const root = ref<HTMLElement | null>(null)
/** A menu or dialog is open above the stack. An overlay that holds the stack does not count. */
const covered = () => overlayOpen(root.value)
const press = doublePress()
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
}
function onKey(e: KeyboardEvent) {
  if (!props.active) return
  if (e.key === "Escape") {
    // Open menus and dialogs close themselves; else Esc leaves the reply box, then closes the stack.
    // One that closed on this key press shows only as defaultPrevented.
    if (e.defaultPrevented || covered()) return
    if (typing(e.target)) (e.target as HTMLElement).blur()
    else props.onClose?.()
    return
  }
  if (e.metaKey || e.ctrlKey) {
    if (e.key.toLowerCase() !== "z" || e.shiftKey || e.altKey || typing(e.target) || covered()) return
    e.preventDefault()
    undoLast()
    return
  }
  if (e.altKey) return
  // Focus on no control (the page, or an overlay that holds the stack): Tab goes to the reply box.
  const resting = e.target === document.body || (e.target instanceof HTMLElement && !!root.value && e.target.contains(root.value))
  if (e.key === "Tab" && !e.shiftKey && resting && !covered()) {
    const c = card.value
    if (!c) return
    e.preventDefault()
    c.focusReply()
    return
  }
  // A question in the reply box: a number picks its choice, and Enter goes on.
  if (!e.shiftKey && !e.repeat && !typing(e.target) && !covered() && !e.defaultPrevented) {
    if (/^[1-9]$/.test(e.key) && card.value?.choose(Number(e.key))) { e.preventDefault(); return }
    if (e.key === "Enter" && resting && card.value?.submitAnswer()) { e.preventDefault(); return }
  }
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || e.repeat) return
  if (e.shiftKey && e.key !== "ArrowLeft" && e.key !== "ArrowUp") return
  if (typing(e.target)) return
  const second = press(e.shiftKey ? `Shift+${e.key}` : e.key, e.timeStamp) === 2
  // The second Down acts although the first one opened a dialog.
  if (second && e.key === "ArrowDown" && askingArchive) { e.preventDefault(); confirmArchive(); return }
  if (covered() || e.defaultPrevented) return
  e.preventDefault()
  if (e.shiftKey && e.key === "ArrowUp") openNew()
  else if (e.shiftKey) { if (current.value) snoozeOpen.value = true }
  else if (e.key === "ArrowLeft") step(-1)
  else if (e.key === "ArrowRight") step(1)
  else if (e.key === "ArrowDown") void askArchive()
  else openFollowUp()
}
onMounted(() => window.addEventListener("keydown", onKey))
onBeforeUnmount(() => window.removeEventListener("keydown", onKey))

// ---- key tabs ----------------------------------------------------------------
/** The tabs lie over the edge of the navigation: they fade out while you use it. The overlay covers the navigation. */
const tabsHidden = computed(() => !props.own && inNav.value)
const topActions = computed<KeyAction[]>(() => [
  { label: "Follow-up session", icon: Plus, keys: ["↑"], run: openFollowUp },
  { label: "New session", icon: MessageSquarePlus, keys: ["⇧", "↑"], run: openNew },
])
const leftActions = computed<KeyAction[]>(() => [
  { label: "Previous", icon: ArrowLeft, keys: ["←"], run: () => step(-1) },
  { label: "Snooze", icon: Clock, keys: ["⇧", "←"], run: () => { snoozeOpen.value = true } },
])
const rightActions = computed<KeyAction[]>(() => [
  { label: "Next", icon: ArrowRight, keys: ["→"], run: () => step(1) },
])
const bottomActions = computed<KeyAction[]>(() => [
  { label: "Archive session", icon: Archive, keys: ["↓"], run: () => void askArchive() },
  { label: "Archive with no dialog", icon: ArchiveX, keys: ["↓", "↓"], run: () => { if (current.value) archiveNow(current.value.id) } },
])
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1 flex-col">
    <Tooltip v-if="onClose">
      <TooltipTrigger as-child>
        <!-- Over the page header, which the overlay dims: the card has no room for it. -->
        <Button variant="outline" size="sm" class="absolute -top-11 right-3 z-20" aria-label="Close" @click="onClose?.()">
          <X aria-hidden="true" /><Kbd>Esc</Kbd>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">Close</TooltipContent>
    </Tooltip>
    <slot v-if="!current" name="empty" :new-session="openNew" />
    <div v-else ref="layout" class="grid min-h-0 flex-1 grid-cols-[10px_minmax(0,1fr)_46px] grid-rows-[10px_minmax(0,1fr)_82px]">
      <div class="z-10 col-start-2 row-start-1 flex h-2.5 items-end justify-center">
        <QueueKeyTab side="top" :actions="topActions" :hidden="tabsHidden" class="relative top-px" />
      </div>
      <div class="z-10 col-start-1 row-start-2 flex w-2.5 items-center justify-end">
        <SnoozeMenu v-model:open="snoozeOpen" :last="lastRule" @pick="snooze">
          <QueueKeyTab side="left" :actions="leftActions" :hidden="tabsHidden" class="relative left-px shrink-0" />
        </SnoozeMenu>
      </div>
      <div class="relative col-start-2 row-start-2 min-h-0">
        <Transition :name="`queue-card-${direction}`">
          <div :key="current.id" class="absolute inset-0">
            <QueueCard ref="card" :session="current" @open-goal="(g) => open('goal', g)" @sent="(_text, reply) => onSent(current!, reply)" />
          </div>
        </Transition>
      </div>
      <div class="z-10 col-start-3 row-start-2 flex items-center justify-start">
        <QueueKeyTab side="right" :actions="rightActions" :hidden="tabsHidden" class="relative right-px" />
      </div>
      <!-- The pile: the edges of the next cards. Their text stays clear of the tab in the middle. -->
      <TransitionGroup tag="ul" name="queue-row" class="relative col-start-2 row-start-3 flex flex-col" :class="direction === 'prev' && 'queue-rows-back'" aria-label="Next in the queue">
        <li v-for="(s, i) in behind" :key="s.id" class="flex h-6 shrink-0 items-center gap-2 rounded-b-xl border border-t-0 bg-background px-3 text-[13px] text-muted-foreground shadow-xs"
          :style="{ marginInline: `${(i + 1) * 14}px`, zIndex: behind.length - i }">
          <StateGlyph :glyph="glyphOf(s)" />
          <ProjectIcon v-if="projectOf(s)" :project="projectOf(s)!" />
          <span class="min-w-0 max-w-[calc(50%-150px)] truncate">{{ s.title }}</span>
          <span class="ml-auto shrink-0 tabular-nums">{{ ago(s.last_at) }}</span>
        </li>
      </TransitionGroup>
      <div class="z-10 col-start-2 row-start-3 flex items-start justify-center self-start justify-self-center">
        <QueueKeyTab side="bottom" :actions="bottomActions" :hidden="tabsHidden" class="relative -top-px" />
      </div>
      <div class="col-start-3 row-start-3 flex justify-end pt-1.5 pr-1.5">
        <Tooltip>
          <TooltipTrigger as-child>
            <span tabindex="0" role="img" :aria-label="`Queue, ${pile.length} ${pile.length === 1 ? 'session' : 'sessions'}`"
              class="inline-flex h-fit shrink-0 items-center gap-1 rounded-full bg-foreground px-2 py-1 text-xs font-semibold text-background tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Layers class="size-3.5" aria-hidden="true" />{{ pile.length }}
            </span>
          </TooltipTrigger>
          <TooltipContent side="left">Queue, {{ pile.length }} {{ pile.length === 1 ? "session" : "sessions" }}</TooltipContent>
        </Tooltip>
      </div>
    </div>

    <Dialog v-model:open="startOpen">
      <DialogContent class="max-h-[90vh] gap-4 overflow-y-auto p-6 sm:max-w-[780px]" @open-auto-focus="focusEnd">
        <DialogTitle>{{ starting?.from ? "Follow-up session" : "New session" }}</DialogTitle>
        <DialogDescription class="sr-only">The first message of the new session</DialogDescription>
        <NewSessionForm v-if="starting" v-model:project="starting.project" v-model:attached="startGoals" v-model:follows="follows" v-model:error="startError"
          :draft-key="startKey" :send="start" />
      </DialogContent>
    </Dialog>
  </div>
</template>

<style>
/* A card that leaves goes on top, fast at the end; the next one grows from the pile and settles.
   Both stay opaque for most of the way, so their texts do not mix. */
:where([class*="queue-card-"][class*="-enter-active"]) { transition: transform 440ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 90ms linear; transform-origin: bottom center; }
:where([class*="queue-card-"][class*="-leave-active"]) { z-index: 1; transition: transform 340ms cubic-bezier(0.45, 0, 0.8, 0.5), opacity 180ms linear 160ms; }
/* An addressed card starts to leave before the next one comes. */
.queue-card-up-enter-active, .queue-card-down-enter-active, .queue-card-left-enter-active { transition-delay: 90ms; }
.queue-card-next-enter-from, .queue-card-up-enter-from, .queue-card-down-enter-from, .queue-card-left-enter-from,
.queue-card-prev-leave-to { opacity: 0; transform: translateY(26%) scale(0.86); }
.queue-card-prev-leave-active { z-index: 0; transition: transform 340ms cubic-bezier(0.45, 0, 0.8, 0.5), opacity 90ms linear 250ms; transform-origin: bottom center; }
.queue-card-prev-enter-active { z-index: 1; }
.queue-card-next-leave-to, .queue-card-prev-enter-from { opacity: 0; transform: translateX(45%) scale(0.94); }
.queue-card-left-leave-to { opacity: 0; transform: translateX(-45%) scale(0.94); }
.queue-card-up-leave-to { opacity: 0; transform: translateY(-65%) scale(0.86); }
.queue-card-down-leave-to { opacity: 0; transform: translateY(55%) scale(0.8); }

/* The pile: the first row goes up into the card, the others move up, and a new one comes in under them. */
.queue-row-move, .queue-row-enter-active { transition: transform 380ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 300ms ease-out; }
.queue-row-leave-active { position: absolute; inset-inline: 0; top: 0; transition: transform 240ms ease-in, opacity 240ms ease-in; }
.queue-row-enter-from { opacity: 0; transform: translateY(20px); }
.queue-row-leave-to { opacity: 0; transform: translateY(-20px); }
.queue-rows-back .queue-row-enter-from { transform: translateY(-20px); }
.queue-rows-back .queue-row-leave-active { top: auto; bottom: 0; }
.queue-rows-back .queue-row-leave-to { transform: translateY(20px); }
@media (prefers-reduced-motion: reduce) {
  [class*="queue-"][class*="-enter-active"], [class*="queue-"][class*="-leave-active"] { transition: opacity 150ms linear; transition-delay: 0ms; }
  [class*="queue-"][class*="-enter-from"], [class*="queue-"][class*="-leave-to"] { transform: none !important; }
  .queue-row-move { transition: none; }
}
</style>
