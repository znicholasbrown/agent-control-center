<script setup lang="ts">
// The message box of a chat: a text box, the pasted images, then the harness
// and model of the next message and the send button. The harness is by
// default the one of the last turn; the model applies to that one turn
// (ModelPicker). Enter sends; Shift+Enter (or Enter while an input method
// composes) adds a line. A harness that runs a turn now cannot take a
// message until the turn ends.
// A pasted image is stored on this machine at once (lib/chats.ts uploadImage)
// and goes into the text as "[Image #n]" at the cursor. Its preview shows
// under the text; removing it removes its references from the text, and
// deleting every reference from the text removes it. A send carries the
// images the text refers to; the server names their files at the end.
// The New chat screen uses the same box: slot "chips" goes above the row,
// slot "start" at the start of the row.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { LoaderCircle, Send, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import HarnessLogo from "./HarnessLogo.vue"
import ModelPicker from "./ModelPicker.vue"
import { AGENTS, agentLabel, defaultAgent, dropImageRef, imageRefs, insertImageRef, modelSuggestions, taskChat, type SessionLog } from "@/lib/chat"
import { imageUrl, uploadImage, type MessageImage } from "@/lib/chats"

const props = withDefaults(defineProps<{
  /** The chat's sessions: they set the default harness and the models used in the chat. */
  sessions?: SessionLog[]
  /** Harnesses that run a turn now. */
  runningAgents?: string[]
  send: (b: { agent: string; model?: string; message: string; images: MessageImage[] }) => Promise<void>
  submitLabel?: string
  disabled?: boolean
  autofocus?: boolean
}>(), { sessions: () => [], runningAgents: () => [], submitLabel: "Send", disabled: false, autofocus: false })
/** The error line under the box: a failed send, or one the page sets. */
const error = defineModel<string | null>("error", { default: null })

const picked = ref<string | null>(null)
const model = ref("")
const text = ref("")
const sending = ref(false)
const agent = computed({
  get: () => picked.value ?? defaultAgent(taskChat(props.sessions)),
  set: (a: string) => {
    // A model name belongs to one harness.
    if (a !== agent.value) model.value = ""
    picked.value = a
  },
})
const used = computed(() => modelSuggestions(props.sessions, agent.value))
const busy = computed(() => props.runningAgents.includes(agent.value))

// Pasted images, in paste order. name is null while the upload runs.
interface Pasted { n: number; name: string | null; preview: string; failed: boolean }
const images = ref<Pasted[]>([])
let nextImage = 1
const uploading = computed(() => images.value.some((i) => !i.name && !i.failed))
const canSend = computed(() => !props.disabled && !sending.value && !busy.value && !uploading.value && !!text.value.trim())

const box = ref<HTMLTextAreaElement | null>(null)
function forget(i: Pasted) {
  URL.revokeObjectURL(i.preview)
  images.value = images.value.filter((x) => x !== i)
}
function removeImage(i: Pasted) {
  forget(i)
  text.value = dropImageRef(text.value, i.n)
}
// An image whose every reference left the text goes too.
watch(text, (t) => {
  const refs = new Set(imageRefs(t))
  for (const i of images.value) if (!refs.has(i.n)) forget(i)
})
onBeforeUnmount(() => { for (const i of images.value) URL.revokeObjectURL(i.preview) })

async function onPaste(e: ClipboardEvent) {
  const files = [...(e.clipboardData?.items ?? [])]
    .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
    .map((it) => it.getAsFile())
    .filter((f): f is File => f !== null)
  if (!files.length) return
  e.preventDefault()
  const el = box.value
  let at = el ? el.selectionStart : text.value.length
  // Replace a selection, as a paste of text would.
  if (el && el.selectionEnd > at) text.value = text.value.slice(0, at) + text.value.slice(el.selectionEnd)
  const added: { item: Pasted; file: File }[] = []
  for (const file of files) {
    const item: Pasted = { n: nextImage++, name: null, preview: URL.createObjectURL(file), failed: false }
    const r = insertImageRef(text.value, at, item.n)
    text.value = r.text
    at = r.caret
    added.push({ item, file })
  }
  images.value = [...images.value, ...added.map((a) => a.item)]
  await nextTick()
  el?.setSelectionRange(at, at)
  for (const { item, file } of added) {
    uploadImage(file).then(
      (name) => { patch(item.n, { name }) },
      (err) => {
        patch(item.n, { failed: true })
        error.value = `Image #${item.n} was not saved: ${(err as Error).message}`
      },
    )
  }
}
function patch(n: number, p: Partial<Pasted>) {
  images.value = images.value.map((i) => (i.n === n ? { ...i, ...p } : i))
}

async function submit() {
  if (!canSend.value) return
  const m = model.value.trim() || undefined
  const refs = new Set(imageRefs(text.value))
  const sent = images.value.filter((i) => i.name && refs.has(i.n)).map((i) => ({ n: i.n, name: i.name! }))
  sending.value = true
  error.value = null
  try {
    await props.send({ agent: agent.value, model: m, message: text.value, images: sent })
    text.value = ""
    nextImage = 1
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
function onEnter(e: KeyboardEvent) {
  if (e.shiftKey || e.isComposing) return
  e.preventDefault()
  void submit()
}
</script>

<template>
  <form class="flex flex-col gap-2" @submit.prevent="submit">
    <div class="flex flex-col gap-2 rounded-xl border bg-background p-2 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
      <textarea ref="box" v-model="text" rows="3" aria-label="Your message" placeholder="Message" :autofocus="autofocus" :disabled="sending"
        class="field-sizing-content max-h-72 min-h-16 w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60"
        @keydown.enter="onEnter" @paste="onPaste" />
      <ul v-if="images.length" class="flex flex-wrap gap-2 px-1" aria-label="Pasted images">
        <li v-for="i in images" :key="i.n" class="group relative size-14 overflow-hidden rounded-md border bg-muted">
          <img :src="i.name ? imageUrl(i.name) : i.preview" :alt="`Image #${i.n}`" class="size-full object-cover" :class="(!i.name || i.failed) && 'opacity-50'" />
          <span class="absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 font-mono text-[10px] leading-4 text-foreground">#{{ i.n }}</span>
          <LoaderCircle v-if="!i.name && !i.failed" class="absolute inset-0 m-auto size-4 animate-spin text-foreground" aria-label="Saving" />
          <Tooltip>
            <TooltipTrigger as-child>
              <Button type="button" variant="secondary" size="icon-xs" :aria-label="`Remove image #${i.n}`"
                class="absolute top-0.5 right-0.5 size-5 opacity-0 shadow-xs group-hover:opacity-100 focus-visible:opacity-100" @click="removeImage(i)"><X /></Button>
            </TooltipTrigger>
            <TooltipContent>Remove image</TooltipContent>
          </Tooltip>
        </li>
      </ul>
      <slot name="chips" />
      <div class="flex flex-wrap items-center gap-1">
        <slot name="start" />
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <Select v-model="agent" :disabled="sending">
            <SelectTrigger variant="ghost" size="sm" aria-label="Harness">
              <SelectValue>
                <span class="flex items-center gap-1.5"><HarnessLogo :agent="agent" />{{ agentLabel(agent) }}</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectItem v-for="a in AGENTS" :key="a" :value="a">
                <HarnessLogo :agent="a" />{{ agentLabel(a) }}
              </SelectItem>
            </SelectContent>
          </Select>
          <ModelPicker v-model="model" :agent="agent" :used="used" :disabled="sending" />
          <Button type="submit" size="sm" class="ml-1" :disabled="!canSend"><Send />{{ submitLabel }}</Button>
        </div>
      </div>
    </div>
    <p v-if="error" class="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">{{ error }}</p>
  </form>
</template>
