<script setup lang="ts">
// The goal list in the sidebar (boards S4 and T6). By default it lists the
// active goals of every project, newest activity first; its own filter field
// narrows it (project:) or asks for other goals (is:paused, is:finished).
// A row: the goal's state glyph (the most urgent of its chats and
// sessions), its title, what it asks of you or its next step or its project,
// its chat count, and its time; the project color is the left edge. Clicking
// a row opens the goal's details; on hover, New chat starts a chat for it.
// Chats with no goal follow in their own group, so every chat has a row.
import { computed, nextTick, ref } from "vue"
import { RouterLink } from "vue-router"
import { MessageSquare, Plus, Search } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarHeader } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import QueryInput from "./QueryInput.vue"
import StateGlyph from "./StateGlyph.vue"
import { ago, plain, plural } from "@/lib/format"
import { goalListFilter, keepListChat, keepListGoal } from "@/lib/filters"
import { asksOnRow, chatsByGoal, goalGlyph, newest, sessionGlyph } from "@/lib/goal-list"
import { glyphOf } from "@/lib/last-seen"
import { colorVar, projectColor } from "@/lib/projectLook"
import { sessionNeeds } from "@/lib/sessions"
import { chats, projectName, projects, sessions, goals, snapshot } from "@/lib/store"
import { chatTo, itemTo, newChatTo, openNewGoal, pageChatId, router, ui, withQuery } from "@/lib/ui"
import type { Glyph } from "@/lib/chat-state"
import type { Goal, Session } from "@/lib/types"

const byGoal = computed(() => chatsByGoal(chats.value))
const sessionById = computed(() => new Map(sessions.value.map((s) => [s.id, s])))
const sessionsByChat = computed(() => {
  const m = new Map<string, Session[]>()
  for (const s of sessions.value) {
    const c = s.dispatch?.chat_id
    if (c) m.set(c, [...(m.get(c) ?? []), s])
  }
  return m
})
const time = (at: string | null) => Date.parse(at ?? "") || 0

interface Row { goal: Goal; glyph: Glyph; ask: string | null; chats: number; at: string | null }
const rows = computed<Row[]>(() =>
  goals.value.filter(keepListGoal).map((t) => {
    const cs = byGoal.value.get(t.id) ?? []
    const own = t.sessions.map((id) => sessionById.value.get(id)).filter((s): s is Session => !!s)
    const all = [...new Set([...own, ...cs.flatMap((c) => sessionsByChat.value.get(c.id) ?? [])])]
    return {
      goal: t,
      glyph: goalGlyph([...cs.map(glyphOf), ...own.map(sessionGlyph).filter((g): g is Glyph => !!g)]),
      ask: all.filter(asksOnRow).map(sessionNeeds).find((x) => !!x) ?? null,
      chats: cs.length,
      at: newest([t.last_activity, ...cs.map((c) => c.last_at), ...own.map((s) => s.last_activity)]),
    }
  }).sort((a, b) => time(b.at) - time(a.at)),
)
const loose = computed(() => chats.value.filter((c) => !c.goals.length && keepListChat(c)))

const colorOf = (slug: string) => colorVar(projectColor(projects.value.find((p) => p.slug === slug) ?? { slug, color: null }))
const orphan = (t: Goal) => t.kind === "orphan-worktree"
// On the New chat screen ?goal= attaches a goal, so a row there opens its
// panel on the Goals page.
function rowTo(t: Goal) {
  const [kind, id] = orphan(t) ? (["worktree", t.worktree_ids[0]] as const) : (["goal", t.id] as const)
  return ui.view === "chat-new" ? withQuery({ goal: null, worktree: null, session: null, [kind]: id }, "/goals") : itemTo(kind, id)
}
const pageChat = computed(() => chats.value.find((c) => c.id === pageChatId.value))
// The row of the open details panel, else the goal of the open chat.
function isCurrent(t: Goal) {
  const sel = ui.selected
  if (sel) return sel.kind === "goal" ? sel.id === t.id : sel.kind === "worktree" && orphan(t) && t.worktree_ids[0] === sel.id
  return !!pageChat.value?.goals.includes(t.id)
}
function second(r: Row) {
  return r.ask ?? (plain(r.goal.next_step) || projectName(r.goal.project))
}

// The filter field shows on Search, and stays while it holds a filter.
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
          <Button variant="ghost" size="icon-sm" class="ml-auto" aria-label="Search goals" :aria-expanded="showFilter" aria-controls="goal-filter" @click="openSearch"><Search /></Button>
        </TooltipTrigger>
        <TooltipContent>Search goals</TooltipContent>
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
                <IconTip v-if="r.chats" :icon="MessageSquare" :label="plural(r.chats, 'chat')" :focusable="false" icon-class="size-3" class="shrink-0 text-muted-foreground tabular">{{ r.chats }}</IconTip>
                <span v-if="r.at" class="shrink-0 whitespace-nowrap text-muted-foreground tabular">{{ ago(r.at) }}</span>
              </span>
            </span>
          </RouterLink>
          <Button v-if="r.goal.goal" variant="outline" size="xs"
            class="absolute top-2 right-2 opacity-0 group-hover/goal:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden"
            :aria-label="`New chat for ${plain(r.goal.title)}`" @click="router.push(newChatTo(r.goal.id))">
            <Plus />New chat
          </Button>
        </li>
      </ul>
      <p v-if="!rows.length" class="px-4 py-3 text-xs text-muted-foreground">{{ filtered ? "No matching goals" : "No active goals" }}</p>
      <SidebarGroup v-if="loose.length" class="p-0 pt-3">
        <SidebarGroupLabel class="px-4">Chats with no goal</SidebarGroupLabel>
        <ul aria-label="Chats with no goal" class="border-t">
          <li v-for="c in loose" :key="c.id" class="border-b">
            <RouterLink :to="chatTo(c.id)" :aria-current="pageChatId === c.id ? 'page' : undefined"
              class="relative flex min-w-0 items-start gap-2.5 py-2.5 pr-3 pl-4 outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
              :class="pageChatId === c.id && 'bg-sidebar-accent'">
              <span class="absolute inset-y-0 left-0 w-[3px]" :style="{ backgroundColor: colorOf(c.project) }" aria-hidden="true" />
              <span class="mt-[3px] flex"><StateGlyph :glyph="glyphOf(c)" :focusable="false" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm" :class="glyphOf(c) === 'unread' ? 'font-semibold' : 'font-medium'">{{ c.title }}</span>
                <span class="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <span class="min-w-0 flex-1 truncate">{{ projectName(c.project) }}</span>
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
