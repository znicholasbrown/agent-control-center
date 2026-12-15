<script setup lang="ts">
// The message box of a chat: a text box, then the harness and model of the
// next message and the send button. The harness is by default the one of
// the last turn; the model applies to that one turn, and the suggestions are
// the models used with that harness in this chat. Enter sends; Shift+Enter
// (or Enter while an input method composes) adds a line. A harness that runs
// a turn now cannot take a message until the turn ends.
// The New chat screen uses the same box: slot "chips" goes above the row,
// slot "start" at the start of the row.
import { computed, ref, useId } from "vue"
import { Send } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AGENTS, agentLabel, defaultAgent, modelSuggestions, taskChat, type SessionLog } from "@/lib/chat"

const props = withDefaults(defineProps<{
  /** The chat's sessions: they set the default harness and the model suggestions. */
  sessions?: SessionLog[]
  /** Harnesses that run a turn now. */
  runningAgents?: string[]
  send: (b: { agent: string; model?: string; message: string }) => Promise<void>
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
const suggestions = computed(() => modelSuggestions(props.sessions, agent.value))
const busy = computed(() => props.runningAgents.includes(agent.value))
const canSend = computed(() => !props.disabled && !sending.value && !busy.value && !!text.value.trim())
const listId = `models-${useId()}`

async function submit() {
  if (!canSend.value) return
  const m = model.value.trim() || undefined
  sending.value = true
  error.value = null
  try {
    await props.send({ agent: agent.value, model: m, message: text.value })
    text.value = ""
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
      <textarea v-model="text" rows="3" aria-label="Your message" placeholder="Message" :autofocus="autofocus" :disabled="sending"
        class="field-sizing-content max-h-72 min-h-16 w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60"
        @keydown.enter="onEnter" />
      <slot name="chips" />
      <div class="flex flex-wrap items-center gap-2">
        <slot name="start" />
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <Select v-model="agent" :disabled="sending">
            <SelectTrigger size="sm" class="h-8 w-24" aria-label="Harness"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="a in AGENTS" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
            </SelectContent>
          </Select>
          <Input v-model="model" class="h-8 w-36" aria-label="Model" placeholder="Default model" spellcheck="false" autocomplete="off" :list="listId" :disabled="sending" />
          <datalist :id="listId">
            <option v-for="m in suggestions" :key="m" :value="m" />
          </datalist>
          <Button type="submit" size="sm" :disabled="!canSend"><Send />{{ submitLabel }}</Button>
        </div>
      </div>
    </div>
    <p v-if="error" class="text-sm text-destructive [overflow-wrap:anywhere]" role="alert">{{ error }}</p>
  </form>
</template>
