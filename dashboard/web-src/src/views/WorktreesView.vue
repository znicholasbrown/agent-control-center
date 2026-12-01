<script setup lang="ts">
// Worktrees grouped by repo, sorted by the decision each needs: local work
// first, then safe to remove, then work in progress.
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import RowGroup from "@/components/app/RowGroup.vue"
import WorktreeRow from "@/components/app/WorktreeRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { hasLocalWork, plural } from "@/lib/format"
import { projectName, repos, worktrees } from "@/lib/store"
import { inProject, matches, ui } from "@/lib/ui"
import { removeWorktrees } from "@/lib/actions"
import type { Worktree } from "@/lib/types"

const list = computed(() => worktrees.value.filter((w) => !w.is_main && inProject(w.project)
  && matches(w.id, w.branch, w.task_id, w.merge?.label)))
const finished = computed(() => list.value.filter((w) => w.cleanup?.suggested))
const rank = (w: Worktree) => (hasLocalWork(w) ? 0 : w.cleanup?.suggested ? 1 : 2)
const groups = computed(() => {
  const by = new Map<string, Worktree[]>()
  for (const w of list.value) by.set(`${w.project}/${w.repo}`, [...(by.get(`${w.project}/${w.repo}`) ?? []), w])
  return [...by.entries()].sort().map(([k, ws]) => {
    const [project, repo] = k.split("/")
    const r = repos.value.find((x) => x.projects.includes(project) && x.name === repo)
    const safe = ws.filter((w) => w.cleanup?.suggested).length
    const notes = [`default branch ${r?.default_branch ?? "main"}`]
    if (safe) notes.push(`${safe} safe to remove`)
    if (r?.main_behind) notes.push(`the main checkout is ${r.main_behind} commits behind origin`)
    return {
      key: k,
      title: !ui.project && project !== repo ? `${repo} in ${projectName(project)}` : repo,
      note: notes.join("; "),
      rows: [...ws].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
    }
  })
})
</script>

<template>
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <p class="text-sm">
      {{ plural(list.length, "worktree") }}.
      {{ finished.length ? `${finished.length} hold finished work and lose nothing if removed.` : "None is ready to remove." }}
    </p>
    <Button v-if="finished.length" variant="outline" class="ml-auto" @click="removeWorktrees(finished)">
      Remove {{ plural(finished.length, "finished worktree") }}…
    </Button>
  </div>
  <RowGroup v-for="g in groups" :key="g.key" :title="g.title" :note="g.note">
    <WorktreeRow v-for="w in g.rows" :key="w.id" :worktree="w" />
  </RowGroup>
  <EmptyState v-if="!groups.length" what="worktrees" title="No task worktrees"
    description="Create one with bin/wt-new <repo> <task>." />
</template>
