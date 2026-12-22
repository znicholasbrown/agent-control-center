<script setup lang="ts">
import { computed } from "vue"
import ListRow from "./ListRow.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import WorkTrack from "./WorkTrack.vue"
import AppLink from "./AppLink.vue"
import ExtLink from "./ExtLink.vue"
import RefBadge from "./RefBadge.vue"
import ProjectLink from "./ProjectLink.vue"
import { ago, lastEvent, localOnly, plural } from "@/lib/format"
import { repoOf, harnessSessions, goalById } from "@/lib/store"
import { ACTION_ICON } from "@/lib/icons"
import { itemTo, open, openProject, releaseTo, ui } from "@/lib/ui"
import { branchUrl, repoUrl, worktreeRepo } from "@/lib/links"
import { copy, removeWorktrees } from "@/lib/actions"
import type { Worktree } from "@/lib/types"

// showRepo: name the repo (and the project, outside a project page) on a list not grouped by repo.
const props = defineProps<{ worktree: Worktree; showRepo?: boolean }>()
const w = computed(() => props.worktree)
const goal = computed(() => (w.value.goal_id ? goalById.value.get(w.value.goal_id) : undefined))
const repo = computed(() => worktreeRepo(w.value))
const menu = computed<MenuItem[]>(() => [
  { label: "Open details", icon: ACTION_ICON.details, run: () => open("worktree", w.value.id) },
  ...(goal.value ? [{ label: "Open goal", icon: ACTION_ICON.goal, run: () => open("goal", goal.value!.id) }] : []),
  { label: "Open project", icon: ACTION_ICON.project, run: () => openProject(w.value.project) },
  { label: "Copy cd command", icon: ACTION_ICON.copy, run: () => copy(`cd ${w.value.path}`) },
  ...(w.value.cleanup?.safe || w.value.cleanup?.suggested ? [{ label: "Remove worktree", icon: ACTION_ICON.remove, run: () => removeWorktrees([w.value]), danger: true }] : []),
])
// One time per row: the most recent event, named in its tooltip.
const last = computed(() => lastEvent({ last_activity: w.value.last_activity }, [w.value], harnessSessions.value.filter((s) => s.worktree_id === w.value.id).map((s) => s.last_activity), repoOf))
</script>

<template>
  <ListRow :title="w.name" kind="worktree" :id="w.id">
    <template #meta>
      <template v-if="showRepo">
        <ProjectLink v-if="!ui.project && w.project !== w.repo" :slug="w.project" />
        <RefBadge :to="repo?.release.tag ? releaseTo(repo.key) : undefined" :href="repo?.release.tag ? undefined : repoUrl(repo)">{{ w.repo }}</RefBadge>
      </template>
      <AppLink v-if="goal" :to="itemTo('goal', goal.id)">{{ goal.goal === w.name ? "Goal" : `Goal ${goal.goal}` }}</AppLink>
      <RefBadge v-if="w.branch && w.branch !== w.name" :href="branchUrl(repo, w.branch)">{{ w.branch }}</RefBadge>
      <span v-if="!w.branch">Detached</span>
      <span v-if="!goal && !w.is_main">No goal</span>
      <span v-if="w.dirty" class="text-foreground/80">{{ plural(w.dirty, "changed file") }}</span>
      <span v-if="w.untracked" class="text-foreground/80">{{ plural(w.untracked, "untracked file") }}</span>
      <span v-if="localOnly(w)" class="text-foreground/80">{{ plural(localOnly(w), "unpushed commit") }}</span>
      <ExtLink v-if="w.pr_note" :href="w.pr?.url">{{ w.pr_note }}</ExtLink>
    </template>
    <template #side>
      <div class="shrink-0 @3xl:w-[6.5rem]"><WorkTrack :worktree="w" /></div>
      <span class="shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground tabular @3xl:w-24"
        :title="last ? `${last.what} ${ago(last.at)}` : undefined">{{ last ? ago(last.at) : "unknown" }}</span>
    </template>
    <template #menu>
      <RowMenu :items="menu" :label="`More actions for ${w.name}`" />
    </template>
  </ListRow>
</template>
