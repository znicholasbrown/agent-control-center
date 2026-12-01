<script setup lang="ts">
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import ListRow from "./ListRow.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import WorkTrack from "./WorkTrack.vue"
import { ago, hasLocalWork, localOnly, plural, removeBlocker } from "@/lib/format"
import { taskById } from "@/lib/store"
import { open } from "@/lib/ui"
import { copy, removeWorktrees } from "@/lib/actions"
import type { Worktree } from "@/lib/types"

const props = defineProps<{ worktree: Worktree }>()
const w = computed(() => props.worktree)
const task = computed(() => (w.value.task_id ? taskById.value.get(w.value.task_id) : undefined))
const title = computed(() => (task.value && task.value.task !== w.value.name ? `${w.value.name} for ${task.value.task}` : w.value.name))
const menu = computed<MenuItem[]>(() => [
  { label: "Open details", run: () => open("worktree", w.value.id) },
  ...(task.value ? [{ label: "Open task", run: () => open("task", task.value!.id) }] : []),
  { label: "Copy cd command", run: () => copy(`cd ${w.value.path}`) },
  ...(w.value.cleanup?.safe ? [{ label: "Remove worktree…", run: () => removeWorktrees([w.value]), danger: true, separatorBefore: true }] : []),
])
</script>

<template>
  <ListRow :rail="hasLocalWork(w) ? 'bg-state-cleanup' : 'bg-border'" :title="title" kind="worktree" :id="w.id">
    <template #meta>
      <span v-if="w.branch && w.branch !== w.name" class="truncate font-mono text-[0.8rem] text-foreground/75">{{ w.branch }}</span>
      <span v-if="!w.branch" class="font-mono text-[0.8rem]">detached</span>
      <span v-if="!task && !w.is_main" class="text-state-cleanup-foreground">No task</span>
      <span v-if="w.missing" class="font-medium text-state-cleanup-foreground">Folder is missing</span>
      <span v-if="w.dirty" class="font-medium text-state-cleanup-foreground">{{ plural(w.dirty, "changed file") }}</span>
      <span v-if="w.untracked" class="font-medium text-state-cleanup-foreground">{{ plural(w.untracked, "untracked file") }}</span>
      <span v-if="localOnly(w)" class="font-medium text-state-cleanup-foreground">{{ plural(localOnly(w), "commit") }} only here</span>
      <span v-if="w.cleanup?.suggested">Safe to remove</span>
      <span v-if="w.pr_note">{{ w.pr_note }}</span>
    </template>
    <template #side>
      <div class="min-w-0 basis-full @3xl:w-[19rem] @3xl:basis-auto"><WorkTrack :worktree="w" /></div>
      <span class="shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground tabular @3xl:w-20">{{ ago(w.last_activity) }}</span>
    </template>
    <template #action>
      <Button v-if="w.cleanup?.suggested" variant="outline" size="sm" @click="removeWorktrees([w])">Remove…</Button>
      <span v-else-if="!w.is_main && !w.cleanup?.safe" class="text-xs text-muted-foreground" :title="w.cleanup?.reason">{{ removeBlocker(w) }}</span>
    </template>
    <template #menu>
      <RowMenu :items="menu" :label="`More actions for ${w.name}`" />
    </template>
  </ListRow>
</template>
