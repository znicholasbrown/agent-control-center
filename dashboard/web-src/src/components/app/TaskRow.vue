<script setup lang="ts">
// A task row: title, where its code lives, its worktree track, and at most
// one primary action. Everything else is in the ⋯ menu and the details panel.
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import ListRow from "./ListRow.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import StateDot from "./StateDot.vue"
import WorkTrack from "./WorkTrack.vue"
import { BUCKET, SESSION, ago, plain } from "@/lib/format"
import { projectName, sessions, worktreeById } from "@/lib/store"
import { open } from "@/lib/ui"
import { removeWorktrees, setTaskStatus } from "@/lib/actions"
import type { Task } from "@/lib/types"

const props = defineProps<{ task: Task; group?: string; showProject?: boolean }>()
const t = computed(() => props.task)
const w = computed(() => (t.value.worktree_id ? worktreeById.value.get(t.value.worktree_id) : undefined))
const orphan = computed(() => t.value.kind === "orphan-worktree")
const where = computed(() => (w.value ? `${w.value.repo}/${w.value.name}` : t.value.task ?? ""))
const branch = computed(() => {
  const b = t.value.branch
  return b && b !== "none" && (!w.value || b !== w.value.name) && b !== where.value ? b : ""
})
const live = computed(() => sessions.value.filter((s) => t.value.sessions.includes(s.id) && s.state !== "ended"))
// Reasons the group heading already states are not repeated on the row.
const reasons = computed(() => t.value.reasons.filter((r) => r.code !== props.group))

// The one action this row's situation calls for.
const primary = computed<{ label: string; run: () => void } | null>(() => {
  const g = props.group
  if (t.value.task && (g === "merged-not-done" || g === "pr-closed" || g === "stale" || g === "unknown-status")) {
    const st = g === "pr-closed" ? "abandoned" : g === "stale" ? "paused" : g === "unknown-status" ? "active" : "done"
    return { label: `Mark ${st}`, run: () => setTaskStatus(t.value.id, st) }
  }
  if (w.value?.cleanup?.safe && (g === "done-worktree" || g === "no-task" || g === "worktree-missing-dir")) {
    return { label: "Remove…", run: () => removeWorktrees([w.value!]) }
  }
  return null
})

const menu = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [{ label: "Open details", run: () => open(orphan.value ? "worktree" : "task", orphan.value ? t.value.worktree_id! : t.value.id) }]
  if (t.value.task) {
    for (const st of ["active", "paused", "done", "abandoned"]) {
      if (st !== t.value.status_raw) items.push({ label: `Mark ${st}`, run: () => setTaskStatus(t.value.id, st), separatorBefore: st === "active" })
    }
  }
  if (w.value?.cleanup?.safe) items.push({ label: "Remove worktree…", run: () => removeWorktrees([w.value!]), danger: true, separatorBefore: true })
  return items
})
</script>

<template>
  <ListRow :rail="BUCKET[t.bucket].mark" :title="plain(t.title)"
    :kind="orphan ? 'worktree' : 'task'" :id="orphan ? t.worktree_id! : t.id">
    <template #meta>
      <span v-if="showProject">{{ projectName(t.project) }}</span>
      <span v-if="!orphan && where !== plain(t.title)" class="truncate font-mono text-[0.8rem] text-foreground/75">{{ where }}</span>
      <span v-if="branch" class="truncate font-mono text-[0.8rem] text-foreground/75">{{ branch }}</span>
      <StateDot v-for="s in live" :key="s.id" :mark="SESSION[s.state].mark" :label="SESSION[s.state].label" />
    </template>
    <template v-if="reasons.length" #reasons>
      <ul class="mt-1 flex flex-col gap-0.5 text-xs text-state-cleanup-foreground">
        <li v-for="r in reasons" :key="r.code + r.text">{{ r.text }}</li>
      </ul>
    </template>
    <template #side>
      <div class="min-w-0 basis-full @3xl:w-[19rem] @3xl:basis-auto" :class="!w && 'hidden @3xl:block'"><WorkTrack v-if="w" :worktree="w" /></div>
      <span class="shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground tabular @3xl:w-20">{{ ago(t.last_activity) }}</span>
    </template>
    <template #action>
      <Button v-if="primary" variant="outline" size="sm" @click="primary.run()">{{ primary.label }}</Button>
    </template>
    <template #menu>
      <RowMenu :items="menu" :label="`More actions for ${plain(t.title)}`" />
    </template>
  </ListRow>
</template>
