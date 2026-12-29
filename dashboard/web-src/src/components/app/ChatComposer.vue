<script setup lang="ts">
// The message box of a session, after the AI Elements Prompt Input pattern: the
// attachments, the text, then a row with Attach, the harness and model menu
// (ModelPicker), and one solid button. The harness and model are by default
// the ones of the session's last sent message (lastSent), until you pick others in
// this box; the model applies to the turn it is sent with. Enter sends; Shift+Enter
// (or Enter while an input method composes) adds a line.
//
// Attachments: paste files, drop them on the box (or on the session page, which
// calls attach()), or use Attach. Attach uploads files from this computer
// and, in a session, adds files of the project (FileSearch). A file from the
// panel's lists can be dragged in too. Each attachment goes into the text at
// the cursor as "[Image #n]" (an image) or "[File #n]" (any other file); the
// server names their files at the end of the message, and the agent opens
// them with its own tools. An upload is stored on this machine at once
// (lib/session-api.ts uploadAttachment). Removing a preview removes its references
// from the text, and deleting every reference removes the preview. Hovering
// a preview marks its references in the text.
//
// The button sends. While the chosen harness runs a turn it queues the
// message (it runs as that session's next turn), and with an empty box it
// stops the turn (`stop`).
// The draft (text, attachments, harness, model) is kept in this browser
// under draftKey, so a reload or a visit to another session does not lose it.
// Only a send that the server took clears it. restore() puts the text of
// queued messages back after a Stop.
// Questions the agent asked with choices show at the top of the box
// (QuestionBox), while they wait for an answer and the chosen harness is the one
// that asked. Each question has its own picks and its own text. The button
// and Enter go to the next question with no answer that you have not seen, else send. The
// message holds every answer (lib/questions.ts answerText).
// The New session screen uses the same box: slot "chips" goes above the text,
// slot "start" at the start of the row.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { ArrowRight, ArrowUp, FolderSearch, ListPlus, LoaderCircle, Paperclip, Square, Upload, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import FileIcon from "./files/FileIcon.vue"
import FileSearch from "./files/FileSearch.vue"
import ModelPicker from "./ModelPicker.vue"
import QuestionBox from "./QuestionBox.vue"
import { AGENTS, agentLabel, attachmentRefs, dropRef, insertRef, modelSuggestions, projectPathOf, refSpans, splitAttachments, lastSent, goalChat, type SessionLog } from "@/lib/chat"
import { imageUrl, uploadAttachment, type Attachments } from "@/lib/session-api"
import { readDraft, writeDraft } from "@/lib/drafts"
import { answerText, askedBy, isAnswered, nextUnanswered, takenBack, togglePick, type Answer, type Asked } from "@/lib/questions"
import { noteModels, recentModels } from "@/lib/recent-models"
import { fileName, folderOf, locate } from "@/lib/files"

const props = withDefaults(defineProps<{
  /** The session's sessions: they set the default harness and the models used in the session. */
  sessions?: SessionLog[]
  /** Harnesses that run a turn now. */
  runningAgents?: string[]
  /** asked: the questions that the message answers. */
  send: (b: { agent: string; model?: string; message: string; asked?: Asked } & Attachments) => Promise<void>
  /** Stops the harness's running turn. Without it, the button never stops. */
  stop?: (agent: string) => Promise<void>
  /** The session and its project, for adding project files. The New session screen has neither. */
  chat?: string
  project?: string
  submitLabel?: string
  disabled?: boolean
  /** The page takes 1 to 9 for the choices of a question (choose): show the keys. */
  numberKeys?: boolean
  autofocus?: boolean
  /** Where the draft is kept in this browser: the session id, or "new" for the New session screen. */
  draftKey: string
}>(), { sessions: () => [], runningAgents: () => [], submitLabel: "Send", disabled: false, autofocus: false })
/** The error line under the box: a failed send, or one the page sets. */
const error = defineModel<string | null>("error", { default: null })
/** The harness whose questions this box shows; null: none. */
const asking = defineModel<string | null>("asking", { default: null })

// The harness and model picked in this box; null until a pick (or a draft) sets them.
const picked = ref<string | null>(null)
const pickedModel = ref<string | null>(null)
// One text for each question that shows; one text when there is none.
const texts = ref<string[]>([""])
const tab = ref(0)
const text = computed({
  get: () => texts.value[tab.value] ?? "",
  set: (t: string) => { texts.value = texts.value.map((x, i) => (i === tab.value ? t : x)) },
})
const joined = (list: string[]) => list.filter((x) => x.trim()).join("\n\n")
const allText = computed(() => joined(texts.value))
/** Changes the attachment references in every text. */
const inTexts = (change: (t: string) => string) => { texts.value = texts.value.map(change) }
const sending = ref(false)
const stopping = ref(false)
const last = computed(() => lastSent(props.sessions))
const agent = computed({
  get: () => picked.value ?? last.value.agent,
  set: (a: string) => { picked.value = a },
})
// The last model goes only with its own harness: another harness starts at its default.
const model = computed({
  get: () => pickedModel.value ?? (agent.value === last.value.agent ? last.value.model : ""),
  set: (m: string) => { pickedModel.value = m },
})
const used = computed(() => Object.fromEntries(AGENTS.map((a) => [a, modelSuggestions(props.sessions, a)])))
// The models this session's turns ran with go into the picker's Recent group (lib/recent-models.ts).
watch(() => props.sessions, (s) => {
  noteModels(goalChat(s).flatMap((t) => (t.model ? [{ agent: t.harness, model: t.model, at: t.at }] : [])))
}, { immediate: true })
const busy = computed(() => props.runningAgents.includes(agent.value))
/** The agent gets a message during its turn: it can take one, and the turn runs the picked model. */
const during = computed(() => busy.value && props.sessions.some((s) => s.meta.agent === agent.value && s.during)
  && (!model.value || goalChat(props.sessions).filter((t) => t.harness === agent.value).at(-1)?.picked === model.value))

// The questions: `asked` with its picks. They change only when other questions
// open or these close; the text stays in the box either way.
const asked = ref<Asked | null>(null)
const picks = ref<string[][]>([])
/** The questions that showed: the button does not go back to them. */
const seen = ref(new Set<number>())
/** The questions of the last send: the log can still show them as open for a moment. */
const answeredId = ref<string | null>(null)
const answers = computed<Answer[]>(() => texts.value.map((other, i) => ({ picks: picks.value[i] ?? [], other })))
const showing = computed(() => (asked.value && !props.disabled && !busy.value && props.sessions.length ? asked.value : null))
watch(() => showing.value?.agent ?? null, (a) => { asking.value = a })
function setAsked(next: Asked | null) {
  const text = allText.value
  asked.value = next
  picks.value = next ? next.questions.map(() => []) : []
  texts.value = next ? next.questions.map((_, i) => (i ? "" : text)) : [text]
  tab.value = 0
  seen.value = new Set([0])
}
/** The question that the button goes to; null: it sends. A question that you saw can stay without an answer. */
const nextTab = computed(() => (showing.value ? nextUnanswered(tab.value, answers.value, seen.value) : null))
watch(tab, (t) => { seen.value = new Set(seen.value).add(t) })
function pick(label: string) {
  const q = showing.value?.questions[tab.value]
  if (!q || sending.value) return
  const first = !isAnswered(answers.value[tab.value])
  picks.value = picks.value.map((p, i) => (i === tab.value ? togglePick(q, p, label) : p))
  // The first pick of a one-answer question goes on, unless there is a preview to look at.
  if (!first || q.multi || q.choices.some((c) => c.preview)) return
  const next = nextUnanswered(tab.value, answers.value)
  if (next !== null) tab.value = next
}

// Attachments, in the order they were added. An upload has `name` once it
// is stored; a project file has `path` from the start.
interface Attachment {
  n: number
  kind: "image" | "file"
  label: string
  name: string | null
  path: string | null
  preview: string
  size: number | null
  failed: boolean
}
const attachments = ref<Attachment[]>([])
let nextN = 1
const ready = (a: Attachment) => !!(a.name || a.path)
const uploading = computed(() => attachments.value.some((a) => !ready(a) && !a.failed))
const hasText = computed(() => (showing.value ? answers.value.some(isAnswered) : !!allText.value))
const canSend = computed(() => !props.disabled && !sending.value && !uploading.value && hasText.value)
const canStop = computed(() => busy.value && !!props.stop && !hasText.value)

// The draft in localStorage (lib/drafts.ts). Attachments go in once they are stored.
type Kept = Pick<Attachment, "n" | "kind" | "label" | "name" | "path" | "size">
interface Draft { asked?: Asked; picks?: string[][]; texts?: string[]; text: string; attachments?: Kept[]; images?: { n: number; name: string }[]; agent: string | null; model: string | null }
function loadDraft() {
  const d = readDraft(props.draftKey) as Partial<Draft> | null
  if (!d || typeof d.text !== "string") return
  texts.value = [d.text]
  if (d.asked && Array.isArray(d.picks) && Array.isArray(d.texts) && d.texts.length === d.asked.questions.length) {
    asked.value = d.asked
    picks.value = d.picks
    texts.value = d.texts
    seen.value = new Set([0])
  }
  picked.value = typeof d.agent === "string" ? d.agent : null
  // Drafts from before kept "" for "not picked" when no harness was picked.
  pickedModel.value = typeof d.model === "string" && (d.model || picked.value) ? d.model : null
  // Drafts from before files kept only images.
  const kept: Kept[] = Array.isArray(d.attachments) ? d.attachments
    : Array.isArray(d.images) ? d.images.map((i) => ({ n: i.n, kind: "image", label: `Image #${i.n}`, name: i.name, path: null, size: null })) : []
  attachments.value = kept
    .filter((a) => Number.isInteger(a?.n) && (typeof a.name === "string" || typeof a.path === "string"))
    .map((a) => ({ ...a, preview: "", failed: false }))
  nextN = Math.max(0, ...attachments.value.map((a) => a.n)) + 1
}
loadDraft()
// The open questions of the chosen harness, else the ones an undo took back. Nothing changes before the log is here.
watch(() => {
  if (props.disabled || !props.sessions.length) return undefined
  const a = asked.value
  // An undo stops the turn: wait until it shows as stopped.
  if (busy.value) return a?.sent ? undefined : null
  const open = askedBy(props.sessions, agent.value)
  if (open && open.id !== answeredId.value) return open
  return a && a.agent === agent.value && takenBack(a, props.sessions) ? a : null
}, (next) => {
  if (next !== undefined && next?.id !== asked.value?.id) setAsked(next)
}, { immediate: true })
watch([texts, picks, attachments, picked, pickedModel], () => {
  const kept: Kept[] = attachments.value.filter(ready).map(({ n, kind, label, name, path, size }) => ({ n, kind, label, name, path, size }))
  const hasPicks = picks.value.some((p) => p.length)
  if (!texts.value.some(Boolean) && !kept.length && !hasPicks) return writeDraft(props.draftKey, null)
  const answer = asked.value ? { asked: asked.value, picks: picks.value, texts: texts.value } : {}
  const d: Draft = { ...answer, text: asked.value ? allText.value : text.value, attachments: kept, agent: picked.value, model: pickedModel.value }
  writeDraft(props.draftKey, d)
}, { deep: true })

/**
 * Puts the text of queued messages back after a Stop, before the current
 * draft. Their attachments come back as previews, renumbered after the
 * draft's own.
 */
function restore(messages: string[]) {
  const parts: string[] = []
  for (const m of messages) {
    const { text: t, images, files } = splitAttachments(m)
    let out = t
    const renumber = (old: number, kind: "Image" | "File") => {
      const n = nextN++
      out = out.replaceAll(`[${kind} #${old}]`, `[${kind} #\u0000${n}]`)
      return n
    }
    for (const i of images) {
      const n = renumber(i.n, "Image")
      attachments.value = [...attachments.value, { n, kind: "image", label: `Image #${n}`, name: i.name, path: null, preview: "", size: null, failed: false }]
    }
    for (const f of files) {
      const n = renumber(f.n, "File")
      const rel = props.project ? projectPathOf(f.path, props.project) : null
      attachments.value = [...attachments.value, {
        n, kind: "file", label: fileName(f.path), name: f.upload, path: f.upload ? null : rel, preview: "", size: null, failed: false,
      }]
    }
    parts.push(out.replaceAll("#\u0000", "#"))
  }
  text.value = [...parts, text.value].filter((x) => x.trim()).join("\n\n")
}

const box = ref<HTMLTextAreaElement | null>(null)
function forget(a: Attachment) {
  if (a.preview) URL.revokeObjectURL(a.preview)
  attachments.value = attachments.value.filter((x) => x !== a)
}
function remove(a: Attachment) {
  forget(a)
  inTexts((t) => dropRef(t, a.n))
}
// An attachment whose every reference left the text goes too.
watch(texts, (all) => {
  const refs = new Set(all.flatMap(attachmentRefs))
  for (const a of attachments.value) if (!refs.has(a.n)) forget(a)
})
onBeforeUnmount(() => { for (const a of attachments.value) if (a.preview) URL.revokeObjectURL(a.preview) })

/** Puts references in at the cursor (at the end when the box does not have focus), then returns the numbers. */
async function insertRefs(kinds: ("Image" | "File")[]): Promise<number[]> {
  const el = box.value
  const focused = el && document.activeElement === el
  let at = focused ? el.selectionStart : text.value.length
  // Replace a selection, as a paste of text would.
  if (focused && el.selectionEnd > at) text.value = text.value.slice(0, at) + text.value.slice(el.selectionEnd)
  const ns: number[] = []
  for (const kind of kinds) {
    const n = nextN++
    const r = insertRef(text.value, at, n, kind)
    text.value = r.text
    at = r.caret
    ns.push(n)
  }
  await nextTick()
  el?.focus()
  el?.setSelectionRange(at, at)
  return ns
}

/** Attaches files from this computer: each is uploaded at once. */
async function addFiles(files: File[]) {
  if (!files.length) return
  const isImage = (f: File) => f.type.startsWith("image/") && f.type !== "image/svg+xml"
  const ns = await insertRefs(files.map((f) => (isImage(f) ? "Image" : "File")))
  const added = files.map((file, i): [Attachment, File] => [{
    n: ns[i], kind: isImage(file) ? "image" : "file", label: file.name || `Image #${ns[i]}`, name: null, path: null,
    preview: isImage(file) ? URL.createObjectURL(file) : "", size: file.size, failed: false,
  }, file])
  attachments.value = [...attachments.value, ...added.map(([a]) => a)]
  for (const [a, file] of added) {
    uploadAttachment(file).then(
      (r) => {
        // The server decides by the bytes: fix the reference when it disagrees with the browser's type.
        if (r.kind !== a.kind) {
          const [from, to] = r.kind === "image" ? ["File", "Image"] : ["Image", "File"]
          inTexts((t) => t.replaceAll(`[${from} #${a.n}]`, `[${to} #${a.n}]`))
        }
        patch(a.n, { name: r.name, kind: r.kind })
      },
      (err) => {
        patch(a.n, { failed: true })
        error.value = `${a.label} was not attached: ${(err as Error).message}`
      },
    )
  }
}
/** Attaches project files by their center-relative paths; a path already attached is skipped. */
async function addPaths(paths: string[]) {
  const fresh = paths.filter((p) => !attachments.value.some((a) => a.path === p))
  if (!fresh.length) return
  const ns = await insertRefs(fresh.map(() => "File"))
  attachments.value = [...attachments.value, ...fresh.map((p, i): Attachment => ({
    n: ns[i], kind: "file", label: fileName(p), name: null, path: p, preview: "", size: null, failed: false,
  }))]
}
function patch(n: number, p: Partial<Attachment>) {
  attachments.value = attachments.value.map((a) => (a.n === n ? { ...a, ...p } : a))
}

/** The drag type of a project file dragged from the panel (FileRow). */
const PATH_TYPE = "application/x-acc-path"
const canTake = (dt: DataTransfer | null) => !!dt && (dt.types.includes("Files") || dt.types.includes(PATH_TYPE))
/** Takes what was dropped: files from this computer, or project files from the panel. */
function attach(dt: DataTransfer) {
  const path = dt.getData(PATH_TYPE)
  if (path) return void addPaths(path.split("\n").filter(Boolean))
  void addFiles([...dt.files])
}
/** Picks choice n (from 1) of the question that shows. False: there is none. */
function choose(n: number): boolean {
  const c = showing.value?.questions[tab.value].choices[n - 1]
  if (c) pick(c.label)
  return !!c
}
function submitAnswer(): boolean {
  if (!showing.value) return false
  void submit()
  return true
}
defineExpose({ restore, attach, canTake, choose, submitAnswer })

function onPaste(e: ClipboardEvent) {
  const files = [...(e.clipboardData?.files ?? [])]
  if (!files.length) return
  e.preventDefault()
  void addFiles(files)
}
const dragging = ref(false)
function onDragOver(e: DragEvent) {
  if (!canTake(e.dataTransfer)) return
  e.preventDefault()
  e.stopPropagation()
  dragging.value = true
}
function onDrop(e: DragEvent) {
  dragging.value = false
  if (!e.dataTransfer || !canTake(e.dataTransfer)) return
  e.preventDefault()
  // The session page also listens for drops (to end its overlay): it skips this one.
  ;(e as DragEvent & { accTaken?: boolean }).accTaken = true
  attach(e.dataTransfer)
}

const picker = ref<HTMLInputElement | null>(null)
function onPicked() {
  const el = picker.value
  if (!el?.files) return
  void addFiles([...el.files])
  el.value = ""
}
const projectOpen = ref(false)
function pickProjectFile(p: string) {
  projectOpen.value = false
  void addPaths([p])
}

// The text behind the box: each reference gets a quiet background, and the
// references of the hovered preview get a stronger one. The textarea's own
// text shows on top; this copy is transparent and only draws the marks.
const hovered = ref<number | null>(null)
const mirror = ref<HTMLElement | null>(null)
const marks = computed(() => {
  const t = text.value
  const spans = attachmentRefs(t).flatMap((n) => refSpans(t, n).map(([s, e]) => ({ s, e, hot: n === hovered.value })))
  spans.sort((a, b) => a.s - b.s)
  const out: { text: string; mark: "" | "ref" | "hot" }[] = []
  let at = 0
  for (const sp of spans) {
    if (sp.s > at) out.push({ text: t.slice(at, sp.s), mark: "" })
    out.push({ text: t.slice(sp.s, sp.e), mark: sp.hot ? "hot" : "ref" })
    at = sp.e
  }
  // A trailing newline needs a character after it to take up its line.
  out.push({ text: t.slice(at) + "\u200b", mark: "" })
  return out
})
const syncScroll = () => { if (mirror.value && box.value) mirror.value.scrollTop = box.value.scrollTop }

const sizeLabel = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`)
const where = (a: Attachment) => {
  if (a.path && props.project) {
    const w = locate(a.path, props.project)
    return [w.worktree, folderOf(w.rel)].filter(Boolean).join(" / ")
  }
  return a.size !== null ? sizeLabel(a.size) : ""
}

async function submit() {
  if (sending.value) return
  if (nextTab.value !== null) { tab.value = nextTab.value; return }
  if (!canSend.value) return
  const a = showing.value
  const message = a ? answerText(a.questions, answers.value) : text.value
  const m = model.value.trim() || undefined
  const refs = new Set(attachmentRefs(message))
  const live = attachments.value.filter((a) => ready(a) && refs.has(a.n))
  const images = live.filter((a) => a.kind === "image" && a.name).map((a) => ({ n: a.n, name: a.name! }))
  const files = live.filter((a) => a.kind === "file").map((a) => (a.path ? { n: a.n, path: a.path } : { n: a.n, name: a.name! }))
  sending.value = true
  error.value = null
  try {
    await props.send({ agent: agent.value, model: m, message, images, files, ...(a ? { asked: a } : {}) })
    if (a) answeredId.value = a.id
    asked.value = null
    picks.value = []
    tab.value = 0
    texts.value = [""]
    nextN = 1
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
async function onButton() {
  if (!canStop.value) return void submit()
  stopping.value = true
  try {
    await props.stop!(agent.value)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    stopping.value = false
  }
}
function onEnter(e: KeyboardEvent) {
  if (e.shiftKey || e.isComposing) return
  e.preventDefault()
  void submit()
}
const buttonTip = computed(() => (nextTab.value !== null ? "Next question" : canStop.value ? `Stop the ${agentLabel(agent.value)} turn`
  : during.value ? `${agentLabel(agent.value)} is working. It reads the message at its next step.`
    : busy.value ? `${agentLabel(agent.value)} is working. The message runs when its turn ends.` : props.submitLabel))
// One font and size for the box and the copy behind it, so the marks line up.
const textClass = "px-2 py-1.5 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]"
</script>

<template>
  <form class="flex flex-col gap-2" @submit.prevent="submit">
    <div class="relative flex flex-col gap-1.5 rounded-xl border bg-background p-2 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
      :class="dragging && 'border-ring ring-[3px] ring-ring/50'"
      @dragover="onDragOver" @dragleave="dragging = false" @drop="onDrop">
      <QuestionBox v-if="showing" v-model:tab="tab" :questions="showing.questions" :answers="answers" :number-keys="numberKeys" :disabled="sending"
        @pick="pick" @next="submit" />
      <ul v-if="attachments.length" class="flex flex-wrap gap-2 px-1 pt-1" aria-label="Attachments">
        <li v-for="a in attachments" :key="a.n" class="group relative" @mouseenter="hovered = a.n" @mouseleave="hovered = null"
          @focusin="hovered = a.n" @focusout="hovered = null">
          <div v-if="a.kind === 'image'" class="size-16 overflow-hidden rounded-lg border bg-muted" :class="hovered === a.n && 'ring-2 ring-state-paused'">
            <img v-if="a.name || a.preview" :src="a.name ? imageUrl(a.name) : a.preview" :alt="`Image #${a.n}`" class="size-full object-cover"
              :class="(!a.name || a.failed) && 'opacity-50'" />
          </div>
          <div v-else class="flex h-16 w-52 items-center gap-2.5 rounded-lg border bg-muted/40 px-2.5" :class="[hovered === a.n && 'ring-2 ring-state-paused', a.failed && 'opacity-50']"
            :title="a.path ?? a.label">
            <span class="flex size-9 shrink-0 items-center justify-center rounded-md bg-background ring-1 ring-border">
              <FileIcon :path="a.label" class="size-4 text-muted-foreground" />
            </span>
            <span class="flex min-w-0 flex-col">
              <span class="truncate text-xs font-medium">{{ a.label }}</span>
              <span class="truncate font-mono text-[13px] text-muted-foreground">{{ where(a) }}</span>
            </span>
          </div>
          <span class="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 font-mono text-[12px] leading-4 text-foreground">#{{ a.n }}</span>
          <LoaderCircle v-if="!ready(a) && !a.failed" class="absolute inset-0 m-auto size-4 animate-spin text-foreground" aria-label="Saving" />
          <Tooltip>
            <TooltipTrigger as-child>
              <Button type="button" variant="secondary" size="icon-xs" :aria-label="`Remove ${a.kind === 'image' ? 'image' : 'file'} #${a.n}`"
                class="absolute -top-1.5 -right-1.5 size-5 rounded-full opacity-0 shadow-xs ring-1 ring-border group-hover:opacity-100 focus-visible:opacity-100" @click="remove(a)"><X /></Button>
            </TooltipTrigger>
            <TooltipContent>{{ a.kind === "image" ? "Remove image" : "Remove file" }}</TooltipContent>
          </Tooltip>
        </li>
      </ul>
      <slot name="chips" />
      <div class="relative">
        <div ref="mirror" aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden text-transparent" :class="textClass">
          <template v-for="(m, i) in marks" :key="i"><mark v-if="m.mark" class="rounded-[3px] text-transparent"
            :class="m.mark === 'hot' ? 'bg-state-paused/35' : 'bg-muted'">{{ m.text }}</mark><template v-else>{{ m.text }}</template></template>
        </div>
        <textarea ref="box" v-model="text" rows="2" aria-label="Your message" placeholder="Message" :autofocus="autofocus" :disabled="sending"
          class="relative field-sizing-content max-h-72 min-h-14 w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground disabled:opacity-60"
          :class="textClass" @keydown.enter="onEnter" @paste="onPaste" @scroll="syncScroll" />
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <slot name="start" />
        <input ref="picker" type="file" multiple class="hidden" tabindex="-1" aria-hidden="true" @change="onPicked" />
        <Popover v-model:open="projectOpen">
          <PopoverAnchor as-child>
            <span class="inline-flex">
              <DropdownMenu v-if="chat && project">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <DropdownMenuTrigger as-child>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Attach files" :disabled="sending"><Paperclip /></Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Attach files</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem @select="picker?.click()"><Upload />Upload files</DropdownMenuItem>
                  <DropdownMenuItem @select="projectOpen = true"><FolderSearch />Project files</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Tooltip v-else>
                <TooltipTrigger as-child>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Attach files" :disabled="sending" @click="picker?.click()"><Paperclip /></Button>
                </TooltipTrigger>
                <TooltipContent>Attach files</TooltipContent>
              </Tooltip>
            </span>
          </PopoverAnchor>
          <PopoverContent v-if="chat && project" align="start" side="top" class="flex max-h-[min(420px,60vh)] w-96 flex-col p-2">
            <FileSearch :chat="chat" :project="project" :open="[]" autofocus @open="pickProjectFile" />
          </PopoverContent>
        </Popover>
        <ModelPicker v-model:agent="agent" v-model:model="model" :used="used" :recent="recentModels" :disabled="sending" />
        <Tooltip>
          <TooltipTrigger as-child>
            <span class="ml-auto inline-flex" tabindex="-1">
              <Button :type="canStop ? 'button' : 'submit'" size="icon-sm" :aria-label="buttonTip"
                :disabled="nextTab === null && (canStop ? stopping : !canSend)" @click.prevent="onButton">
                <LoaderCircle v-if="sending || stopping" class="animate-spin" />
                <Square v-else-if="canStop" class="fill-current" />
                <ArrowRight v-else-if="nextTab !== null" />
                <ListPlus v-else-if="busy && !during" />
                <ArrowUp v-else />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{{ buttonTip }}</TooltipContent>
        </Tooltip>
      </div>
    </div>
    <p v-if="error" class="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">{{ error }}</p>
  </form>
</template>
