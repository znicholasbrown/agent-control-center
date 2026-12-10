<script setup lang="ts">
// Worktrees grouped by what each one needs next: unsaved work first (look
// before anything else), then work in progress, then ready to remove. A long
// group shows its most recent rows and folds the rest behind "Show N more":
// people come here to find one worktree or to clean up, not to read them all.
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import ShowMoreRow from "@/components/app/ShowMoreRow.vue"
import RowGroup from "@/components/app/RowGroup.vue"
import WorktreeRow from "@/components/app/WorktreeRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { worktreeKind } from "@/lib/format"
import { worktrees } from "@/lib/store"
import { ui } from "@/lib/ui"
import { keepWorktree } from "@/lib/filters"
import { removeWorktrees } from "@/lib/actions"
import { WORKTREE_ICON } from "@/lib/icons"
import { plural } from "@/lib/format"
import type { Worktree } from "@/lib/types"

type Kind = keyof typeof WORKTREE_ICON
const TITLE: Record<Kind, string> = { unsaved: "Unsaved work", progress: "In progress", ready: "Ready to remove" }
// Fold a group only when it is long; then show this many rows.
const FOLD_OVER = 8
const SHOWN = 5

const recent = (a: Worktree, b: Worktree) => (b.last_activity ?? "").localeCompare(a.last_activity ?? "") || a.name.localeCompare(b.name)

const groups = computed(() => {
  const by: Record<Kind, Worktree[]> = { unsaved: [], progress: [], ready: [] }
  for (const w of worktrees.value) if (!w.is_main && keepWorktree(w)) by[worktreeKind(w)].push(w)
  return (Object.keys(by) as Kind[]).filter((k) => by[k].length).map((k) => ({ kind: k, rows: by[k].sort(recent) }))
})
const expanded = ref(new Set<Kind>())
const folds = (k: Kind, n: number) => !ui.query && n > FOLD_OVER && !expanded.value.has(k)
const shown = (k: Kind, ws: Worktree[]) => (folds(k, ws.length) ? ws.slice(0, SHOWN) : ws)
const toggle = (k: Kind) => {
  const next = new Set(expanded.value)
  if (!next.delete(k)) next.add(k)
  expanded.value = next
}
</script>

<template>
  <RowGroup v-for="g in groups" :key="g.kind" :title="TITLE[g.kind]" :icon="WORKTREE_ICON[g.kind]">
    <template v-if="g.kind === 'ready'" #action>
      <Button variant="outline" size="sm" @click="removeWorktrees(g.rows)">
        <component :is="WORKTREE_ICON.ready" aria-hidden="true" />Clean up {{ plural(g.rows.length, "worktree") }}
      </Button>
    </template>
    <WorktreeRow v-for="w in shown(g.kind, g.rows)" :key="w.id" :worktree="w" show-repo />
    <ShowMoreRow v-if="!ui.query && g.rows.length > FOLD_OVER" :hidden="g.rows.length - SHOWN" :open="expanded.has(g.kind)" @toggle="toggle(g.kind)" />
  </RowGroup>
  <EmptyState v-if="!groups.length" what="worktrees" title="No worktrees" />
</template>
