<script setup lang="ts">
// The goal list in the sidebar (boards S4 and T6). By default it lists the
// active goals of every project, newest activity first; its own filter field
// narrows it (project:) or asks for other goals (is:paused, is:finished).
// A row: the goal's state glyph (the most urgent of its sessions and
// sessions), its title, what it asks of you or its next step or its project,
// its open session count, and its time; the project color is the left edge.
// Clicking a row opens the goal's details: on a session page, the session panel's
// Goal tab (?goal=); elsewhere, the details panel. On hover, New session starts a
// session for it. Sessions with no goal follow in their own group. Archived sessions
// have no row and do not count.
import { computed, nextTick, ref } from "vue"
import { RouterLink } from "vue-router"
import { ListFilter, MessageSquare, Plus, Search } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarHeader } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import QueryInput from "./QueryInput.vue"
import StateGlyph from "./StateGlyph.vue"
import { ago, plain, plural } from "@/lib/format"
import { goalListFilter, keepListSession, keepListGoal, looseSessions } from "@/lib/filters"
import { openSessionSearch } from "@/lib/session-find"
import { goalState, goalsOf } from "@/lib/goal-state"
import { isOpen } from "@/lib/sessions"
import { glyphOf } from "@/lib/last-seen"
import { colorVar, projectColor } from "@/lib/projectLook"
import { sessions, projectName, projects, goals, snapshot } from "@/lib/store"
import { sessionTo, itemTo, newSessionTo, openNewGoal, pageSessionId, panelGoalId, router, ui, withQuery } from "@/lib/ui"
import type { Glyph } from "@/lib/session-state"
import type { Goal } from "@/lib/types"

const time = (at: string | null) => Date.parse(at ?? "") || 0

interface Row { goal: Goal; glyph: Glyph; ask: string | null; sessions: number; at: string | null }
const rows = computed<Row[]>(() =>
  goals.value.filter(keepListGoal).map((t) => {
    const st = goalState(t)
    return { goal: t, glyph: st.glyph, ask: st.ask, sessions: st.sessions.filter(isOpen).length, at: st.at }
  }).sort((a, b) => time(b.at) - time(a.at)),
)
const loose = computed(() => looseSessions.value.filter(keepListSession))
const looseGlyph = (c: (typeof sessions.value)[number]): Glyph => (c.archived ? "archived" : glyphOf(c))

const colorOf = (slug: string) => colorVar(projectColor(projects.value.find((p) => p.slug === slug) ?? { slug, color: null }))
const orphan = (t: Goal) => t.kind === "orphan-worktree"
// On the New session screen ?goal= attaches a goal, so a row there opens its
// panel on the Goals page.
function rowTo(t: Goal) {
  const [kind, id] = orphan(t) ? (["worktree", t.worktree_ids[0]] as const) : (["goal", t.id] as const)
  return ui.view === "session-new" ? withQuery({ goal: null, worktree: null, [kind]: id }, "/goals") : itemTo(kind, id)
}
const pageSession = computed(() => sessions.value.find((c) => c.id === pageSessionId.value))
// The goal on the session panel's Goal tab, else the row of the open details
// panel, else the goal of the open session.
function isCurrent(t: Goal) {
  if (panelGoalId.value) return panelGoalId.value === t.id
  const sel = ui.selected
  if (sel) return sel.kind === "goal" ? sel.id === t.id : sel.kind === "worktree" && orphan(t) && t.worktree_ids[0] === sel.id
  return !!pageSession.value && goalsOf(pageSession.value).includes(t.id)
}
function second(r: Row) {
  return r.ask ?? (plain(r.goal.next_step) || projectName(r.goal.project))
}

// The filter field shows on Filter goals, and stays while it holds a filter.
// Search opens session search (components/app/SessionSearch.vue).
const searching = ref(false)
const showFilter = computed(() => searching.value || !!goalListFilter.query)
async function openSearch() {
  searching.value = true
  await nextTick()
  document.getElementById("goal-filter")?.focus()
}
function onFilterLeave(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) searching.value = false
}
// New goal starts in the project the filter names, when it names one.
function newGoal() {
  const ps = goalListFilter.tokens.filter((t) => t.key === "project" && !t.neg)
  openNewGoal({ project: ps.length === 1 ? ps[0].value : null })
}
const loading = computed(() => !snapshot.value || !!snapshot.value.loading)
const filtered = computed(() => !!goalListFilter.query.trim())
</script>

<template>
  <SidebarHeader class="gap-2 border-b px-3 py-3">
    <div class="flex items-center gap-1">
      <h2 class="pl-1 text-base font-semibold tracking-tight">Goals</h2>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="ml-auto" aria-label="Filter goals" :aria-expanded="showFilter" aria-controls="goal-filter" @click="openSearch"><ListFilter /></Button>
        </TooltipTrigger>
        <TooltipContent>Filter goals</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button variant="ghost" size="icon-sm" aria-label="Search sessions" aria-haspopup="dialog" @click="openSessionSearch()"><Search /></Button>
        </TooltipTrigger>
        <TooltipContent>Search sessions</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button size="icon-sm" aria-label="New goal" @click="newGoal"><Plus /></Button>
        </TooltipTrigger>
        <TooltipContent>New goal</TooltipContent>
      </Tooltip>
    </div>
    <div v-if="showFilter" @focusout="onFilterLeave">
      <QueryInput id="goal-filter" :filter="goalListFilter" fill placeholder="Filter, or type project: or is:" />
    </div>
  </SidebarHeader>
  <SidebarContent class="gap-0">
    <p v-if="loading" class="px-4 py-3 text-xs text-muted-foreground">Reading projects…</p>
    <template v-else>
      <ul aria-label="Goals">
        <li v-for="r in rows" :key="r.goal.id" class="group/goal relative border-b">
          <RouterLink :to="rowTo(r.goal)" :aria-current="isCurrent(r.goal) ? 'true' : undefined"
            class="relative flex min-w-0 items-start gap-2.5 py-2.5 pr-3 pl-4 outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
            :class="isCurrent(r.goal) && 'bg-sidebar-accent'">
            <span class="absolute inset-y-0 left-0 w-[3px]" :style="{ backgroundColor: colorOf(r.goal.project) }" aria-hidden="true" />
            <span class="mt-[3px] flex"><StateGlyph :glyph="r.glyph" :focusable="false" /></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm" :class="r.glyph === 'unread' ? 'font-semibold' : 'font-medium'">{{ plain(r.goal.title) }}</span>
              <span class="mt-0.5 flex min-w-0 items-center gap-2 text-xs">
                <span class="min-w-0 flex-1 truncate" :class="r.ask ? 'text-state-cleanup-foreground' : 'text-muted-foreground'">{{ second(r) }}</span>
                <IconTip v-if="r.sessions" :icon="MessageSquare" :label="plural(r.sessions, 'session')" :focusable="false" icon-class="size-3" class="shrink-0 text-muted-foreground tabular">{{ r.sessions }}</IconTip>
                <span v-if="r.at" class="shrink-0 whitespace-nowrap text-muted-foreground tabular">{{ ago(r.at) }}</span>
              </span>
            </span>
          </RouterLink>
          <Button v-if="r.goal.goal" variant="outline" size="xs"
            class="absolute top-2 right-2 opacity-0 group-hover/goal:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden"
            :aria-label="`New session for ${plain(r.goal.title)}`" @click="router.push(newSessionTo(r.goal.id))">
            <Plus />New session
          </Button>
        </li>
      </ul>
      <p v-if="!rows.length" class="px-4 py-3 text-xs text-muted-foreground">{{ filtered ? "No matching goals" : "No active goals" }}</p>
      <SidebarGroup v-if="loose.length" class="p-0 pt-3">
        <SidebarGroupLabel class="px-4">Sessions with no goal</SidebarGroupLabel>
        <ul aria-label="Sessions with no goal" class="border-t">
          <li v-for="c in loose" :key="c.id" class="border-b">
            <RouterLink :to="sessionTo(c.id)" :aria-current="pageSessionId === c.id ? 'page' : undefined"
              class="relative flex min-w-0 items-start gap-2.5 py-2.5 pr-3 pl-4 outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
              :class="pageSessionId === c.id && 'bg-sidebar-accent'">
              <span class="absolute inset-y-0 left-0 w-[3px]" :style="{ backgroundColor: c.project ? colorOf(c.project) : 'transparent' }" aria-hidden="true" />
              <span class="mt-[3px] flex"><StateGlyph :glyph="looseGlyph(c)" :focusable="false" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm" :class="looseGlyph(c) === 'unread' ? 'font-semibold' : 'font-medium'">{{ c.title }}</span>
                <span class="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <span class="min-w-0 flex-1 truncate">{{ c.project ? projectName(c.project) : "Outside projects" }}</span>
                  <span class="shrink-0 whitespace-nowrap tabular">{{ ago(c.last_at) }}</span>
                </span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </SidebarGroup>
    </template>
  </SidebarContent>
</template>
