<script setup lang="ts">
// A task row: a checkbox for the selection bar, the title, where its code
// lives, and its worktree track. Actions for one row are in the ⋯ menu (the
// one this row's situation calls for comes first) and the details panel;
// actions for many rows are in the selection bar.
import RefBadge from "@/components/app/RefBadge.vue"
import ProjectLink from "@/components/app/ProjectLink.vue"
import { computed } from "vue"
import ListRow from "./ListRow.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import StateDot from "./StateDot.vue"
import WorkTrack from "./WorkTrack.vue"
import { SESSION, ago, lastEvent, plain } from "@/lib/format"
import { chats, repoOf, sessions, worktreeById } from "@/lib/store"
import { chatTo, itemTo, newChatTo, open, openProject, router } from "@/lib/ui"
import { newestTaskChat } from "@/lib/chat"
import { isSelected, selecting, setSelected } from "@/lib/selection"
import { removeWorktrees, setTaskStatus } from "@/lib/actions"
import { ACTION_ICON, BUCKET_ICON, STATUS_ICON, WAITING_ICON } from "@/lib/icons"
import { isWaiting, sessionNeeds } from "@/lib/sessions"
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
// One time per row: the most recent event, named in its tooltip.
const last = computed(() => lastEvent(t.value, w.value, sessions.value.filter((s) => t.value.sessions.includes(s.id)).map((s) => s.last_activity), w.value ? repoOf(w.value) : undefined))
const live = computed(() => sessions.value.filter((s) => t.value.sessions.includes(s.id) && s.state !== "ended"))
const waiting = computed(() => live.value.filter(isWaiting))
// Reasons the group heading already states are not repeated on the row,
// except where the row's text carries a detail the heading cannot: the
// actual status value, or what is not on the remote.
const KEEP_DETAIL = ["unknown-status", "done-unsaved"]
const reasons = computed(() => t.value.reasons.filter((r) => r.code !== props.group || KEEP_DETAIL.includes(r.code)))

// The one action this row's situation calls for; it comes first in the menu
// (RowMenu moves a destructive one to the bottom).
// Without a group (a list of mixed tasks), a task that needs cleanup uses its first reason.
const primary = computed<MenuItem | null>(() => {
  const g = props.group ?? (t.value.bucket === "dangling" ? t.value.reasons[0]?.code : undefined)
  if (t.value.task && (g === "merged-not-done" || g === "pr-closed" || g === "stale" || g === "unknown-status")) {
    const st = g === "pr-closed" ? "abandoned" : g === "stale" ? "paused" : g === "unknown-status" ? "active" : "done"
    return { label: `Mark ${st}`, icon: STATUS_ICON[st], run: () => setTaskStatus(t.value.id, st) }
  }
  if (w.value?.cleanup?.safe && (g === "done-worktree" || g === "no-task" || g === "worktree-missing-dir")) {
    return { label: "Remove worktree", icon: ACTION_ICON.remove, danger: true, run: () => removeWorktrees([w.value!]) }
  }
  return null
})

const menu = computed<MenuItem[]>(() => {
  const p = primary.value
  const details = () => open(orphan.value ? "worktree" : "task", orphan.value ? t.value.worktree_id! : t.value.id)
  const items: MenuItem[] = p ? [p] : []
  items.push({ label: "Open details", icon: ACTION_ICON.details, run: details, separatorBefore: !!p && !p.danger })
  if (!orphan.value && w.value) items.push({ label: "Open worktree", icon: ACTION_ICON.worktree, run: () => open("worktree", w.value!.id) })
  items.push({ label: "Open project", icon: ACTION_ICON.project, run: () => openProject(t.value.project) })
  if (t.value.task) {
    // The task's newest chat first, when it has one: going back to it is the usual step.
    const c = newestTaskChat(chats.value, t.value.id)
    if (c) items.push({ label: "Open chat", icon: ACTION_ICON.chat, run: () => void router.push(chatTo(c.id)) })
    items.push({ label: "New chat", icon: ACTION_ICON.newChat, run: () => void router.push(newChatTo(t.value.id)) })
  }
  if (t.value.task) {
    const marks = ["active", "paused", "done", "abandoned"].filter((st) => st !== t.value.status_raw && `Mark ${st}` !== p?.label)
    marks.forEach((st, i) => items.push({ label: `Mark ${st}`, icon: STATUS_ICON[st], run: () => setTaskStatus(t.value.id, st), separatorBefore: i === 0 }))
  }
  if (w.value?.cleanup?.safe && p?.label !== "Remove worktree") items.push({ label: "Remove worktree", icon: ACTION_ICON.remove, run: () => removeWorktrees([w.value!]), danger: true, separatorBefore: true })
  return items
})
</script>

<template>
  <ListRow :title="plain(t.title)" :checked="isSelected(t.id)"
    :kind="orphan ? 'worktree' : 'task'" :id="orphan ? t.worktree_id! : t.id">
    <template #select>
      <input type="checkbox" data-row-select :checked="isSelected(t.id)" :aria-label="`Select ${plain(t.title)}`"
        class="size-4 cursor-pointer accent-primary transition-opacity"
        :class="!isSelected(t.id) && !selecting && 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:opacity-100'"
        @change="setSelected([t.id], ($event.target as HTMLInputElement).checked)" />
    </template>
    <template #meta>
      <ProjectLink v-if="showProject" :slug="t.project" />
      <RefBadge v-if="!orphan && w && where !== plain(t.title)" :to="itemTo('worktree', w.id)">{{ where }}</RefBadge>
      <RefBadge v-else-if="!orphan && where !== plain(t.title)">{{ where }}</RefBadge>
      <RefBadge v-if="branch">{{ branch }}</RefBadge>
      <!-- Plain text: the row opens the task's panel, which shows its sessions.
           A session waiting on you gets its own line below instead. -->
      <StateDot v-for="s in live.filter((x) => !isWaiting(x))" :key="s.id" :mark="SESSION[s.state].mark" :label="SESSION[s.state].label" />
    </template>
    <template v-if="reasons.length || waiting.length" #reasons>
      <ul class="mt-1 flex flex-col gap-0.5 text-xs">
        <!-- The one loud line: a session waiting on you, and what it asks. -->
        <li v-for="s in waiting" :key="s.id" class="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <component :is="WAITING_ICON" class="size-3.5 shrink-0 text-state-cleanup-foreground" aria-hidden="true" /><span class="truncate" :title="sessionNeeds(s) ?? undefined">{{ sessionNeeds(s) ?? "Waiting on you" }}</span>
        </li>
        <!-- Cleanup is housekeeping: muted, with a broom. -->
        <li v-for="r in reasons" :key="r.code + r.text" class="flex items-center gap-1.5 text-muted-foreground">
          <component :is="BUCKET_ICON.dangling" class="size-3.5 shrink-0" aria-hidden="true" />{{ r.text }}
        </li>
      </ul>
    </template>
    <template #side>
      <div class="shrink-0 @3xl:w-[6.5rem]" :class="!w && 'hidden @3xl:block'"><WorkTrack v-if="w" :worktree="w" /></div>
      <span class="shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground tabular @3xl:w-24"
        :title="last ? `${last.what} ${ago(last.at)}` : undefined">{{ last ? ago(last.at) : "unknown" }}</span>
    </template>
    <template #menu>
      <RowMenu :items="menu" :label="`More actions for ${plain(t.title)}`" />
    </template>
  </ListRow>
</template>
