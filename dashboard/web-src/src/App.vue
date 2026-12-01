<script setup lang="ts">
// App shell: sidebar, a sticky header, one scrolling page, the details panel,
// and the dialogs. The page body is the only scroll container.
import { computed, onMounted } from "vue"
import { Monitor, Moon, RefreshCw, Search, Sun, X } from "@lucide/vue"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import AppSidebar from "@/components/app/AppSidebar.vue"
import CommandPalette from "@/components/app/CommandPalette.vue"
import ConfirmDialog from "@/components/app/ConfirmDialog.vue"
import DetailSheet from "@/components/app/DetailSheet.vue"
import ShortcutsDialog from "@/components/app/ShortcutsDialog.vue"
import AttentionView from "@/views/AttentionView.vue"
import TaskListView from "@/views/TaskListView.vue"
import WorktreesView from "@/views/WorktreesView.vue"
import ReleasesView from "@/views/ReleasesView.vue"
import SessionsView from "@/views/SessionsView.vue"
import ProjectsView from "@/views/ProjectsView.vue"
import { ago } from "@/lib/format"
import { connection, lastGood, now, projectName, refreshing, requestRefresh, snapshot, startLive } from "@/lib/store"
import { VIEW_TITLE, paletteOpen, ui } from "@/lib/ui"
import { useShortcuts } from "@/lib/keyboard"
import { mode } from "@/lib/theme"

onMounted(startLive)
useShortcuts(() => (document.getElementById("view-filter") as HTMLInputElement | null)?.focus())

const PLACEHOLDER: Record<string, string> = {
  worktrees: "Filter by worktree, branch, or task",
  releases: "Filter by repo or project",
  sessions: "Filter by prompt or folder",
  projects: "Filter by project or repo",
}
const placeholder = computed(() => PLACEHOLDER[ui.view] ?? "Filter tasks by title, branch, or repo")

// The minute-by-minute worktree check runs quietly; the button reflects only a
// GitHub check or one the user asked for.
const busy = computed(() => refreshing.value || !!snapshot.value?.network.running)
const freshness = computed(() => {
  void now.value
  const s = snapshot.value
  if (!s || s.loading) return ""
  const parts = [`Worktrees checked ${ago(s.scanned_at)}.`]
  parts.push(s.network.at ? `GitHub checked ${ago(s.network.at)}.` : "GitHub not checked yet, so PR and release states are unknown.")
  const stale = [...s.errors, ...s.network.errors].filter((e) => e.startsWith("fetch "))
  if (stale.length) parts.push(`${stale.map((e) => e.slice(6).split(":")[0]).join(", ")} could not be updated and ${stale.length === 1 ? "shows" : "show"} data from the last successful fetch.`)
  return parts.join(" ")
})
const readErrors = computed(() => (snapshot.value ? [...snapshot.value.errors, ...snapshot.value.network.errors].filter((e) => !e.startsWith("fetch ")) : []))
const theme = computed({ get: () => mode.value, set: (v) => { mode.value = v } })
const openPalette = () => { paletteOpen.value = true }
</script>

<template>
  <TooltipProvider :delay-duration="300">
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset class="min-w-0">
        <header class="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 md:px-6">
            <SidebarTrigger class="-ml-1" />
            <div class="min-w-0 flex-1">
              <h1 class="truncate text-xl font-semibold tracking-tight">{{ VIEW_TITLE[ui.view] }}</h1>
              <p class="truncate text-xs text-muted-foreground" :title="freshness">{{ freshness }}</p>
            </div>
            <div class="flex w-full items-center gap-2 sm:w-auto">
              <InputGroup class="w-full sm:w-80">
                <InputGroupAddon><Search /></InputGroupAddon>
                <InputGroupInput id="view-filter" v-model.trim="ui.query" :placeholder="placeholder" aria-keyshortcuts="/"
                  @keydown.escape="ui.query = ''; ($event.target as HTMLInputElement).blur()" />
                <InputGroupAddon align="inline-end">
                  <button v-if="ui.query" type="button" aria-label="Clear filter" class="rounded-sm" @click="ui.query = ''"><X class="size-3.5" /></button>
                  <Kbd v-else>/</Kbd>
                </InputGroupAddon>
              </InputGroup>
              <Button variant="outline" :disabled="refreshing || connection === 'down'" :aria-busy="busy" @click="requestRefresh">
                <RefreshCw :class="busy && 'animate-spin'" />{{ busy ? "Checking…" : "Refresh" }}
              </Button>
              <Button variant="outline" class="hidden md:inline-flex" @click="openPalette">
                Go to <Kbd>⌘K</Kbd>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon" aria-label="Theme">
                    <Sun v-if="mode === 'light'" /><Moon v-else-if="mode === 'dark'" /><Monitor v-else />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Theme</DropdownMenuLabel>
                  <DropdownMenuRadioGroup v-model="theme">
                    <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="auto">System</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <div v-if="ui.project" class="flex items-center gap-2 px-4 pb-2 text-xs md:px-6">
            Project: <span class="font-medium">{{ projectName(ui.project) }}</span>
            <Button variant="ghost" size="xs" @click="ui.project = null">Show all</Button>
          </div>
        </header>

        <div id="content" class="@container flex-1 px-4 pb-16 md:px-6">
          <Alert v-if="connection === 'down'" variant="destructive" class="mt-4">
            <AlertTitle>The dashboard server is not responding</AlertTitle>
            <AlertDescription>
              The data below is from {{ lastGood ? lastGood.toLocaleTimeString() : "an earlier check" }}. Start the server with bin/dashboard.
            </AlertDescription>
          </Alert>
          <Alert v-else-if="readErrors.length" class="mt-4">
            <AlertTitle>{{ readErrors.length === 1 ? "1 source" : `${readErrors.length} sources` }} could not be read</AlertTitle>
            <AlertDescription>
              Values that depend on {{ readErrors.length === 1 ? "it" : "them" }} show as unknown.
              <ul class="mt-1 list-disc pl-4 font-mono text-xs"><li v-for="e in readErrors" :key="e">{{ e }}</li></ul>
            </AlertDescription>
          </Alert>

          <div v-if="!snapshot || snapshot.loading" class="mt-6 flex flex-col gap-3" aria-busy="true">
            <p class="text-sm text-muted-foreground">Reading your projects. The first check of every worktree takes a few seconds.</p>
            <Skeleton v-for="i in 6" :key="i" class="h-14 w-full" />
          </div>
          <template v-else>
            <AttentionView v-if="ui.view === 'attention'" :with-sessions="true" />
            <AttentionView v-else-if="ui.view === 'cleanup'" :with-sessions="false" />
            <TaskListView v-else-if="ui.view === 'active'" bucket="inflight" label="Active tasks" />
            <TaskListView v-else-if="ui.view === 'paused'" bucket="paused" label="Paused tasks" />
            <TaskListView v-else-if="ui.view === 'finished'" bucket="archived" label="Finished tasks" />
            <WorktreesView v-else-if="ui.view === 'worktrees'" />
            <ReleasesView v-else-if="ui.view === 'releases'" />
            <SessionsView v-else-if="ui.view === 'sessions'" />
            <ProjectsView v-else-if="ui.view === 'projects'" />
          </template>
        </div>
      </SidebarInset>
    </SidebarProvider>
    <DetailSheet />
    <ConfirmDialog />
    <CommandPalette />
    <ShortcutsDialog />
    <Toaster position="bottom-center" rich-colors />
  </TooltipProvider>
</template>
