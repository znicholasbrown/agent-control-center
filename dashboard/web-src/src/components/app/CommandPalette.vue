<script setup lang="ts">
import RefBadge from "@/components/app/RefBadge.vue"
import { ACTION_ICON, BUCKET_ICON, SESSION_ICON, THEME_ICON, VIEW_ICON, WORKTREE_ICON } from "@/lib/icons"
// Cmd+K: jump to a view, a chat, a project, a goal, a worktree, a session, a repo, or run a page action.
// Every item leads with the icon the rest of the app uses for the same thing (lib/icons.ts).
import ProjectLink from "@/components/app/ProjectLink.vue"
import { computed } from "vue"
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut,
} from "@/components/ui/command"
import { SESSION, plain, worktreeKind } from "@/lib/format"
import { chats, projectName, projects, repos, requestRefresh, sessions, goals, worktrees } from "@/lib/store"
import { VIEWS, VIEW_TITLE, chatTo, go, newChatTo, open, openProject, newProjectOpen, openNewGoal, paletteOpen, releaseTo, router, shortcutsOpen, ui, type View } from "@/lib/ui"
import ProjectIcon from "./ProjectIcon.vue"
import { mode } from "@/lib/theme"
import { sessionTitle } from "@/lib/sessions"
import { openChatSearch } from "@/lib/chat-find"

// Open goals first; finished ones are still findable by name.
const allGoals = computed(() => goals.value.filter((t) => t.goal).sort((a, b) => Number(a.bucket === "archived") - Number(b.bucket === "archived")))
const liveSessions = computed(() => sessions.value.filter((s) => s.state !== "ended"))
const releaseRepos = computed(() => repos.value.filter((r) => r.release.tag))
const goalWts = computed(() => worktrees.value.filter((w) => !w.is_main))
function run(fn: () => void) { paletteOpen.value = false; fn() }
const setMode = (m: "light" | "dark" | "auto") => () => { mode.value = m }
const showShortcuts = () => { shortcutsOpen.value = true }
const KEYS: Partial<Record<View, string>> = { home: "G H", goals: "G T", worktrees: "G W", releases: "G R", sessions: "G S", projects: "G P" }
</script>

<template>
  <CommandDialog v-model:open="paletteOpen" class="sm:max-w-2xl" title="Go to" description="Views, chats, projects, goals, worktrees, sessions, repos, and actions">
    <CommandInput placeholder="Search" />
    <CommandList>
      <CommandEmpty>No matches</CommandEmpty>
      <CommandGroup heading="Views">
        <CommandItem v-for="v in VIEWS" :key="v" :value="`view ${VIEW_TITLE[v]}`" @select="run(() => go(v))">
          <component :is="VIEW_ICON[v]" aria-hidden="true" />{{ VIEW_TITLE[v] }}<CommandShortcut v-if="KEYS[v]">{{ KEYS[v] }}</CommandShortcut>
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Actions">
        <CommandItem value="action search chats find messages sessions" @select="run(() => openChatSearch())"><component :is="ACTION_ICON.searchChats" aria-hidden="true" />Search chats</CommandItem>
        <CommandItem value="action new chat create" @select="run(() => void router.push(newChatTo()))"><component :is="ACTION_ICON.newChat" aria-hidden="true" />New chat</CommandItem>
        <CommandItem value="action new project create" @select="run(() => { newProjectOpen = true })"><component :is="ACTION_ICON.newProject" aria-hidden="true" />New project</CommandItem>
        <CommandItem value="action new goal create" @select="run(() => openNewGoal({ project: ui.scope }))"><component :is="ACTION_ICON.newGoal" aria-hidden="true" />New goal</CommandItem>
        <CommandItem value="action refresh check github" @select="run(requestRefresh)"><component :is="ACTION_ICON.refresh" aria-hidden="true" />Refresh</CommandItem>
        <CommandItem value="action theme light" @select="run(setMode('light'))"><component :is="THEME_ICON.light" aria-hidden="true" />Light theme</CommandItem>
        <CommandItem value="action theme dark" @select="run(setMode('dark'))"><component :is="THEME_ICON.dark" aria-hidden="true" />Dark theme</CommandItem>
        <CommandItem value="action theme system" @select="run(setMode('auto'))"><component :is="THEME_ICON.auto" aria-hidden="true" />System theme</CommandItem>
        <CommandItem value="action keyboard shortcuts" @select="run(showShortcuts)"><component :is="ACTION_ICON.shortcuts" aria-hidden="true" />Keyboard shortcuts<CommandShortcut>?</CommandShortcut></CommandItem>
      </CommandGroup>
      <CommandSeparator />
      <CommandGroup v-if="chats.length" heading="Chats">
        <CommandItem v-for="c in chats" :key="c.id" :value="`chat ${c.title} ${c.id}`" @select="run(() => void router.push(chatTo(c.id)))">
          <component :is="VIEW_ICON.chat" class="text-muted-foreground" aria-hidden="true" />
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ c.title }}</span>
            <span class="truncate text-xs text-muted-foreground"><ProjectLink :slug="c.project" :link="false" /></span>
          </span>
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Projects">
        <CommandItem v-for="p in projects" :key="p.slug" :value="`project ${p.name} ${p.slug}`" @select="run(() => openProject(p.slug))">
          <ProjectIcon :project="p" />{{ p.name }}
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Goals">
        <CommandItem v-for="t in allGoals" :key="t.id" :value="`goal ${t.id} ${projectName(t.project)} ${plain(t.title)}`" @select="run(() => open('goal', t.id))">
          <component :is="BUCKET_ICON[t.bucket]" class="text-muted-foreground" aria-hidden="true" />
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ plain(t.title) }}</span>
            <span class="flex min-w-0 items-center gap-x-3 overflow-hidden text-xs whitespace-nowrap text-muted-foreground"><ProjectLink :slug="t.project" :link="false" /><RefBadge size="sm">{{ t.goal }}</RefBadge><span v-if="t.bucket === 'archived'">Finished</span></span>
          </span>
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Worktrees">
        <CommandItem v-for="w in goalWts" :key="w.id" :value="`worktree ${w.id} ${w.branch ?? ''}`" @select="run(() => open('worktree', w.id))">
          <component :is="WORKTREE_ICON[worktreeKind(w)]" class="text-muted-foreground" aria-hidden="true" />
          <span class="flex min-w-0 flex-col items-start">
            <RefBadge>{{ w.repo }}/{{ w.name }}</RefBadge>
            <span class="truncate text-xs text-muted-foreground"><ProjectLink :slug="w.project" :link="false" /></span>
          </span>
        </CommandItem>
      </CommandGroup>
      <CommandGroup v-if="liveSessions.length" heading="Sessions">
        <CommandItem v-for="s in liveSessions" :key="s.id" :value="`session ${s.id} ${s.project ?? ''} ${sessionTitle(s)}`" @select="run(() => open('session', s.id))">
          <component :is="SESSION_ICON[s.state]" :class="s.state === 'waiting' || s.state === 'needs-you' ? 'text-state-cleanup-foreground' : 'text-muted-foreground'" aria-hidden="true" />
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ sessionTitle(s) }}</span>
            <span class="flex min-w-0 items-center gap-x-3 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">{{ SESSION[s.state].label }}<ProjectLink v-if="s.project" :slug="s.project" :link="false" /></span>
          </span>
        </CommandItem>
      </CommandGroup>
      <CommandGroup v-if="releaseRepos.length" heading="Repos">
        <CommandItem v-for="r in releaseRepos" :key="r.key" :value="`repo ${r.name} ${r.slug ?? ''}`" @select="run(() => void router.push(releaseTo(r.key)))">
          <component :is="VIEW_ICON.releases" class="text-muted-foreground" aria-hidden="true" />
          <span class="truncate">{{ r.name }}</span>
          <RefBadge size="sm" class="ml-auto">{{ r.release.tag }}</RefBadge>
        </CommandItem>
      </CommandGroup>
    </CommandList>
  </CommandDialog>
</template>
