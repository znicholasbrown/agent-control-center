<script setup lang="ts">
// App shell: sidebar, a sticky header, one scrolling page, the details panel,
// and the dialogs. The page body is the only scroll container, except on the
// session pages, which fill the window and scroll their conversation.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { ConfigProvider } from "reka-ui"
import { Plus, Search } from "@lucide/vue"
import { ACTION_ICON, THEME_ICON } from "@/lib/icons"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import AppSidebar from "@/components/app/AppSidebar.vue"
import QueryInput from "@/components/app/QueryInput.vue"
import SessionSearch from "@/components/app/SessionSearch.vue"
import CommandPalette from "@/components/app/CommandPalette.vue"
import ConfirmDialog from "@/components/app/ConfirmDialog.vue"
import DetailSheet from "@/components/app/DetailSheet.vue"
import ShortcutsDialog from "@/components/app/ShortcutsDialog.vue"
import NewProjectDialog from "@/components/app/NewProjectDialog.vue"
import NewGoalDialog from "@/components/app/NewGoalDialog.vue"
import SelectionBar from "@/components/app/SelectionBar.vue"
import PageTitle from "@/components/app/PageTitle.vue"
import CenterFavicon from "@/components/app/CenterFavicon.vue"
import HomeView from "@/views/HomeView.vue"
import QueueView from "@/views/QueueView.vue"
import GoalsView from "@/views/GoalsView.vue"
import GoalPage from "@/views/GoalPage.vue"
import WorktreesView from "@/views/WorktreesView.vue"
import ReleasesView from "@/views/ReleasesView.vue"
import SessionsView from "@/views/SessionsView.vue"
import ProjectsView from "@/views/ProjectsView.vue"
import ProjectView from "@/views/ProjectView.vue"
import SettingsView from "@/views/SettingsView.vue"
import SessionPage from "@/views/SessionPage.vue"
import NewSessionPage from "@/views/NewSessionPage.vue"
import { ago } from "@/lib/format"
import { connection, lastGood, now, refreshing, requestRefresh, snapshot, startLive } from "@/lib/store"
import { newProjectOpen, newSessionTo, openNewGoal, pageSessionId, paletteOpen, ui } from "@/lib/ui"
import { useShortcuts } from "@/lib/keyboard"
import { useSessionTabs } from "@/lib/session-tabs"
import { mode } from "@/lib/theme"
import { keepAwakeWhileWorking } from "@/lib/wake-lock"

onMounted(startLive)
keepAwakeWhileWorking()
// The header's height, for things that stick below it (the selection bar).
const header = ref<HTMLElement | null>(null)
const headerSize = new ResizeObserver(([e]) => document.documentElement.style.setProperty("--header-h", `${e.borderBoxSize[0].blockSize}px`))
// The session pages have no such header, so it comes and goes.
watch(header, (el, old) => { if (old) headerSize.unobserve(old); if (el) headerSize.observe(el) })
onBeforeUnmount(() => headerSize.disconnect())
useSessionTabs()
useShortcuts(() => (document.getElementById("view-filter") as HTMLInputElement | null)?.focus())

const PLACEHOLDER: Record<string, string> = {
  worktrees: "Filter worktrees, or type repo: or is:",
  releases: "Filter repos, or type project: or is:",
  sessions: "Filter sessions, or type project: or is:",
  projects: "Filter projects, or type is: or repo:",
  project: "Filter this project, or type is: or has:",
}
const placeholder = computed(() => PLACEHOLDER[ui.view] ?? (ui.scope ? "Filter goals, or type is: or repo:" : "Filter goals, or type project: or is:"))

// The minute-by-minute worktree check runs quietly; the button reflects only a
// GitHub check or one the user asked for.
const busy = computed(() => refreshing.value || !!snapshot.value?.network?.running)   // no network field while the first scan runs
// One time on the Refresh button: the older of the local scan and the GitHub
// check, so "just now" means both are current. The tooltip has each time and
// any repo that could not be fetched; a failed fetch also colors the text.
const updated = computed(() => {
  void now.value
  const s = snapshot.value
  if (!s || s.loading) return null
  const times = [s.scanned_at, s.network.at].filter((t): t is string => !!t)
  const oldest = times.sort()[0]
  const stale = [...s.errors, ...s.network.errors].filter((e) => e.startsWith("fetch ")).map((e) => e.slice(6).split(":")[0])
  const detail = [`Files read ${ago(s.scanned_at)}.`, s.network.at ? `GitHub checked ${ago(s.network.at)}.` : "GitHub not checked yet."]
  if (stale.length) detail.push(`Could not fetch ${stale.join(", ")}.`)
  return { label: `Updated ${ago(oldest)}`, detail: detail.join(" "), stale: stale.length > 0 }
})
const readErrors = computed(() => (snapshot.value && !snapshot.value.loading ? [...snapshot.value.errors, ...snapshot.value.network.errors].filter((e) => !e.startsWith("fetch ")) : []))
const theme = computed({ get: () => mode.value, set: (v) => { mode.value = v } })
const openPalette = () => { paletteOpen.value = true }
</script>

<template>
  <!-- scroll-body false: style.css keeps a stable scrollbar gutter on <html>, so
       the page must not also get reka's scrollbar padding when a dialog, sheet,
       or menu locks scrolling. Both together shifted the page by one scrollbar. -->
  <ConfigProvider :scroll-body="false">
  <TooltipProvider :delay-duration="300">
    <!-- The sidebar holds the icon rail (3rem) and the goal list. -->
    <!-- The Queue has the rail only. -->
    <SidebarProvider :style="{ '--sidebar-width': ui.view === 'queue' ? '3rem' : '24rem' }">
      <AppSidebar />
      <!-- The Queue fills the window: its card has one size for the window. -->
      <SidebarInset class="min-w-0" :class="ui.view === 'queue' && 'h-svh overflow-hidden'">
        <!-- The session pages fill the window with their own header. -->
        <SessionPage v-if="ui.view === 'session'" :key="pageSessionId ?? ''" />
        <NewSessionPage v-else-if="ui.view === 'session-new'" />
        <template v-else>
        <header ref="header" class="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 sm:flex-nowrap md:px-8">
            <SidebarTrigger v-if="ui.view !== 'queue'" class="-ml-1" />
            <!-- The title does not shrink; the filter box gives up width first. -->
            <div class="min-w-0 max-w-full shrink-0">
              <PageTitle />
            </div>
            <div class="ml-auto flex w-full min-w-0 items-center gap-2 sm:w-auto sm:shrink">
              <QueryInput v-if="ui.view !== 'settings' && ui.view !== 'queue'" :placeholder="placeholder" />
              <Button v-if="ui.view === 'projects'" @click="newProjectOpen = true"><Plus />New project</Button>
              <Button v-if="ui.view === 'goals'" @click="openNewGoal({ project: ui.scope })"><Plus />New goal</Button>
              <Button v-if="ui.view === 'sessions'" as-child><RouterLink :to="newSessionTo()"><Plus /><span class="max-sm:sr-only">New session</span></RouterLink></Button>
              <Button variant="outline" :disabled="refreshing || connection === 'down'" :aria-busy="busy" @click="requestRefresh"
                :title="updated ? `${updated.detail} Click to check again.` : undefined"
                :aria-label="busy ? 'Checking' : updated ? `Refresh. ${updated.detail}` : 'Refresh'">
                <component :is="ACTION_ICON.refresh" :class="busy && 'animate-spin'" />
                <span class="font-normal" :class="updated?.stale && !busy ? 'text-state-cleanup-foreground' : 'text-muted-foreground'">
                  {{ busy ? "Checking…" : updated?.label ?? "Refresh" }}
                </span>
              </Button>
              <Button variant="outline" class="hidden md:inline-flex" @click="openPalette">
                <Search />Go to <Kbd>⌘K</Kbd>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon" aria-label="Theme">
                    <component :is="THEME_ICON[mode]" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="min-w-40 p-1.5">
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
        </header>

        <div id="content" class="@container flex-1" :class="ui.view === 'queue' ? 'flex min-h-0 flex-col bg-muted/30' : 'px-5 pb-20 md:px-8'">
          <Alert v-if="connection === 'down'" variant="destructive" class="mt-4">
            <AlertTitle>Server not responding</AlertTitle>
            <AlertDescription>
              Showing data from {{ lastGood ? lastGood.toLocaleTimeString() : "an earlier check" }}. Run bin/dashboard to restart it.
            </AlertDescription>
          </Alert>
          <Alert v-else-if="readErrors.length" class="mt-4">
            <AlertTitle>Could not read {{ readErrors.length === 1 ? "1 source" : `${readErrors.length} sources` }}</AlertTitle>
            <AlertDescription>
              <ul class="list-disc pl-4 font-mono text-xs"><li v-for="e in readErrors" :key="e">{{ e }}</li></ul>
            </AlertDescription>
          </Alert>

          <div v-if="!snapshot || snapshot.loading" class="mt-6 flex flex-col gap-3" aria-busy="true">
            <p class="text-sm text-muted-foreground">Reading projects…</p>
            <Skeleton v-for="i in 6" :key="i" class="h-14 w-full" />
          </div>
          <template v-else>
            <SelectionBar />
            <HomeView v-if="ui.view === 'home'" />
            <QueueView v-else-if="ui.view === 'queue'" />
            <GoalsView v-else-if="ui.view === 'goals'" />
            <GoalPage v-else-if="ui.view === 'goal'" />
            <WorktreesView v-else-if="ui.view === 'worktrees'" />
            <ReleasesView v-else-if="ui.view === 'releases'" />
            <SessionsView v-else-if="ui.view === 'sessions'" />
            <ProjectsView v-else-if="ui.view === 'projects'" />
            <ProjectView v-else-if="ui.view === 'project'" :key="ui.page ?? ''" />
            <SettingsView v-else-if="ui.view === 'settings'" />
          </template>
        </div>
        </template>
      </SidebarInset>
    </SidebarProvider>
    <DetailSheet />
    <ConfirmDialog />
    <CommandPalette />
    <SessionSearch />
    <ShortcutsDialog />
    <NewProjectDialog />
    <NewGoalDialog />
    <CenterFavicon />
    <Toaster position="bottom-center" rich-colors />
  </TooltipProvider>
  </ConfigProvider>
</template>
