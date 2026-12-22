<script setup lang="ts">
// The bar for the selected rows, goals and sessions: how many, and the
// actions that apply to all of them. It sticks under the page header while you
// scroll. Archive runs at once (its toast has Undo); the other actions ask for
// confirmation. A finished action clears the selection. Esc clears it too.
import { computed, onBeforeUnmount, onMounted } from "vue"
import { Button } from "@/components/ui/button"
import { plural } from "@/lib/format"
import { goalById, sessions, worktreesOf } from "@/lib/store"
import { archive, removeSessions, unarchive } from "@/lib/session-tabs"
import { bulkGoalStatus, removeWorktrees } from "@/lib/actions"
import { clearSelection, selection } from "@/lib/selection"
import { ACTION_ICON, STATUS_ICON } from "@/lib/icons"

const picked = computed(() => [...selection.value].map((id) => goalById.value.get(id)).filter((t) => !!t))
const pickedSessions = computed(() => sessions.value.filter((s) => selection.value.has(s.id)))
const toArchive = computed(() => pickedSessions.value.filter((s) => !s.archived).map((s) => s.id))
const toUnarchive = computed(() => pickedSessions.value.filter((s) => s.archived).map((s) => s.id))
// A session with a running turn cannot be deleted.
const deletable = computed(() => pickedSessions.value.every((s) => s.state !== "working"))
const label = computed(() => [picked.value.length && plural(picked.value.length, "goal"), pickedSessions.value.length && plural(pickedSessions.value.length, "session")].filter(Boolean).join(", "))
// Rows for worktrees with no goal cannot take a status.
const withFile = computed(() => picked.value.filter((t) => !!t.goal))
const removable = computed(() => [...new Set(picked.value.flatMap(worktreesOf))].filter((w) => !!w.cleanup?.safe))
const STATUSES = ["done", "paused", "active", "abandoned"] as const
// A status every selected goal already has is not offered.
const statuses = computed(() => STATUSES.filter((s) => withFile.value.some((t) => t.status_raw !== s)))

async function mark(status: string) {
  if (await bulkGoalStatus(withFile.value.filter((t) => t.status_raw !== status).map((t) => t.id), status)) clearSelection()
}
async function remove() {
  if (await removeWorktrees(removable.value)) clearSelection()
}

async function run(fn: Promise<boolean>) {
  if (await fn) clearSelection()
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
  <div v-if="picked.length || pickedSessions.length" role="toolbar" aria-label="Selected rows"
    class="sticky top-[calc(var(--header-h,4.5rem)+0.75rem)] z-[15] mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-lg">
    <span class="font-semibold" aria-live="polite">{{ label }} selected</span>
    <span class="flex-1" />
    <Button v-for="(s, i) in statuses" :key="s" size="sm" :variant="i === 0 ? 'secondary' : 'ghost'"
      :class="i > 0 && 'text-background hover:bg-background/15 hover:text-background'" @click="mark(s)"><component :is="STATUS_ICON[s]" aria-hidden="true" />Mark {{ s }}</Button>
    <Button v-if="removable.length" size="sm" variant="ghost" class="text-background hover:bg-background/15 hover:text-background" @click="remove">
      <component :is="ACTION_ICON.remove" aria-hidden="true" />Remove {{ plural(removable.length, "worktree") }}
    </Button>
    <Button v-if="toArchive.length" size="sm" variant="secondary" data-archive-selected @click="run(archive(toArchive))"><component :is="ACTION_ICON.archive" aria-hidden="true" />Archive</Button>
    <Button v-if="toUnarchive.length" size="sm" :variant="toArchive.length ? 'ghost' : 'secondary'" :class="toArchive.length > 0 && 'text-background hover:bg-background/15 hover:text-background'"
      @click="run(unarchive(toUnarchive))"><component :is="ACTION_ICON.unarchive" aria-hidden="true" />Unarchive</Button>
    <Button v-if="pickedSessions.length && deletable" size="sm" variant="ghost" class="text-background hover:bg-background/15 hover:text-background" @click="run(removeSessions(pickedSessions.map((s) => s.id)))">
      <component :is="ACTION_ICON.remove" aria-hidden="true" />Delete
    </Button>
    <Button size="sm" variant="ghost" class="text-background/70 hover:bg-background/15 hover:text-background" @click="clearSelection">Clear</Button>
  </div>
</template>
