<script setup lang="ts">
// Dispatch: run a task without a terminal. The form asks for the agent, an
// optional model, and an optional first message; the agent starts from the
// task's handoff. When the task already has a dispatched session, the main
// button opens that chat, and a second session starts only on request.
// After a start, the new session's panel opens when its row appears.
import { computed, reactive, ref, watch } from "vue"
import { Loader2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { fetchState, sessions, taskById } from "@/lib/store"
import { dispatchTaskId, open } from "@/lib/ui"
import { newestDispatch, startDispatch } from "@/lib/dispatch"
import { plain } from "@/lib/format"

const AGENTS = ["claude", "codex"]
// How long to wait for the new session's row before saying where to find it.
const APPEAR_MS = 20_000

const form = reactive({ agent: "claude", model: "", message: "" })
const error = ref<string | null>(null)
const starting = ref(false)
const pending = ref<string | null>(null)   // the dispatch id whose row has not appeared yet
let giveUp: number | undefined

const isOpen = computed({
  get: () => dispatchTaskId.value !== null,
  set: (v: boolean) => { if (!v) close() },
})
const task = computed(() => (dispatchTaskId.value ? taskById.value.get(dispatchTaskId.value) : undefined))
const existing = computed(() => (dispatchTaskId.value ? newestDispatch(sessions.value, dispatchTaskId.value) : undefined))
const busy = computed(() => starting.value || pending.value !== null)

watch(dispatchTaskId, (id) => {
  if (!id) return
  Object.assign(form, { agent: "claude", model: "", message: "" })
  error.value = null
})

function close() {
  window.clearTimeout(giveUp)
  pending.value = null
  starting.value = false
  dispatchTaskId.value = null
}

function openChat(sessionId: string) {
  close()
  open("session", sessionId)
}

async function start() {
  const id = dispatchTaskId.value
  if (!id || busy.value) return
  error.value = null
  starting.value = true
  try {
    const did = await startDispatch({ task: id, agent: form.agent, model: form.model.trim() || undefined, message: form.message.trim() || undefined })
    pending.value = did
    giveUp = window.setTimeout(() => {
      if (pending.value !== did) return
      pending.value = null
      error.value = "The session started, but its row is not on the page yet. It shows in Sessions after the next scan."
    }, APPEAR_MS)
    void fetchState()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    starting.value = false
  }
}

// Open the new session's panel as soon as its row appears.
watch([sessions, pending], () => {
  const did = pending.value
  if (!did) return
  const row = sessions.value.find((s) => s.dispatch?.id === did)
  if (row) openChat(row.id)
})
</script>

<template>
  <Dialog v-model:open="isOpen">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Dispatch</DialogTitle>
        <DialogDescription>{{ task ? plain(task.title) : dispatchTaskId }}</DialogDescription>
      </DialogHeader>

      <form id="dispatch-form" class="flex flex-col gap-4 text-sm" @submit.prevent="existing ? openChat(existing.id) : start()">
        <p class="text-muted-foreground">The agent starts from the task's handoff. You chat with it in the session panel.</p>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label for="dispatch-agent" class="text-xs font-medium text-muted-foreground">Agent</label>
            <Select v-model="form.agent" :disabled="busy">
              <SelectTrigger id="dispatch-agent" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem v-for="a in AGENTS" :key="a" :value="a">{{ a }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="dispatch-model" class="text-xs font-medium text-muted-foreground">Model (optional)</label>
            <Input id="dispatch-model" v-model="form.model" :disabled="busy" spellcheck="false" autocomplete="off" placeholder="Default model" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="dispatch-message" class="text-xs font-medium text-muted-foreground">First message (optional)</label>
          <Textarea id="dispatch-message" v-model="form.message" :disabled="busy" rows="3" />
        </div>
        <p v-if="error" class="text-destructive [overflow-wrap:anywhere]" role="alert">{{ error }}</p>
      </form>

      <DialogFooter>
        <Button type="button" variant="ghost" @click="close">Cancel</Button>
        <template v-if="existing">
          <Button type="button" variant="outline" :disabled="busy" @click="start">
            <Loader2 v-if="busy" class="animate-spin" aria-hidden="true" />Start a new session
          </Button>
          <Button type="submit" form="dispatch-form" :disabled="busy">Open chat</Button>
        </template>
        <Button v-else type="submit" form="dispatch-form" :disabled="busy">
          <Loader2 v-if="busy" class="animate-spin" aria-hidden="true" />Dispatch
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
