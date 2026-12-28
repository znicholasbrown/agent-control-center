<script setup lang="ts">
// A pile of sessions as one large card at a time (spec 6): the Queue page's
// stack, and the overlay over a goal page. The card's size depends only on the
// window: the bands around it for the key tabs and the pile are fixed. Keys:
// Left and Right move, Shift+Left snoozes, Down archives (twice: with no
// dialog), Up starts a follow-up session (twice: with no goal), Cmd or Ctrl+Z
// undoes, and Esc closes a stack that can close. While the card asks a question,
// 1 to 9 pick a choice and Enter goes to the next question or sends.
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
import { glyphOf } from "@/lib/last-seen"
import { DOUBLE_PRESS_MS, doublePress, keepCurrent, snoozeTime, type SnoozeRule } from "@/lib/queue"
import { currentId as queueCurrent, front as queueFront, held, holdReply, remember, undoLast, type ReplyPayload } from "@/lib/queue-actions"
import { newSession, snoozeSessions, type Attachments } from "@/lib/session-api"
import { archive, sessionWrite, unarchive } from "@/lib/session-tabs"
import { ApiError, fetchState, getJSON, post, projects } from "@/lib/store"
import { confirm, confirmState, open, router, sessionTo } from "@/lib/ui"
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
// While an undone card is not in the snapshot yet, it stays the one to show.
watch(() => current.value?.id, (id) => { if (props.active && id && (!front.value || id === front.value)) currentId.value = id }, { immediate: true })
const behind = computed(() => pile.value.slice(index.value + 1, index.value + 4))
const projectOf = (s: Session) => projects.value.find((p) => p.slug === s.project)

// ---- moves -----------------------------------------------------------------
/** The direction the card leaves in; the next one comes from the other side. */
const direction = ref<"left" | "right" | "up" | "down">("right")
function step(by: -1 | 1) {
  const next = pile.value[index.value + by]
  if (!next) return
  direction.value = by === 1 ? "right" : "left"
  front.value = null
  currentId.value = next.id
}
/** Leaves the current card for its neighbor. */
function advance(to: typeof direction.value) {
  const next = pile.value[index.value + 1] ?? pile.value[index.value - 1]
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
  holdReply(s.id, s.title, reply, props.showReturned)
  // The delay also lets the reply box clear its draft before the card goes.
  // The last card stays on show as sending; it is addressed all the same.
  window.setTimeout(() => {
    if (current.value?.id !== s.id || !held.value.has(s.id)) return
    if (pile.value.length > 1) advance("up")
    emit("addressed", s.id, pile.value.length - 1)
  }, SENDING_BEAT_MS)
}

// ---- follow-up session -----------------------------------------------------
const followUp = ref<{ from: string; project: string } | null>(null)
const followGoals = ref<string[]>([])
const followError = ref<string | null>(null)
const followKey = computed(() => `followup.${followUp.value?.from}`)
const followOpen = computed({ get: () => !!followUp.value, set: (v: boolean) => { if (!v) followUp.value = null } })
function openFollowUp(withGoal: boolean) {
  const s = current.value
  if (!s) return
  const key = `followup.${s.id}`
  // The first message carries a link to the session it follows.
  if (!readDraft(key)) writeDraft(key, { text: `${location.origin}${router.resolve(sessionTo(s.id)).path}\n\n`, agent: null, model: null })
  followError.value = null
  followGoals.value = withGoal ? s.goals.slice(0, 1) : []
  followUp.value = { from: s.id, project: s.project ?? "" }
}
// A goal of another project does not stay attached.
watch(() => followUp.value?.project, (p) => { followGoals.value = followGoals.value.filter((g) => g.startsWith(`${p}/`)) })
async function startFollowUp(b: { agent: string; model?: string; message: string } & Attachments) {
  if (!followUp.value) return
  try {
    const id = await newSession({ project: followUp.value.project, goals: followGoals.value, agent: b.agent, model: b.model, message: b.message, images: b.images, files: b.files })
    writeDraft(followKey.value, null)
    followUp.value = null
    void router.push(sessionTo(id))
  } catch (e) {
    if (e instanceof ApiError && e.id) {
      followUp.value = null
      void router.push({ ...sessionTo(e.id), state: { sendError: e.message } })
      return
    }
    throw e
  }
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
/** When the keyboard Up opened the follow-up form; a second Up within the window takes its goal off. */
let upOpened: number | null = null
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
}
function onKey(e: KeyboardEvent) {
  if (!props.active) return
  const opened = upOpened
  upOpened = null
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
  if (e.shiftKey && e.key !== "ArrowLeft") return
  // The only arrow that acts in a text field: the second Up of the double press that opened the form.
  if (e.key === "ArrowUp" && followUp.value && opened !== null && e.timeStamp - opened <= DOUBLE_PRESS_MS) {
    e.preventDefault()
    followGoals.value = []
    return
  }
  if (typing(e.target)) return
  const second = press(e.shiftKey ? `Shift+${e.key}` : e.key, e.timeStamp) === 2
  // The second Down acts although the first one opened a dialog.
  if (second && e.key === "ArrowDown" && askingArchive) { e.preventDefault(); confirmArchive(); return }
  if (covered() || e.defaultPrevented) return
  e.preventDefault()
  if (e.shiftKey) { if (current.value) snoozeOpen.value = true }
  else if (e.key === "ArrowLeft") step(-1)
  else if (e.key === "ArrowRight") step(1)
  else if (e.key === "ArrowDown") void askArchive()
  else {
    openFollowUp(true)
    upOpened = e.timeStamp
  }
}
onMounted(() => window.addEventListener("keydown", onKey))
onBeforeUnmount(() => window.removeEventListener("keydown", onKey))

// ---- key tabs ----------------------------------------------------------------
const topActions = computed<KeyAction[]>(() => [
  { label: "Follow-up session", icon: Plus, keys: ["↑"], run: () => openFollowUp(true) },
  { label: "New session", icon: MessageSquarePlus, keys: ["↑", "↑"], run: () => openFollowUp(false) },
])
const leftActions = computed<KeyAction[]>(() => [
  { label: "Previous", icon: ArrowLeft, keys: ["←"], run: () => step(-1), disabled: index.value <= 0 },
  { label: "Snooze", icon: Clock, keys: ["⇧", "←"], run: () => { snoozeOpen.value = true } },
])
const rightActions = computed<KeyAction[]>(() => [
  { label: "Next", icon: ArrowRight, keys: ["→"], run: () => step(1), disabled: index.value >= pile.value.length - 1 },
])
const bottomActions = computed<KeyAction[]>(() => [
  { label: "Archive session", icon: Archive, keys: ["↓"], run: () => void askArchive() },
  { label: "Archive with no dialog", icon: ArchiveX, keys: ["↓", "↓"], run: () => { if (current.value) archiveNow(current.value.id) } },
])
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <Tooltip v-if="onClose">
      <TooltipTrigger as-child>
        <Button variant="ghost" size="sm" class="absolute top-2 right-2 z-20 text-muted-foreground" aria-label="Close" @click="onClose?.()">
          <X aria-hidden="true" /><Kbd>Esc</Kbd>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">Close</TooltipContent>
    </Tooltip>
    <slot v-if="!current" name="empty" />
    <div v-else class="grid min-h-0 flex-1 grid-cols-[96px_minmax(0,1fr)_96px] grid-rows-[52px_minmax(0,1fr)_112px]">
      <div class="z-10 col-start-2 row-start-1 flex items-end justify-center">
        <QueueKeyTab side="top" :actions="topActions" class="relative top-px" />
      </div>
      <div class="z-10 col-start-1 row-start-2 flex items-center justify-end">
        <SnoozeMenu v-model:open="snoozeOpen" :last="lastRule" @pick="snooze">
          <QueueKeyTab side="left" :actions="leftActions" class="relative left-px" />
        </SnoozeMenu>
      </div>
      <div class="relative col-start-2 row-start-2 min-h-0">
        <Transition :name="`queue-${direction}`">
          <div :key="current.id" class="absolute inset-0">
            <QueueCard ref="card" :session="current" @open-goal="(g) => open('goal', g)" @sent="(_text, reply) => onSent(current!, reply)" />
          </div>
        </Transition>
      </div>
      <div class="z-10 col-start-3 row-start-2 flex items-center justify-start">
        <QueueKeyTab side="right" :actions="rightActions" class="relative right-px" />
      </div>
      <!-- The pile: the edges of the next cards. Their text stays clear of the tab in the middle. -->
      <ul class="col-start-2 row-start-3 flex flex-col" aria-label="Next in the queue">
        <li v-for="(s, i) in behind" :key="s.id" class="flex h-7 items-center gap-2 rounded-b-xl border border-t-0 bg-background px-3 text-[13px] text-muted-foreground shadow-xs"
          :style="{ marginInline: `${(i + 1) * 14}px` }">
          <StateGlyph :glyph="glyphOf(s)" />
          <ProjectIcon v-if="projectOf(s)" :project="projectOf(s)!" />
          <span class="min-w-0 max-w-[calc(50%-150px)] truncate">{{ s.title }}</span>
          <span class="ml-auto shrink-0 tabular-nums">{{ ago(s.last_at) }}</span>
        </li>
      </ul>
      <div class="col-start-2 row-start-3 z-10 flex items-start justify-center self-start justify-self-center">
        <QueueKeyTab side="bottom" :actions="bottomActions" class="relative -top-px" />
      </div>
      <div class="col-start-3 row-start-3 pt-1.5 pl-2.5">
        <Tooltip>
          <TooltipTrigger as-child>
            <span tabindex="0" role="img" :aria-label="`Queue, ${pile.length} ${pile.length === 1 ? 'session' : 'sessions'}`"
              class="inline-flex items-center gap-1 rounded-full bg-foreground px-2.5 py-1 text-xs font-semibold text-background tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Layers class="size-3.5" aria-hidden="true" />{{ pile.length }}
            </span>
          </TooltipTrigger>
          <TooltipContent side="left">Queue, {{ pile.length }} {{ pile.length === 1 ? "session" : "sessions" }}</TooltipContent>
        </Tooltip>
      </div>
    </div>

    <Dialog v-model:open="followOpen">
      <DialogContent class="max-h-[90vh] gap-4 overflow-y-auto p-6 sm:max-w-[780px]" @open-auto-focus="focusEnd">
        <DialogTitle>New session</DialogTitle>
        <DialogDescription class="sr-only">The first message of the new session</DialogDescription>
        <NewSessionForm v-if="followUp" v-model:project="followUp.project" v-model:attached="followGoals" v-model:error="followError"
          :draft-key="followKey" :send="startFollowUp" />
      </DialogContent>
    </Dialog>
  </div>
</template>

<style>
.queue-left-enter-active, .queue-left-leave-active,
.queue-right-enter-active, .queue-right-leave-active,
.queue-up-enter-active, .queue-up-leave-active,
.queue-down-enter-active, .queue-down-leave-active { transition: transform 240ms ease, opacity 240ms ease; }
.queue-left-enter-from, .queue-left-leave-to,
.queue-right-enter-from, .queue-right-leave-to,
.queue-up-enter-from, .queue-up-leave-to,
.queue-down-enter-from, .queue-down-leave-to { opacity: 0; }
.queue-left-leave-to, .queue-right-enter-from { transform: translateX(-40%); }
.queue-right-leave-to, .queue-left-enter-from { transform: translateX(40%); }
.queue-up-leave-to, .queue-down-enter-from { transform: translateY(-40%); }
.queue-down-leave-to, .queue-up-enter-from { transform: translateY(40%); }
@media (prefers-reduced-motion: reduce) {
  [class*="queue-"][class*="-enter-active"], [class*="queue-"][class*="-leave-active"] { transition: opacity 150ms linear; }
  [class*="queue-"][class*="-enter-from"], [class*="queue-"][class*="-leave-to"] { transform: none; }
}
</style>
