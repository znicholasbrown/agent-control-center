<script setup lang="ts">
// Releases per repo, led by the question that matters: which of my merged
// work is not released yet. Each repo expands to its unreleased commits.
import { computed } from "vue"
import { ChevronRight } from "@lucide/vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import RowGroup from "@/components/app/RowGroup.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { ago, plural, safeUrl } from "@/lib/format"
import { projectName, repos, worktrees } from "@/lib/store"
import { matches, ui } from "@/lib/ui"
import type { Repo } from "@/lib/types"

const visible = computed(() => repos.value.filter((r) => (!ui.project || r.projects.includes(ui.project)) && matches(r.name, r.slug, r.projects.join(" "))))
const mine = (r: Repo) => worktrees.value.filter((w) => !w.is_main && w.released?.state === "unreleased" && r.projects.includes(w.project) && w.repo === r.name)
const active = (r: Repo) => worktrees.value.filter((w) => !w.is_main && r.projects.includes(w.project) && w.repo === r.name
  && ["open", "pushed", "local", "merged"].includes(w.merge?.state ?? "")).length
const withRelease = computed(() => visible.value.filter((r) => r.release.tag)
  .sort((a, b) => mine(b).length - mine(a).length || active(b) - active(a) || (b.release.unreleased_count ?? 0) - (a.release.unreleased_count ?? 0)))
const without = computed(() => visible.value.filter((r) => !r.release.tag))
const waiting = computed(() => visible.value.flatMap(mine))
const usedBy = (r: Repo) => (r.projects.length > 2 ? `Used by ${r.projects.length} projects` : r.projects.map(projectName).join(", "))

function isMine(r: Repo, sha: string, subject: string) {
  return mine(r).some((w) => w.pr?.mergeCommit === sha || (w.pr && subject.includes(`(#${w.pr.number})`)))
}
</script>

<template>
  <p class="mt-2 max-w-prose text-sm">
    {{ waiting.length
      ? `${plural(waiting.length, "merged change")} from your worktrees ${waiting.length === 1 ? "is" : "are"} not released yet, in ${plural(new Set(waiting.map((w) => w.repo)).size, "repo")}.`
      : "Every merged change from your worktrees is released." }}
    <span class="text-muted-foreground">A repo's latest release is its newest GitHub release, or its newest version tag.</span>
  </p>

  <RowGroup v-if="withRelease.length" title="Repos with releases">
    <Collapsible v-for="r in withRelease" :key="r.key" v-slot="{ open }" class="border-t first:border-t-0">
      <!-- The repo name is the toggle; its ::after covers the row. The tag link sits above it. -->
      <div class="relative grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-3 px-3 py-2.5 hover:bg-muted/50 @3xl:grid-cols-[1rem_minmax(10rem,1fr)_minmax(0,1.6fr)_14rem]">
        <ChevronRight class="size-4 text-muted-foreground transition-transform" :class="open && 'rotate-90'" aria-hidden="true" />
        <span class="min-w-0">
          <CollapsibleTrigger class="block max-w-full truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            {{ r.name }}
          </CollapsibleTrigger>
          <span class="block truncate text-xs text-muted-foreground" :title="r.projects.map(projectName).join(', ')">{{ usedBy(r) }}</span>
        </span>
        <span class="col-start-2 min-w-0 text-xs @3xl:col-start-auto">
          <span v-if="mine(r).length" class="block font-medium text-track-merged-foreground">
            {{ plural(mine(r).length, "of your changes", "of your changes") }} not released yet
          </span>
          <span class="text-muted-foreground">
            <a v-if="safeUrl(r.release.url)" :href="safeUrl(r.release.url)" target="_blank" rel="noopener"
              class="relative z-10 font-mono text-foreground underline-offset-4 hover:underline"
              :title="r.release.name ?? r.release.tag ?? ''">{{ r.release.tag }}</a>
            <span v-else class="font-mono text-foreground">{{ r.release.tag }}</span>
            released {{ ago(r.release.date) }}
          </span>
        </span>
        <span class="col-start-2 text-xs text-muted-foreground @3xl:col-start-auto @3xl:text-right">
          <span class="text-sm font-semibold text-foreground tabular">{{ r.release.unreleased_count ?? "?" }}</span>
          {{ r.release.unreleased_count === 1 ? "commit" : "commits" }} since this release
        </span>
      </div>
      <CollapsibleContent>
        <ul v-if="r.release.unreleased?.length" class="flex flex-col gap-1 px-3 pb-3 pl-10 text-xs">
          <li v-for="c in r.release.unreleased" :key="c.sha" class="grid grid-cols-[0.5rem_4.5rem_minmax(0,1fr)_auto] items-center gap-3"
            :class="isMine(r, c.sha, c.subject) ? 'font-medium text-foreground' : 'text-muted-foreground'">
            <span class="size-1.5 rounded-full" :class="isMine(r, c.sha, c.subject) && 'bg-track-merged'" aria-hidden="true" />
            <span class="font-mono">{{ c.sha.slice(0, 8) }}</span>
            <span class="truncate"><span v-if="isMine(r, c.sha, c.subject)" class="sr-only">Your change: </span>{{ c.subject }}</span>
            <span class="tabular">{{ ago(c.date) }}</span>
          </li>
          <li v-if="(r.release.unreleased_count ?? 0) > r.release.unreleased.length" class="text-muted-foreground">
            {{ (r.release.unreleased_count ?? 0) - r.release.unreleased.length }} more are not shown.
          </li>
        </ul>
        <p v-else class="px-3 pb-3 pl-10 text-xs text-muted-foreground">Everything on {{ r.default_branch }} is released.</p>
      </CollapsibleContent>
    </Collapsible>
  </RowGroup>

  <RowGroup v-if="without.length" title="Repos without releases"
    note="For these repos, merged into the default branch is the last step. If a repo uses other tag names, set release_tag_match in PROJECT.md.">
    <div v-for="r in without" :key="r.key" class="flex items-center gap-3 border-t px-3 py-2.5 first:border-t-0">
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium">{{ r.name }}</span>
        <span class="block truncate text-xs text-muted-foreground">{{ usedBy(r) }}</span>
      </span>
      <span v-if="r.trunk_head" class="text-xs text-muted-foreground">Last commit {{ ago(r.trunk_head.date) }}</span>
    </div>
  </RowGroup>

  <EmptyState v-if="!visible.length" what="repos" title="No repos" />
</template>
