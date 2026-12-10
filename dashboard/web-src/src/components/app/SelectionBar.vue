<script setup lang="ts">
// The bar for the selected task rows: how many, and the actions that apply
// to all of them. It sticks under the page header while you scroll. Each
// action asks for confirmation with the full list; a confirmed action clears
// the selection. Esc clears it too.
import { computed, onBeforeUnmount, onMounted } from "vue"
import { Button } from "@/components/ui/button"
import { plural } from "@/lib/format"
import { taskById, worktreeById } from "@/lib/store"
import { bulkTaskStatus, removeWorktrees } from "@/lib/actions"
import { clearSelection, selection } from "@/lib/selection"
import { ACTION_ICON, STATUS_ICON } from "@/lib/icons"
import type { Worktree } from "@/lib/types"

const picked = computed(() => [...selection.value].map((id) => taskById.value.get(id)).filter((t) => !!t))
// Rows for worktrees with no task cannot take a status.
const withFile = computed(() => picked.value.filter((t) => !!t.task))
const removable = computed(() => picked.value
  .map((t) => (t.worktree_id ? worktreeById.value.get(t.worktree_id) : undefined))
  .filter((w): w is Worktree => !!w && !!w.cleanup?.safe))
const STATUSES = ["done", "paused", "active", "abandoned"] as const
// A status every selected task already has is not offered.
const statuses = computed(() => STATUSES.filter((s) => withFile.value.some((t) => t.status_raw !== s)))

async function mark(status: string) {
  if (await bulkTaskStatus(withFile.value.filter((t) => t.status_raw !== status).map((t) => t.id), status)) clearSelection()
}
async function remove() {
  if (await removeWorktrees(removable.value)) clearSelection()
}

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || !selection.value.size) return
  if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"], [role="listbox"]')) return
  clearSelection()
}
onMounted(() => window.addEventListener("keydown", onKey))
onBeforeUnmount(() => window.removeEventListener("keydown", onKey))
</script>

<template>
  <div v-if="picked.length" role="toolbar" aria-label="Selected tasks"
    class="sticky top-[calc(var(--header-h,4.5rem)+0.75rem)] z-10 mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-lg">
    <span class="font-semibold" aria-live="polite">{{ plural(picked.length, "task") }} selected</span>
    <span class="flex-1" />
    <Button v-for="(s, i) in statuses" :key="s" size="sm" :variant="i === 0 ? 'secondary' : 'ghost'"
      :class="i > 0 && 'text-background hover:bg-background/15 hover:text-background'" @click="mark(s)"><component :is="STATUS_ICON[s]" aria-hidden="true" />Mark {{ s }}</Button>
    <Button v-if="removable.length" size="sm" variant="ghost" class="text-background hover:bg-background/15 hover:text-background" @click="remove">
      <component :is="ACTION_ICON.remove" aria-hidden="true" />Remove {{ plural(removable.length, "worktree") }}
    </Button>
    <Button size="sm" variant="ghost" class="text-background/70 hover:bg-background/15 hover:text-background" @click="clearSelection">Clear</Button>
  </div>
</template>
