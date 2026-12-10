<script setup lang="ts">
// Releases per repo, led by the question that matters: which of my merged
// work is not released yet. Each repo expands to its unreleased commits.
import RefBadge from "@/components/app/RefBadge.vue"
import ProjectLink from "@/components/app/ProjectLink.vue"
import { CircleQuestionMark, GitCommitHorizontal, Tag } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "@/components/app/IconTip.vue"
import { computed, nextTick, onMounted } from "vue"
import { ChevronRight } from "@lucide/vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Badge } from "@/components/ui/badge"
import RowGroup from "@/components/app/RowGroup.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import AppLink from "@/components/app/AppLink.vue"
import ExtLink from "@/components/app/ExtLink.vue"
import { ago, plural } from "@/lib/format"
import { projectName, repos, worktrees } from "@/lib/store"
import { itemTo, queryParam } from "@/lib/ui"
import { keepRepo } from "@/lib/filters"
import { commitUrl, compareUrl, repoUrl } from "@/lib/links"
import type { Repo } from "@/lib/types"

// The words behind the commit icon: the count first, then where it comes from.
const unreleasedNote = (r: Repo) =>
  `${plural(r.release.unreleased_count ?? 0, "unreleased commit")} on ${r.default_branch} since ${r.release.tag}${r.slug ? ". Opens the comparison on GitHub." : ""}`

const visible = computed(() => repos.value.filter(keepRepo))
const mine = (r: Repo) => worktrees.value.filter((w) => !w.is_main && w.released?.state === "unreleased" && r.projects.includes(w.project) && w.repo === r.name)
const active = (r: Repo) => worktrees.value.filter((w) => !w.is_main && r.projects.includes(w.project) && w.repo === r.name
  && ["open", "pushed", "local", "merged"].includes(w.merge?.state ?? "")).length
const withRelease = computed(() => visible.value.filter((r) => r.release.tag)
  .sort((a, b) => mine(b).length - mine(a).length || active(b) - active(a) || (b.release.unreleased_count ?? 0) - (a.release.unreleased_count ?? 0)))
const without = computed(() => visible.value.filter((r) => !r.release.tag))
// ?repo=<key> opens one repo, so a link can point at it.
const expanded = queryParam("repo")
onMounted(() => { if (expanded.value) void nextTick(() => document.getElementById(`repo-${expanded.value}`)?.scrollIntoView({ block: "center" })) })
// Up to two project names, each a link; more than two collapse into a count.
const usedBy = (r: Repo) => (r.projects.length > 2 ? null : r.projects)

// "Fix the thing (#7616)": the PR number gets its own column.
const PR_SUFFIX = /\s*\(#(\d+)\)\s*$/
const prNumber = (subject: string) => subject.match(PR_SUFFIX)?.[1]
const subject = (s: string) => s.replace(PR_SUFFIX, "")

/** Your worktree whose PR merged as this commit. */
function mineFor(r: Repo, sha: string, subject: string) {
  return mine(r).find((w) => w.pr?.mergeCommit === sha || (w.pr && subject.includes(`(#${w.pr.number})`)))
}
</script>

<template>
  <RowGroup v-if="withRelease.length" title="Repos with releases">
    <Collapsible v-for="r in withRelease" :id="`repo-${r.key}`" :key="r.key" v-slot="{ open }" class="scroll-mt-28 border-t first:border-t-0"
      :open="expanded === r.key" @update:open="(o: boolean) => (expanded = o ? r.key : null)">
      <!-- The repo name is the toggle; its ::after covers the row. The tag link sits above it. -->
      <div class="relative grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-4 px-4 py-3.5 hover:bg-muted/50 @3xl:grid-cols-[1rem_minmax(10rem,1fr)_minmax(0,1.6fr)_14rem]">
        <ChevronRight class="size-4 text-muted-foreground transition-transform" :class="open && 'rotate-90'" aria-hidden="true" />
        <span class="min-w-0">
          <CollapsibleTrigger class="block max-w-full truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            {{ r.name }}
          </CollapsibleTrigger>
          <span class="flex min-w-0 items-center gap-x-3 overflow-hidden text-xs whitespace-nowrap text-muted-foreground" :title="r.projects.map(projectName).join(', ')">
            <template v-if="usedBy(r)"><ProjectLink v-for="p in usedBy(r)" :key="p" :slug="p" /></template>
            <template v-else>{{ r.projects.length }} projects</template>
          </span>
        </span>
        <span class="col-start-2 min-w-0 text-xs @3xl:col-start-auto">
          <span v-if="mine(r).length" class="block font-medium text-track-merged-foreground">
            {{ mine(r).length }} of your changes not released
          </span>
          <span class="inline-flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
            <Tag class="size-3.5" aria-hidden="true" />
            <RefBadge :href="r.release.url" :title="r.release.name ?? r.release.tag ?? ''">{{ r.release.tag }}</RefBadge>
            released {{ ago(r.release.date) }}
          </span>
        </span>
        <span class="col-start-2 text-xs text-muted-foreground @3xl:col-start-auto @3xl:text-right">
          <!-- The count of commits on the default branch since the tag, as a
               commit icon and a number. It opens GitHub's comparison of the
               tag with the branch; the words are in the tooltip. -->
          <Tooltip v-if="r.release.unreleased_count != null">
            <TooltipTrigger as-child>
              <a :href="compareUrl(r, r.release.tag!, r.default_branch)" target="_blank" rel="noopener" :aria-label="unreleasedNote(r)"
                class="relative z-10 inline-flex items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                :class="r.release.unreleased_count ? 'text-foreground' : 'text-muted-foreground'">
                <GitCommitHorizontal class="size-4 text-muted-foreground" aria-hidden="true" />
                <span class="text-sm font-semibold tabular">{{ r.release.unreleased_count }}</span>
              </a>
            </TooltipTrigger>
            <TooltipContent>{{ unreleasedNote(r) }}</TooltipContent>
          </Tooltip>
          <IconTip v-else :icon="CircleQuestionMark" label="Unreleased commits unknown" />
        </span>
      </div>
      <CollapsibleContent>
        <div class="mx-4 mt-1.5 mb-4 overflow-hidden rounded-lg border bg-muted/30 @3xl:ml-12">
          <ul v-if="r.release.unreleased?.length" class="divide-y text-sm">
            <li v-for="c in r.release.unreleased" :key="c.sha"
              class="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2.5 @3xl:grid-cols-[4.5rem_minmax(0,1fr)_4.5rem_5.5rem]">
              <span><RefBadge size="sm" :href="commitUrl(r, c.sha)">{{ c.sha.slice(0, 7) }}</RefBadge></span>
              <span class="flex min-w-0 items-center gap-2">
                <AppLink v-if="mineFor(r, c.sha, c.subject)" :to="itemTo('worktree', mineFor(r, c.sha, c.subject)!.id)" class="shrink-0" :title="`Open worktree ${mineFor(r, c.sha, c.subject)!.name}`">
                  <Badge variant="secondary">Yours</Badge>
                </AppLink>
                <span class="truncate" :class="mineFor(r, c.sha, c.subject) ? 'font-medium' : 'text-foreground/85'" :title="c.subject">{{ subject(c.subject) }}</span>
              </span>
              <span class="hidden text-right text-xs tabular @3xl:block">
                <a v-if="prNumber(c.subject) && r.slug" :href="`https://github.com/${r.slug}/pull/${prNumber(c.subject)}`" target="_blank" rel="noopener"
                  class="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">#{{ prNumber(c.subject) }}</a>
              </span>
              <span class="text-right text-xs text-muted-foreground tabular">{{ ago(c.date) }}</span>
            </li>
          </ul>
          <p v-if="(r.release.unreleased_count ?? 0) > (r.release.unreleased?.length ?? 0)" class="border-t px-4 py-2.5 text-xs text-muted-foreground">
            {{ plural((r.release.unreleased_count ?? 0) - (r.release.unreleased?.length ?? 0), "more commit") }}
          </p>
          <p v-if="!r.release.unreleased?.length" class="px-4 py-3 text-sm text-muted-foreground">Everything on {{ r.default_branch }} is released.</p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  </RowGroup>

  <RowGroup v-if="without.length" title="Repos without releases">
    <div v-for="r in without" :key="r.key" class="flex items-center gap-3 border-t px-4 py-3.5 first:border-t-0">
      <span class="min-w-0 flex-1">
        <ExtLink :href="repoUrl(r)" class="block w-fit truncate text-sm font-medium">{{ r.name }}</ExtLink>
        <span class="flex min-w-0 items-center gap-x-3 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
          <template v-if="usedBy(r)"><ProjectLink v-for="p in usedBy(r)" :key="p" :slug="p" /></template>
          <template v-else>{{ r.projects.length }} projects</template>
        </span>
      </span>
      <ExtLink v-if="r.trunk_head" :href="commitUrl(r, r.trunk_head.sha)" class="text-xs text-muted-foreground">Last commit {{ ago(r.trunk_head.date) }}</ExtLink>
    </div>
  </RowGroup>

  <EmptyState v-if="!visible.length" what="repos" title="No repos" />
</template>
