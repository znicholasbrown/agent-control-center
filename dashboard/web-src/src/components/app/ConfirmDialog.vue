<script setup lang="ts">
// The one confirm dialog. Requests come from lib/ui confirm().
// Phases:
//   checking  the request's check runs; its steps show a spinner, then a
//             check mark, or a reason they block. OK stays disabled.
//   ready     the question, with checkbox groups to drop items.
//   running   the request's run works through the items, one step each.
//   finished  some step failed or needs review; the dialog stays open to
//             show which, and a step to review can go ahead from here.
// While checking or running, closing asks first (the guard row), and Stop
// aborts the work: a check stops at once, a run after its current item.
import { computed, ref, watch } from "vue"
import { Loader2 } from "@lucide/vue"
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import CircleCheckSolid from "@/components/icons/CircleCheckSolid.vue"
import TriangleAlertSolid from "@/components/icons/TriangleAlertSolid.vue"
import { CircleX } from "@lucide/vue"
import { confirmState, type ConfirmRequest, type ConfirmStep, type StepControl, type StepState } from "@/lib/ui"
import { ChevronRight } from "@lucide/vue"

type Phase = "checking" | "ready" | "running" | "finished"
const phase = ref<Phase>("ready")
const guarding = ref(false)
const checked = ref(new Set<string>())
let abort = new AbortController()

function control(req: ConfirmRequest): StepControl {
  return {
    set(id: string, state: StepState, detail?: string[], onlyIfWaiting?: boolean) {
      const st = req.steps?.find((x) => x.id === id)
      if (st && (!onlyIfWaiting || st.state === "waiting")) { st.state = state; st.detail = detail; st.review = undefined }
    },
    review(id, detail, review) {
      const st = req.steps?.find((x) => x.id === id)
      if (st) { st.state = "review"; st.detail = detail; st.review = review }
    },
    add(step) { req.steps = [...(req.steps ?? []), step] },
    signal: abort.signal,
  }
}

watch(confirmState, (req) => {
  guarding.value = false
  abort = new AbortController()
  checked.value = new Set(req?.groups?.flatMap((g) => g.items.map((i) => i.id)) ?? [])
  if (!req?.check) { phase.value = "ready"; return }
  const run = req.check
  req.check = undefined
  phase.value = "checking"
  run(control(req)).then(
    (patch) => {
      if (confirmState.value !== req) return
      Object.assign(req, patch)
      if (req.steps?.some((s) => s.state === "blocked" || s.state === "failed")) req.ok = undefined
    },
    (e) => {
      if (confirmState.value !== req || abort.signal.aborted) return
      const running = req.steps?.find((s) => s.state === "running")
      if (running) { running.state = "failed"; running.detail = [(e as Error).message] }
      else req.paragraphs = [`Could not check: ${(e as Error).message}`]
      req.ok = undefined
    },
  ).finally(() => { if (confirmState.value === req) { phase.value = "ready"; guarding.value = false } })
})

// Going ahead with a step to review: it runs in place, and the dialog counts as busy meanwhile.
const reviewing = ref(0)
async function goAhead(s: ConfirmStep) {
  const r = s.review
  if (!r) return
  s.state = "running"; s.detail = undefined; s.review = undefined
  reviewing.value++
  try { await r.run(); s.state = "done" }
  catch (e) { s.state = "failed"; s.detail = [(e as Error).message] }
  finally { reviewing.value-- }
  // Every step went through: nothing is left to show, so close as a success.
  const req = confirmState.value
  if (req && phase.value === "finished" && !reviewing.value && req.steps?.every((x) => x.state === "done")) finish(true)
}
const busy = computed(() => phase.value === "checking" || phase.value === "running" || reviewing.value > 0)
const isOpen = computed({
  get: () => !!confirmState.value,
  set: (v: boolean) => { if (!v) requestClose() },
})
const count = computed(() => checked.value.size)
function toggle(id: string, on: boolean | "indeterminate") {
  const s = new Set(checked.value)
  if (on === true) s.add(id); else s.delete(id)
  checked.value = s
}
/** Cancel, Esc, or Close: asks first while work is running. */
function requestClose() {
  if (busy.value) { guarding.value = true; return }
  finish(phase.value === "finished")
}
function stop() {
  abort.abort()
  if (phase.value === "checking") finish(false)
  // a run stops after its current item; the run's own end closes the dialog
}
function finish(ok: boolean) {
  const req = confirmState.value
  if (!req) return
  confirmState.value = null
  req.resolve({ ok, checked: [...checked.value] })
}
async function onOk() {
  const req = confirmState.value
  if (!req) return
  if (!req.run) { finish(true); return }
  // The checked items become the steps of the run.
  const ids = [...checked.value]
  const items = req.groups?.flatMap((g) => g.items).filter((i) => checked.value.has(i.id)) ?? []
  if (items.length) {
    req.steps = items.map((i) => ({ id: i.id, label: i.label, state: "waiting" as const }))
    req.groups = undefined
  }
  phase.value = "running"
  try { await req.run(ids, control(req)) } catch (e) { req.paragraphs = [(e as Error).message] }
  if (confirmState.value !== req) return
  guarding.value = false
  const bad = req.steps?.some((s) => s.state === "failed" || s.state === "blocked" || s.state === "review")
  if (bad && !abort.signal.aborted) { phase.value = "finished"; req.ok = undefined }
  else finish(true)
}
</script>

<template>
  <AlertDialog v-model:open="isOpen">
    <AlertDialogContent v-if="confirmState" class="max-h-[90vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-5 p-6"
      :class="confirmState.groups?.length || confirmState.list?.length || confirmState.steps?.length ? 'data-[size=default]:sm:max-w-3xl' : 'data-[size=default]:sm:max-w-xl'"
      @escape-key-down="(e: Event) => { if (busy) { e.preventDefault(); guarding = true } }">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ confirmState.title }}</AlertDialogTitle>
        <AlertDialogDescription as="div" class="flex flex-col gap-2 text-left">
          <p v-for="(p, i) in confirmState.paragraphs" :key="i">{{ p }}</p>
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div class="flex min-h-0 min-w-0 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain">
        <!-- Steps: each with a spinner, a check mark, or why it blocks. -->
        <ol v-if="confirmState.steps?.length" class="flex flex-col gap-2 text-sm" aria-live="polite">
          <li v-for="s in confirmState.steps" :key="s.id" class="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
            <!-- A fixed, clipped box: a spinning square is wider at its corners, which
                 would make the list's scrollbar come and go. -->
            <span class="flex size-5 items-center justify-center overflow-hidden" :aria-label="s.state">
              <Loader2 v-if="s.state === 'running'" class="size-4 animate-spin text-muted-foreground" />
              <CircleCheckSolid v-else-if="s.state === 'done'" class="size-4 text-track-released" />
              <TriangleAlertSolid v-else-if="s.state === 'blocked' || s.state === 'review'" class="size-4 text-state-cleanup-foreground" />
              <CircleX v-else-if="s.state === 'failed'" class="size-4 text-destructive" />
              <span v-else class="size-3.5 rounded-full border-[1.5px] border-muted-foreground/40" />
            </span>
            <span class="leading-5 [overflow-wrap:anywhere]" :class="s.state === 'waiting' && 'text-muted-foreground'">{{ s.label }}</span>
            <ul v-if="s.detail?.length" class="col-start-2 mt-1 flex flex-col gap-0.5 text-xs [overflow-wrap:anywhere]"
              :class="s.state === 'done' ? 'text-muted-foreground' : s.state === 'failed' ? 'text-destructive' : 'text-state-cleanup-foreground'">
              <li v-for="d in s.detail" :key="d">{{ d }}</li>
            </ul>
            <!-- A step to review: its files behind a disclosure, and the button that goes ahead. -->
            <div v-if="s.state === 'review' && s.review" class="col-start-2 mt-2 flex flex-col items-start gap-2">
              <details class="group/files w-full rounded-md border">
                <summary class="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                  <ChevronRight class="size-3.5 transition-transform group-open/files:rotate-90" aria-hidden="true" />{{ s.review.summary }}
                </summary>
                <ul class="max-h-48 overflow-y-auto border-t px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">
                  <li v-for="f in s.review.files" :key="f" class="py-0.5">{{ f }}</li>
                </ul>
              </details>
              <Button variant="outline" size="sm" class="text-destructive hover:text-destructive" :disabled="phase === 'running'" @click="goAhead(s)">{{ s.review.action }}</Button>
            </div>
          </li>
        </ol>

        <!-- Lists scroll only up and down; long lines wrap instead of scrolling sideways. -->
        <div v-if="confirmState.list?.length" class="flex min-w-0 flex-col text-sm">
          <p v-if="confirmState.listTitle" class="mb-1 font-medium">{{ confirmState.listTitle }}</p>
          <ul class="list-disc pl-5 font-mono text-xs [overflow-wrap:anywhere]">
            <li v-for="item in confirmState.list" :key="item">{{ item }}</li>
          </ul>
        </div>
        <div v-if="confirmState.groups?.length" class="min-w-0 rounded-md border">
          <fieldset v-for="g in confirmState.groups" :key="g.title" class="border-t px-4 py-3 first:border-t-0">
            <legend class="sr-only">{{ g.title }}</legend>
            <p class="text-sm font-medium" aria-hidden="true">{{ g.title }}</p>
            <p v-if="g.note" class="mb-1 text-xs text-muted-foreground">{{ g.note }}</p>
            <label v-for="item in g.items" :key="item.id" class="flex items-start gap-2.5 py-2 text-sm">
              <Checkbox :model-value="checked.has(item.id)" class="mt-0.5" @update:model-value="(v) => toggle(item.id, v)" />
              <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span class="block">{{ item.label }}</span>
                <span v-if="item.detail" class="mt-0.5 block font-mono text-xs text-muted-foreground">{{ item.detail }}</span>
              </span>
            </label>
          </fieldset>
        </div>
      </div>

      <!-- Closing while work runs asks first. -->
      <AlertDialogFooter v-if="guarding" class="items-center sm:justify-between">
        <p class="text-sm">{{ phase === "checking" ? "Stop checking? Nothing has been changed." : "Stop after the current item? Items already done stay done." }}</p>
        <div class="flex gap-2">
          <Button variant="outline" @click="guarding = false">Keep going</Button>
          <Button variant="destructive" @click="stop">Stop</Button>
        </div>
      </AlertDialogFooter>
      <AlertDialogFooter v-else>
        <Button variant="outline" @click="requestClose">{{ phase === "finished" || !confirmState.ok ? "Close" : "Cancel" }}</Button>
        <!-- A plain button, not AlertDialogAction: that one closes the dialog
             before this click handler runs, and a close counts as Cancel. -->
        <Button v-if="confirmState.ok && phase !== 'finished'" :disabled="busy || (!!confirmState.groups?.length && !count)"
          :variant="confirmState.danger ? 'destructive' : 'default'" @click="onOk">
          <Loader2 v-if="phase === 'running'" class="animate-spin" aria-hidden="true" />
          {{ confirmState.groups?.length && count !== confirmState.groups.flatMap((g) => g.items).length
            ? confirmState.ok.replace(/\d+/, String(count)) : confirmState.ok }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
