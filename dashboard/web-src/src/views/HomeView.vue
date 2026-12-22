<script setup lang="ts">
// Home: one desk per project (ProjectDesk), with what waits on you, what is
// working, and the active goals of that project together. Desks with asks come
// first, then desks with working sessions, then the most recently active.
// Each desk folds, and the choice is kept in this browser. Below, short
// summaries of worktrees and releases; their pages are where the actions are.
// Cleanup is on the Goals page's Needs cleanup tab: it is housekeeping.
import { computed, ref, watch } from "vue"
import { GitCommitHorizontal } from "@lucide/vue"
import ProjectDesk from "@/components/app/ProjectDesk.vue"
import GlanceCard from "@/components/app/GlanceCard.vue"
import GlanceItem from "@/components/app/GlanceItem.vue"
import IconTip from "@/components/app/IconTip.vue"
import RefBadge from "@/components/app/RefBadge.vue"
import { plural, worktreeKind } from "@/lib/format"
import { repos, sessions, goals, worktrees } from "@/lib/store"
import { allSessionsByGoal } from "@/lib/goal-state"
import { keepRepo, keepSession, keepGoal, keepWorktree } from "@/lib/filters"
import { isWaiting } from "@/lib/sessions"
import { VIEW_ICON, WORKTREE_ICON } from "@/lib/icons"
import { releaseTo, viewTo } from "@/lib/ui"
import type { Repo, Session, Goal } from "@/lib/types"

const SHOWN = 5
const recent = <T extends { last_activity: string | null }>(a: T, b: T) => (b.last_activity ?? "").localeCompare(a.last_activity ?? "")

interface Desk { slug: string | null; asks: Session[]; working: Session[]; goals: Goal[]; last: string }
const desks = computed<Desk[]>(() => {
  // newest first, as in the snapshot
  const live = sessions.value.filter((s) => !s.archived && (isWaiting(s) || s.state === "working") && keepSession(s))
  const liveIds = new Set(live.map((s) => s.id))
  const by = new Map<string, Desk>()
  const desk = (slug: string | null) => {
    const k = slug ?? ""
    if (!by.has(k)) by.set(k, { slug, asks: [], working: [], goals: [], last: "" })
    return by.get(k)!
  }
  for (const s of live) (isWaiting(s) ? desk(s.project).asks : desk(s.project).working).push(s)
  // A goal whose session is live shows as that session's entry, not again as a row.
  for (const t of goals.value.filter((t) => t.bucket === "inflight" && keepGoal(t)).sort(recent)) {
    if (!allSessionsByGoal.value.get(t.id)?.some((s) => liveIds.has(s.id))) desk(t.project).goals.push(t)
  }
  for (const d of by.values()) d.last = [...[...d.asks, ...d.working].map((s) => s.last_at), ...d.goals.map((t) => t.last_activity ?? "")].sort().pop() ?? ""
  return [...by.values()].sort((a, b) => Number(!!b.asks.length) - Number(!!a.asks.length)
    || Number(!!b.working.length) - Number(!!a.working.length) || b.last.localeCompare(a.last))
})

// Folded desks, by project, kept in this browser.
const KEY = "acc.homeDesks"
const folded = ref<Record<string, boolean>>(JSON.parse(localStorage.getItem(KEY) ?? "{}"))
watch(folded, (v) => localStorage.setItem(KEY, JSON.stringify(v)), { deep: true })

const wt = computed(() => worktrees.value.filter((w) => !w.is_main && keepWorktree(w)))
const wtGroups = computed(() => [
  { key: "unsaved", title: "Unsaved work", icon: WORKTREE_ICON.unsaved, n: wt.value.filter((w) => worktreeKind(w) === "unsaved").length },
  { key: "progress", title: "In progress", icon: WORKTREE_ICON.progress, n: wt.value.filter((w) => worktreeKind(w) === "progress").length },
  { key: "ready", title: "Ready to remove", icon: WORKTREE_ICON.ready, n: wt.value.filter((w) => worktreeKind(w) === "ready").length },
])

// Repos with your unreleased changes first, then the most commits waiting for a release.
const mine = (r: Repo) => worktrees.value.filter((w) => !w.is_main && w.released?.state === "unreleased" && r.projects.includes(w.project) && w.repo === r.name).length
const released = computed(() => repos.value.filter((r) => r.release.tag && keepRepo(r))
  .sort((a, b) => mine(b) - mine(a) || (b.release.unreleased_count ?? 0) - (a.release.unreleased_count ?? 0)))
</script>

<template>
  <div v-if="desks.length" class="mt-6 columns-1 gap-5 @4xl:columns-2">
    <ProjectDesk v-for="d in desks" :key="d.slug ?? ''" :slug="d.slug" :asks="d.asks" :working="d.working" :goals="d.goals"
      :folded="!!folded[d.slug ?? '']" @fold="(f) => (folded[d.slug ?? ''] = f)" />
  </div>

  <div class="grid gap-6 @3xl:grid-cols-2" :class="desks.length ? 'mt-5' : 'mt-6'">
    <GlanceCard title="Worktrees" :icon="VIEW_ICON.worktrees" :to="viewTo('worktrees')" link-label="All worktrees"
      empty="No worktrees." :is-empty="!wt.length">
      <GlanceItem v-for="g in wtGroups" :key="g.key" :to="viewTo('worktrees')">
        <span class="inline-flex items-center gap-2"><component :is="g.icon" class="size-4 text-muted-foreground" aria-hidden="true" />{{ g.title }}</span>
        <template #side><span class="text-sm font-semibold text-foreground">{{ g.n }}</span></template>
      </GlanceItem>
    </GlanceCard>

    <GlanceCard title="Releases" :icon="VIEW_ICON.releases" :to="viewTo('releases')" link-label="All releases"
      empty="No repos with releases." :is-empty="!released.length">
      <GlanceItem v-for="r in released.slice(0, SHOWN)" :key="r.key" :to="releaseTo(r.key)">
        {{ r.name }}
        <template #context><RefBadge size="sm">{{ r.release.tag }}</RefBadge></template>
        <template #side>
          <IconTip v-if="r.release.unreleased_count != null" :icon="GitCommitHorizontal" icon-class="size-4"
            :label="plural(r.release.unreleased_count, 'unreleased commit')"
            :class="r.release.unreleased_count ? 'text-sm font-semibold text-foreground' : ''">{{ r.release.unreleased_count }}</IconTip>
        </template>
      </GlanceItem>
    </GlanceCard>
  </div>
</template>
