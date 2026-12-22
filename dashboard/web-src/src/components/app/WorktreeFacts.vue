<script setup lang="ts">
// Everything about one worktree, in one place: its progress, its facts, why
// it cannot be removed (if so), and its actions. The goal panel's facts
// column and the worktree panel both use this, so the two cannot drift apart.
// Slots: #facts adds <dt>/<dd> pairs to the list; #actions adds buttons.
import RefBadge from "@/components/app/RefBadge.vue"
import { computed } from "vue"
import { Copy, ExternalLink } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import BusyButton from "./BusyButton.vue"
import AppLink from "./AppLink.vue"
import ExtLink from "./ExtLink.vue"
import PrState from "./PrState.vue"
import StateGlyph from "./StateGlyph.vue"
import WorkTrack from "./WorkTrack.vue"
import { glyphOf } from "@/lib/last-seen"
import { ago, localState, lowerFirst, plural, safeUrl } from "@/lib/format"
import { isPending } from "@/lib/feedback"
import { harnessSessions, sessions } from "@/lib/store"
import { itemTo, sessionTo } from "@/lib/ui"
import { branchUrl, commitUrl, compareUrl, worktreeRepo } from "@/lib/links"
import { copy, removeWorktrees } from "@/lib/actions"
import { ACTION_ICON } from "@/lib/icons"
import type { Worktree } from "@/lib/types"

const props = defineProps<{
  worktree: Worktree
  /** List the worktree itself (repo/name, a link to its panel): in the goal panel. */
  showName?: boolean
  /** List the sessions in this worktree: in the worktree panel (the goal panel has its own). */
  showSessions?: boolean
  /** Say why it cannot be removed: always in the worktree panel; for finished goals in the goal panel. */
  showBlocker?: boolean
}>()
const w = computed(() => props.worktree)
const repo = computed(() => worktreeRepo(w.value))
const inWorktree = computed(() => {
  if (!props.showSessions) return []
  const ids = new Set(harnessSessions.value.filter((r) => r.worktree_id === w.value.id).map((r) => r.chat_id))
  return sessions.value.filter((s) => ids.has(s.id) && !s.archived)
})
</script>

<template>
  <div class="flex min-w-0 max-w-3xl flex-col gap-6">
    <section>
      <h3 class="mb-2 text-xs font-medium text-muted-foreground">Progress</h3>
      <WorkTrack :worktree="w" size="steps" />
    </section>

    <dl class="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
      <template v-if="showName">
        <dt>Worktree</dt>
        <dd><RefBadge :to="itemTo('worktree', w.id)" wrap>{{ w.repo }}/<wbr>{{ w.name }}</RefBadge></dd>
      </template>
      <template v-if="!showName || (w.branch && w.branch !== w.name)">
        <dt>Branch</dt>
        <dd><RefBadge v-if="w.branch" :href="branchUrl(repo, w.branch)" wrap>{{ w.branch }}</RefBadge><span v-else>Detached</span></dd>
      </template>
      <template v-if="w.pr">
        <dt>PR</dt>
        <dd class="flex items-start gap-2"><PrState :pr="w.pr" class="mt-0.5" />
          <a :href="safeUrl(w.pr.url)" target="_blank" rel="noopener" class="underline underline-offset-4">#{{ w.pr.number }}<span v-if="!showName" class="ml-1.5">{{ w.pr.title }}</span><ExternalLink class="ml-1 inline size-3.5 align-[-2px]" aria-label="opens GitHub" /></a></dd>
      </template>
      <template v-if="w.pr_note"><dt>Note</dt><dd>{{ w.pr_note }}</dd></template>
      <template v-if="w.trunk">
        <dt>Vs {{ w.trunk.ref }}</dt>
        <dd><ExtLink :href="compareUrl(repo, w.trunk.ref, w.branch)">{{ plural(w.trunk.ahead, "commit") }} ahead, {{ w.trunk.behind }} behind</ExtLink></dd>
      </template>
      <dt>Local</dt><dd>{{ localState(w) }}</dd>
      <template v-if="w.head">
        <dt>Last commit</dt>
        <dd><ExtLink :href="commitUrl(repo, w.head.sha)">{{ w.head.subject }}</ExtLink> <span class="text-muted-foreground">{{ ago(w.head.date) }}</span></dd>
      </template>
      <template v-if="!showName"><dt>Folder</dt><dd><RefBadge wrap>{{ w.rel }}</RefBadge></dd></template>
      <template v-if="inWorktree.length">
        <dt>Sessions</dt>
        <dd class="flex flex-col gap-1">
          <AppLink v-for="s in inWorktree" :key="s.id" :to="sessionTo(s.id)" class="inline-flex w-fit max-w-full items-center gap-2">
            <StateGlyph :glyph="glyphOf(s)" :focusable="false" /><span class="truncate">{{ s.title }}</span><span class="shrink-0 text-xs text-muted-foreground">{{ ago(s.last_at) }}</span>
          </AppLink>
        </dd>
      </template>
      <slot name="facts" />
    </dl>

    <p v-if="showBlocker && !w.is_main && !w.cleanup?.safe" class="rounded-lg border bg-muted/40 p-3 text-xs">
      Cannot remove the worktree: {{ lowerFirst(w.cleanup?.reason) }}.
    </p>

    <div class="flex flex-col items-start gap-2">
      <Button variant="outline" size="sm" class="bg-background" @click="copy(`cd ${w.path}`)"><Copy />Copy cd command</Button>
      <slot name="actions" />
      <BusyButton v-if="w.cleanup?.safe && !w.is_main" variant="outline" size="sm" class="bg-background text-destructive"
        :busy="isPending(`worktree:${w.id}`)" @click="removeWorktrees([w])"><component :is="ACTION_ICON.remove" />Remove worktree</BusyButton>
    </div>
  </div>
</template>
