<script setup lang="ts">
// Cmd+K: jump to a view, a project, a task, a worktree, or run a page action.
import { computed } from "vue"
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut,
} from "@/components/ui/command"
import { plain } from "@/lib/format"
import { projects, requestRefresh, tasks, worktrees } from "@/lib/store"
import { VIEWS, VIEW_TITLE, go, open, paletteOpen, shortcutsOpen, ui, type View } from "@/lib/ui"
import { mode } from "@/lib/theme"

const openTasks = computed(() => tasks.value.filter((t) => t.task && t.bucket !== "archived"))
const taskWts = computed(() => worktrees.value.filter((w) => !w.is_main))
function run(fn: () => void) { paletteOpen.value = false; fn() }
const setMode = (m: "light" | "dark" | "auto") => () => { mode.value = m }
const showShortcuts = () => { shortcutsOpen.value = true }
const KEYS: Partial<Record<View, string>> = { attention: "G A", worktrees: "G W", releases: "G R", sessions: "G S", projects: "G P" }
</script>

<template>
  <CommandDialog v-model:open="paletteOpen" title="Go to or run" description="Search views, projects, tasks, worktrees, and actions.">
    <CommandInput placeholder="Type a view, project, task, or action" />
    <CommandList>
      <CommandEmpty>Nothing matches.</CommandEmpty>
      <CommandGroup heading="Views">
        <CommandItem v-for="v in VIEWS" :key="v" :value="`view ${VIEW_TITLE[v]}`" @select="run(() => go(v))">
          {{ VIEW_TITLE[v] }}<CommandShortcut v-if="KEYS[v]">{{ KEYS[v] }}</CommandShortcut>
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Actions">
        <CommandItem value="action refresh check github" @select="run(requestRefresh)">Check worktrees and GitHub now</CommandItem>
        <CommandItem value="action show all projects" @select="run(() => (ui.project = null))">Show all projects</CommandItem>
        <CommandItem value="action theme light" @select="run(setMode('light'))">Use light theme</CommandItem>
        <CommandItem value="action theme dark" @select="run(setMode('dark'))">Use dark theme</CommandItem>
        <CommandItem value="action theme system" @select="run(setMode('auto'))">Use the system theme</CommandItem>
        <CommandItem value="action keyboard shortcuts" @select="run(showShortcuts)">Keyboard shortcuts<CommandShortcut>?</CommandShortcut></CommandItem>
      </CommandGroup>
      <CommandSeparator />
      <CommandGroup heading="Show project">
        <CommandItem v-for="p in projects" :key="p.slug" :value="`project ${p.name} ${p.slug}`" @select="run(() => (ui.project = p.slug))">
          {{ p.name }}
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Open tasks">
        <CommandItem v-for="t in openTasks" :key="t.id" :value="`task ${t.id} ${plain(t.title)}`" @select="run(() => open('task', t.id))">
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ plain(t.title) }}</span>
            <span class="truncate font-mono text-xs text-muted-foreground">{{ t.id }}</span>
          </span>
        </CommandItem>
      </CommandGroup>
      <CommandGroup heading="Worktrees">
        <CommandItem v-for="w in taskWts" :key="w.id" :value="`worktree ${w.id} ${w.branch ?? ''}`" @select="run(() => open('worktree', w.id))">
          <span class="truncate font-mono text-xs">{{ w.id }}</span>
        </CommandItem>
      </CommandGroup>
    </CommandList>
  </CommandDialog>
</template>
