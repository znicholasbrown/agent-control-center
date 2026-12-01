<script setup lang="ts">
// The details panel for a task, worktree, or session. Every action for the
// item lives here; rows show at most one.
import { computed, ref, watch } from "vue"
import { Copy } from "@lucide/vue"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import StateDot from "./StateDot.vue"
import WorkTrack from "./WorkTrack.vue"
import { BUCKET, SESSION, ago, localOnly, plain, plural, safeUrl, typed } from "@/lib/format"
import { getJSON, sessions, taskById, worktreeById } from "@/lib/store"
import { open, ui } from "@/lib/ui"
import { copy, removeWorktrees, setTaskStatus } from "@/lib/actions"
import { renderMarkdown } from "@/lib/markdown"
import type { Session, Worktree } from "@/lib/types"

const isOpen = computed({
  get: () => !!ui.selected,
  set: (v: boolean) => { if (!v) ui.selected = null },
})
const task = computed(() => (ui.selected?.kind === "task" ? taskById.value.get(ui.selected.id) : undefined))
const worktree = computed<Worktree | undefined>(() => {
  if (ui.selected?.kind === "worktree") return worktreeById.value.get(ui.selected.id)
  return task.value?.worktree_id ? worktreeById.value.get(task.value.worktree_id) : undefined
})
const session = computed(() => (ui.selected?.kind === "session" ? sessions.value.find((s) => s.id === ui.selected!.id) : undefined))
const taskSessions = computed<Session[]>(() => (task.value ? sessions.value.filter((s) => task.value!.sessions.includes(s.id)) : []))
const linkedTask = computed(() => {
  if (worktree.value?.task_id && ui.selected?.kind === "worktree") return taskById.value.get(worktree.value.task_id)
  if (session.value) return [...taskById.value.values()].find((t) => t.sessions.includes(session.value!.id))
  return undefined
})

// The handoff file, loaded on demand and reloaded when the task changes.
const handoff = ref<{ state: "idle" | "loading" | "error" | "ok"; text?: string; error?: string }>({ state: "idle" })
async function loadHandoff() {
  if (!task.value?.task) { handoff.value = { state: "idle" }; return }
  handoff.value = { state: "loading" }
  try {
    const j = await getJSON<{ text: string }>(`/api/handoff?id=${encodeURIComponent(task.value.id)}`)
    handoff.value = { state: "ok", text: j.text }
  } catch (e) { handoff.value = { state: "error", error: (e as Error).message } }
}
watch(() => [task.value?.id, task.value?.updated, task.value?.status_raw], loadHandoff, { immediate: true })
const rendered = computed(() => (handoff.value.text ? renderMarkdown(handoff.value.text) : null))

const STATUSES = ["active", "paused", "done", "abandoned"]
</script>

<template>
  <Sheet v-model:open="isOpen">
    <SheetContent class="w-full gap-0 overflow-y-auto sm:max-w-xl">
      <!-- Task -->
      <template v-if="task">
        <SheetHeader class="pr-12">
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StateDot :mark="BUCKET[task.bucket].mark" :label="BUCKET[task.bucket].label" />
            <span class="font-mono">{{ task.id }}</span>
          </div>
          <SheetTitle class="text-lg leading-snug">{{ plain(task.title) }}</SheetTitle>
          <SheetDescription v-if="task.current_state" class="line-clamp-3">{{ plain(task.current_state) }}</SheetDescription>
        </SheetHeader>
        <div class="flex flex-col gap-6 px-4 pb-8">
          <ul v-if="task.reasons.length" class="flex flex-col gap-1 rounded-lg border border-state-cleanup/40 bg-state-cleanup/5 p-3 text-sm text-state-cleanup-foreground">
            <li v-for="r in task.reasons" :key="r.code + r.text">{{ r.text }}</li>
          </ul>
          <section v-if="task.task">
            <h3 class="mb-2 text-xs font-medium text-muted-foreground">Task status</h3>
            <!-- Buttons, not tabs: arrow keys must not write a status to the handoff file. -->
            <div role="group" aria-label="Task status" class="inline-flex rounded-lg border p-0.5">
              <Button v-for="s in STATUSES" :key="s" size="sm" class="capitalize"
                :variant="task.status_raw === s ? 'secondary' : 'ghost'" :aria-pressed="task.status_raw === s"
                @click="task.status_raw !== s && setTaskStatus(task.id, s)">{{ s }}</Button>
            </div>
            <p class="mt-1.5 text-xs text-muted-foreground">Saves to the handoff file. The next sync pushes it.</p>
          </section>
          <section v-if="task.next_step">
            <h3 class="mb-1 text-xs font-medium text-muted-foreground">Next step</h3>
            <div class="prose-handoff text-sm" v-html="renderMarkdown(task.next_step).html" />
          </section>
        </div>
      </template>

      <!-- Worktree (alone, or as part of a task) -->
      <template v-if="ui.selected?.kind === 'worktree' && worktree">
        <SheetHeader class="pr-12">
          <div class="text-xs text-muted-foreground font-mono">{{ worktree.project }}/{{ worktree.repo }}</div>
          <SheetTitle class="text-lg">{{ worktree.name }}</SheetTitle>
          <SheetDescription v-if="linkedTask">
            Task <button class="underline underline-offset-4" @click="open('task', linkedTask.id)">{{ linkedTask.task }}</button>
          </SheetDescription>
          <SheetDescription v-else-if="!worktree.is_main" class="text-state-cleanup-foreground">No handoff names this worktree.</SheetDescription>
        </SheetHeader>
      </template>
      <section v-if="worktree && (task || ui.selected?.kind === 'worktree')" class="flex flex-col gap-4 px-4 pb-8">
        <h3 v-if="task" class="text-xs font-medium text-muted-foreground">Worktree</h3>
        <WorkTrack :worktree="worktree" size="lg" />
        <dl class="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt class="text-muted-foreground">Folder</dt><dd class="break-all font-mono text-xs">{{ worktree.rel }}</dd>
          <dt class="text-muted-foreground">Branch</dt><dd class="break-all font-mono text-xs">{{ worktree.branch ?? "detached" }}</dd>
          <template v-if="worktree.pr">
            <dt class="text-muted-foreground">Pull request</dt>
            <dd><a :href="safeUrl(worktree.pr.url)" target="_blank" rel="noopener" class="underline underline-offset-4">#{{ worktree.pr.number }} {{ worktree.pr.title }}</a>
              <span class="text-muted-foreground"> ({{ worktree.pr.state.toLowerCase() }}{{ worktree.pr.isDraft ? ", draft" : "" }}{{ worktree.pr.reviewDecision ? `, ${worktree.pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : "" }})</span></dd>
          </template>
          <template v-if="worktree.pr_note"><dt class="text-muted-foreground">Note</dt><dd>{{ worktree.pr_note }}</dd></template>
          <template v-if="worktree.trunk"><dt class="text-muted-foreground">Compared with {{ worktree.trunk.ref }}</dt><dd>{{ worktree.trunk.ahead }} ahead, {{ worktree.trunk.behind }} behind</dd></template>
          <dt class="text-muted-foreground">Local state</dt>
          <dd>{{ worktree.dirty == null ? "not checked" : `${plural(worktree.dirty, "changed file")}, ${plural(worktree.untracked ?? 0, "untracked file")}, ${plural(localOnly(worktree), "commit")} only here` }}</dd>
          <template v-if="worktree.head"><dt class="text-muted-foreground">Last commit</dt><dd>{{ worktree.head.subject }} <span class="text-muted-foreground">{{ ago(worktree.head.date) }}</span></dd></template>
        </dl>
        <div class="flex items-center gap-3 rounded-lg border p-3 text-sm" :class="!worktree.cleanup?.safe && 'border-state-cleanup/40'">
          <span class="flex-1">{{ worktree.cleanup?.safe ? worktree.cleanup.reason : `This worktree cannot be removed: ${worktree.cleanup?.reason}.` }}</span>
          <Button v-if="worktree.cleanup?.safe && !worktree.is_main" variant="destructive" size="sm" @click="removeWorktrees([worktree])">Remove worktree…</Button>
        </div>
        <div>
          <h3 class="mb-1 text-xs font-medium text-muted-foreground">Open in a terminal</h3>
          <div class="flex items-start gap-2">
            <code class="flex-1 break-all rounded-md border bg-muted px-2 py-1.5 font-mono text-xs">cd {{ worktree.path }}</code>
            <Button variant="outline" size="icon-sm" aria-label="Copy the cd command" @click="copy(`cd ${worktree.path}`)"><Copy /></Button>
          </div>
        </div>
      </section>

      <!-- Session -->
      <template v-if="session">
        <SheetHeader class="pr-12">
          <div class="text-xs text-muted-foreground font-mono">{{ session.id }}</div>
          <SheetTitle class="line-clamp-3 text-lg leading-snug">{{ typed(session.last_prompt) ?? typed(session.first_prompt) ?? "Session" }}</SheetTitle>
          <SheetDescription v-if="linkedTask">
            Task <button class="underline underline-offset-4" @click="open('task', linkedTask.id)">{{ linkedTask.task }}</button>
          </SheetDescription>
        </SheetHeader>
      </template>
      <section v-for="s in (session ? [session] : taskSessions)" :key="s.id" class="flex flex-col gap-3 border-t px-4 py-4">
        <h3 v-if="!session" class="text-xs font-medium text-muted-foreground">Session</h3>
        <dl class="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt class="text-muted-foreground">State</dt><dd><StateDot :mark="SESSION[s.state].mark" :label="SESSION[s.state].label" /><span v-if="s.notification">: {{ s.notification }}</span></dd>
          <dt class="text-muted-foreground">Started</dt><dd>{{ ago(s.started_at) }}</dd>
          <dt class="text-muted-foreground">Last activity</dt><dd>{{ ago(s.last_activity) }}</dd>
          <template v-if="s.ended_at"><dt class="text-muted-foreground">Ended</dt><dd>{{ ago(s.ended_at) }} ({{ s.end_reason }})</dd></template>
          <dt class="text-muted-foreground">Turns</dt><dd>{{ s.turns || 0 }}<template v-if="s.compactions">, {{ plural(s.compactions, "compaction") }}</template></dd>
          <template v-if="typed(s.first_prompt)"><dt class="text-muted-foreground">First prompt</dt><dd>{{ s.first_prompt }}</dd></template>
          <template v-if="typed(s.last_prompt) && s.last_prompt !== s.first_prompt"><dt class="text-muted-foreground">Last prompt</dt><dd>{{ s.last_prompt }}</dd></template>
        </dl>
        <div>
          <h3 class="mb-1 text-xs font-medium text-muted-foreground">Resume in a terminal</h3>
          <div class="flex items-start gap-2">
            <code class="flex-1 break-all rounded-md border bg-muted px-2 py-1.5 font-mono text-xs">{{ s.resume }}</code>
            <Button variant="outline" size="icon-sm" aria-label="Copy the resume command" @click="copy(s.resume)"><Copy /></Button>
          </div>
        </div>
      </section>

      <!-- Handoff file -->
      <section v-if="task?.task" class="border-t px-4 py-4">
        <h3 class="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          Handoff <span class="font-mono font-normal">{{ task.handoff_rel }}</span>
        </h3>
        <p v-if="handoff.state === 'loading'" class="text-sm text-muted-foreground">Loading the handoff.</p>
        <div v-else-if="handoff.state === 'error'" class="flex items-center gap-3 text-sm">
          <span>Could not load the handoff: {{ handoff.error }}.</span>
          <Button variant="outline" size="sm" @click="loadHandoff">Try again</Button>
        </div>
        <template v-else-if="rendered">
          <pre v-if="rendered.frontmatter" class="mb-3 whitespace-pre-wrap font-mono text-xs text-muted-foreground">{{ rendered.frontmatter }}</pre>
          <div class="prose-handoff text-sm" v-html="rendered.html" />
        </template>
        <Badge v-if="task.ticket && task.ticket !== 'none'" variant="outline" class="mt-3">Ticket {{ task.ticket }}</Badge>
      </section>
    </SheetContent>
  </Sheet>
</template>
