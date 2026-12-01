<script setup lang="ts">
// Active, Paused, or Finished tasks, grouped by project.
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import RowGroup from "@/components/app/RowGroup.vue"
import TaskRow from "@/components/app/TaskRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { plural } from "@/lib/format"
import { projectName, tasks } from "@/lib/store"
import { inProject, matches, ui } from "@/lib/ui"
import type { Bucket, Task } from "@/lib/types"

const props = defineProps<{ bucket: Bucket; label: string }>()
const LIMIT = 30
const expanded = ref(new Set<string>())

const groups = computed(() => {
  const by = new Map<string, Task[]>()
  for (const t of tasks.value) {
    if (t.bucket !== props.bucket || !inProject(t.project)) continue
    if (!matches(t.id, t.title, t.branch, t.repo, t.ticket, t.worktree_id)) continue
    by.set(t.project, [...(by.get(t.project) ?? []), t])
  }
  return [...by.entries()].sort((a, b) => projectName(a[0]).localeCompare(projectName(b[0])))
})
const shown = (slug: string, ts: Task[]) => (ui.query || expanded.value.has(slug) ? ts : ts.slice(0, LIMIT))
</script>

<template>
  <RowGroup v-for="[slug, ts] in groups" :key="slug" :title="projectName(slug)" :note="plural(ts.length, 'task')">
    <TaskRow v-for="t in shown(slug, ts)" :key="t.id" :task="t" />
    <template v-if="ts.length > shown(slug, ts).length" #after>
      <Button variant="ghost" size="sm" class="mt-1" @click="expanded = new Set([...expanded, slug])">
        Show {{ ts.length - shown(slug, ts).length }} more
      </Button>
    </template>
  </RowGroup>
  <EmptyState v-if="!groups.length" what="tasks" :title="`No ${label.toLowerCase()}`" />
</template>
