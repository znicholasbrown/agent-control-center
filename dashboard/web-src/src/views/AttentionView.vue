<script setup lang="ts">
// Needs attention (and Needs cleanup): every problem grouped by cause, each
// group with one sentence on what to do and, where it helps, a bulk action.
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import RowGroup from "@/components/app/RowGroup.vue"
import TaskRow from "@/components/app/TaskRow.vue"
import SessionRow from "@/components/app/SessionRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { GROUP, fmtSize, plural } from "@/lib/format"
import { projects, sessions, tasks, worktreeById } from "@/lib/store"
import { go, inProject, matches, ui } from "@/lib/ui"
import { bulkTaskStatus, removeWorktrees } from "@/lib/actions"
import type { Task } from "@/lib/types"

const props = defineProps<{ withSessions: boolean }>()

const waiting = computed(() => props.withSessions
  ? sessions.value.filter((s) => (s.state === "waiting" || s.state === "needs-you") && inProject(s.project)
    && matches(s.cwd, s.last_prompt, s.first_prompt, s.worktree_id))
  : [])

const groups = computed(() => {
  const by = new Map<string, Task[]>()
  for (const t of tasks.value) {
    if (!inProject(t.project) || !matches(t.id, t.title, t.branch, t.repo, t.ticket, t.worktree_id)) continue
    const unknown = t.reasons.some((r) => r.code === "unknown-status")
    if (t.bucket !== "dangling" && !(props.withSessions && unknown)) continue
    const code = t.reasons[0]?.code ?? "other"
    by.set(code, [...(by.get(code) ?? []), t])
  }
  const order = Object.keys(GROUP)
  return [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
})

const unusedClones = computed(() => projects.value.filter((p) => inProject(p.slug)).flatMap((p) => p.clones.filter((c) => c.flags.length)))
const unusedKb = computed(() => unusedClones.value.reduce((a, c) => a + (c.size_kb ?? 0), 0))

function safeWorktrees(ts: Task[]) {
  return ts.map((t) => (t.worktree_id ? worktreeById.value.get(t.worktree_id) : undefined)).filter((w) => !!w && !!w.cleanup?.safe) as NonNullable<ReturnType<typeof worktreeById.value.get>>[]
}
</script>

<template>
  <RowGroup v-if="waiting.length" title="Sessions waiting on you" note="A turn ended, or a tool needs permission.">
    <SessionRow v-for="s in waiting" :key="s.id" :session="s" />
  </RowGroup>

  <RowGroup v-for="[code, ts] in groups" :key="code" :title="GROUP[code]?.[0] ?? 'Other'"
    :note="`${plural(ts.length, code === 'no-task' || code === 'worktree-missing-dir' ? 'worktree' : 'task')}. ${GROUP[code]?.[1] ?? ''}`">
    <template #action>
      <Button v-if="code === 'merged-not-done' && ts.length > 1" variant="outline" size="sm"
        @click="bulkTaskStatus(ts.map((t) => t.id), 'done')">Mark {{ ts.length }} done…</Button>
      <Button v-else-if="(code === 'done-worktree' || code === 'no-task') && safeWorktrees(ts).length > 1" variant="outline" size="sm"
        @click="removeWorktrees(safeWorktrees(ts))">Remove {{ safeWorktrees(ts).length }} worktrees…</Button>
    </template>
    <TaskRow v-for="t in ts" :key="t.id" :task="t" :group="code" :show-project="!ui.project" />
  </RowGroup>

  <section v-if="withSessions && unusedClones.length && !ui.query" class="mt-6 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4">
    <div class="min-w-0 flex-1">
      <h2 class="text-sm font-semibold">Clones not in use</h2>
      <p class="text-xs text-muted-foreground">
        {{ plural(unusedClones.length, "clone") }}<template v-if="unusedKb">, {{ fmtSize(unusedKb) }}</template>.
        No worktree or open task uses them, or their project is done.
      </p>
    </div>
    <Button variant="outline" size="sm" @click="go('projects')">Review in Projects</Button>
  </section>

  <EmptyState v-if="!waiting.length && !groups.length && (!withSessions || !unusedClones.length || ui.query)"
    what="tasks" title="Nothing needs attention" description="No task needs cleanup and no session is waiting on you." />
</template>
