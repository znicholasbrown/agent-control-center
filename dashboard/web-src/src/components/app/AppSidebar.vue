<script setup lang="ts">
// The pages that show every project (Home, Tasks, Worktrees, Releases,
// Sessions), then the chats, then the projects.
// Chats: All chats (the Chats page, with archived chats), then the 10 most
// recent open chats and any later one that works or needs you, each with its
// state, its title, and its project's color. Archived chats never show here. Search turns the group's label row into a search box
// that lists every title that matches; Escape, or leaving it empty, closes it.
// A New chat draft (text or attachments in its box) shows first as a Draft
// row that opens the New chat screen with it. The current project
// expands to links to its own Tasks, Worktrees, and Sessions pages
// (/projects/<slug>/...). The chevron expands any other project.
import { computed, nextTick, ref, watch, type Component } from "vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import SidebarProjectItem from "./SidebarProjectItem.vue"
import { ChevronRight, Pencil, Plus, Search } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { VIEW_ICON } from "@/lib/icons"
import { CHAT_STATE, plural } from "@/lib/format"
import { SidebarGroupAction, SidebarInput,
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarFooter, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem,
} from "@/components/ui/sidebar"
import ProjectIcon from "./ProjectIcon.vue"
import IconPicker from "./IconPicker.vue"
import { setCenterAppearance } from "@/lib/actions"
import { chats, projects, repos, sessions, snapshot, tasks, worktrees } from "@/lib/store"
import { RouterLink } from "vue-router"
import { chatTo, inProject, newChatTo, newProjectOpen, onNewChat, pageChatId, tasksTo, ui, viewTo, type View } from "@/lib/ui"
import { recentChats } from "@/lib/chat"
import { newChatDraft } from "@/lib/drafts"
import { colorVar, projectColor } from "@/lib/projectLook"

const counts = computed(() => {
  const ts = tasks.value.filter((t) => inProject(t.project))
  const waiting = sessions.value.filter((s) => (s.state === "waiting" || s.state === "needs-you") && inProject(s.project)).length
  return {
    home: waiting,
    tasks: ts.filter((t) => t.bucket === "inflight").length,
    worktrees: worktrees.value.filter((w) => !w.is_main && inProject(w.project)).length,
    releases: repos.value.filter((r) => r.projects.some((p) => inProject(p))).length,
    sessions: sessions.value.filter((s) => s.state !== "ended" && inProject(s.project)).length,
    projects: projects.value.filter((p) => p.status !== "done" && inProject(p.slug)).length,
  } as Record<View, number>
})
const pages: [View, string, Component, string][] = [
  ["tasks", "Tasks", VIEW_ICON.tasks, "active"], ["worktrees", "Worktrees", VIEW_ICON.worktrees, ""],
  ["releases", "Releases", VIEW_ICON.releases, ""], ["sessions", "Sessions", VIEW_ICON.sessions, "open"],
]
const centerLook = computed(() => ({ slug: "__center", icon: snapshot.value?.center.icon ?? null, color: snapshot.value?.center.color ?? null }))
const pageTo = (v: View) => (v === "tasks" ? tasksTo() : viewTo(v))

const openProjects = computed(() => projects.value.filter((p) => p.status !== "done"))
const finishedProjects = computed(() => projects.value.filter((p) => p.status === "done").sort((a, b) => a.name.localeCompare(b.name)))
const ARCHIVE_KEY = "acc.sidebarArchiveOpen"
const archiveOpen = ref(localStorage.getItem(ARCHIVE_KEY) === "1")
watch(archiveOpen, (v) => localStorage.setItem(ARCHIVE_KEY, v ? "1" : "0"))
// Viewing a finished project opens the group, so its link is in view.
watch(() => ui.scope, (slug) => { if (slug && finishedProjects.value.some((p) => p.slug === slug)) archiveOpen.value = true }, { immediate: true })

// The chats, and the search over their titles.
const searching = ref(false)
const chatQuery = ref("")
const searchBox = ref<InstanceType<typeof SidebarInput> | null>(null)
const shownChats = computed(() => recentChats(chats.value, chatQuery.value))
const openChats = computed(() => chats.value.filter((c) => !c.archived).length)
const shownDraft = computed(() => {
  const d = newChatDraft.value
  const q = chatQuery.value.trim().toLowerCase()
  return d && (!q || d.title.toLowerCase().includes(q)) ? d : null
})
async function openSearch() {
  searching.value = true
  await nextTick()
  ;(searchBox.value?.$el as HTMLInputElement | undefined)?.focus()
}
function closeSearch() {
  searching.value = false
  chatQuery.value = ""
}
const chatColor = (slug: string) => colorVar(projectColor(projects.value.find((p) => p.slug === slug) ?? { slug, color: null }))

// A project is current on its own pages.
const current = computed(() => ui.scope)
const toggled = ref(new Set<string>())
const expanded = (slug: string) => (slug === current.value) !== toggled.value.has(slug)
function toggle(slug: string) {
  const s = new Set(toggled.value)
  if (s.has(slug)) s.delete(slug)
  else s.add(slug)
  toggled.value = s
}
</script>

<template>
  <Sidebar>
    <!-- The control center: its icon (click to change it; the tab icon follows)
         and its name, larger than the items below. -->
    <SidebarHeader class="px-3 pt-4 pb-2">
      <div class="flex items-center gap-2.5">
        <IconPicker :project="centerLook" :save="setCenterAppearance">
          <button type="button" aria-label="Change the control center's icon and color"
            class="grid size-9 shrink-0 place-items-center rounded-lg border bg-background outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <ProjectIcon v-if="centerLook.icon" :project="centerLook" size="md" />
            <img v-else src="/favicon.svg" alt="" class="size-6 rounded-[5px]" />
          </button>
        </IconPicker>
        <div class="truncate text-lg font-semibold tracking-tight">{{ snapshot?.center.name ?? "Control center" }}</div>
      </div>
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton as-child :is-active="ui.view === 'home'" class="font-medium" :aria-label="counts.home ? `Home, ${plural(counts.home, 'session')} waiting on you` : 'Home'">
                <RouterLink :to="viewTo('home')"><component :is="VIEW_ICON.home" />Home</RouterLink>
              </SidebarMenuButton>
              <SidebarMenuBadge v-if="counts.home" class="font-semibold text-state-cleanup-foreground" :title="`${plural(counts.home, 'session')} waiting on you`">{{ counts.home }}</SidebarMenuBadge>
            </SidebarMenuItem>
            <SidebarMenuItem v-for="[view, label, icon, what] in pages" :key="view">
              <SidebarMenuButton as-child :is-active="ui.view === view && !ui.scope" :aria-label="`${label}, ${counts[view]}${what ? ` ${what}` : ''}`">
                <RouterLink :to="pageTo(view)"><component :is="icon" />{{ label }}</RouterLink>
              </SidebarMenuButton>
              <SidebarMenuBadge :title="what ? `${counts[view]} ${what}` : undefined">{{ counts[view] }}</SidebarMenuBadge>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <div class="relative flex h-8 items-center">
          <SidebarGroupLabel>Chats</SidebarGroupLabel>
          <div class="ml-auto flex items-center gap-1 pr-1">
            <Tooltip>
              <TooltipTrigger as-child>
                <button type="button" aria-label="Search chats" class="grid size-6 place-items-center rounded-md text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring [&>svg]:size-4" @click="openSearch"><Search /></button>
              </TooltipTrigger>
              <TooltipContent side="right">Search chats</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger as-child>
                <RouterLink :to="newChatTo()" aria-label="New chat" class="grid size-6 place-items-center rounded-md text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring [&>svg]:size-4"><Plus /></RouterLink>
              </TooltipTrigger>
              <TooltipContent side="right">New chat</TooltipContent>
            </Tooltip>
          </div>
          <SidebarInput v-if="searching" ref="searchBox" v-model="chatQuery" aria-label="Search chats" placeholder="Search chats" class="absolute inset-0 h-8"
            @keydown.escape.prevent="closeSearch" @blur="!chatQuery.trim() && closeSearch()" />
        </div>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-if="!chatQuery.trim()">
              <SidebarMenuButton as-child :is-active="ui.view === 'chats'" :aria-label="`All chats, ${openChats}`">
                <RouterLink :to="viewTo('chats')"><component :is="VIEW_ICON.chats" />All chats</RouterLink>
              </SidebarMenuButton>
              <SidebarMenuBadge>{{ openChats }}</SidebarMenuBadge>
            </SidebarMenuItem>
            <SidebarMenuItem v-if="shownDraft">
              <SidebarMenuButton as-child :is-active="onNewChat">
                <RouterLink :to="newChatTo()">
                  <Pencil class="!size-3 shrink-0 text-sidebar-foreground/70" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate"><span class="text-sidebar-foreground/70">Draft</span><template v-if="shownDraft.title">: {{ shownDraft.title }}</template></span>
                  <span v-if="shownDraft.project" class="size-2.5 shrink-0 rounded-[3px]" :style="{ backgroundColor: chatColor(shownDraft.project) }" :title="shownDraft.project" aria-hidden="true" />
                </RouterLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem v-for="c in shownChats" :key="c.id">
              <SidebarMenuButton as-child :is-active="pageChatId === c.id">
                <RouterLink :to="chatTo(c.id)">
                  <span class="size-2 shrink-0 rounded-full" :class="CHAT_STATE[c.state]?.mark" aria-hidden="true" />
                  <span class="sr-only">{{ CHAT_STATE[c.state]?.label }}:</span>
                  <span class="min-w-0 flex-1 truncate">{{ c.title }}</span>
                  <span class="size-2.5 shrink-0 rounded-[3px]" :style="{ backgroundColor: chatColor(c.project) }" :title="c.project" aria-hidden="true" />
                </RouterLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <li v-if="!shownChats.length && !shownDraft" class="px-2 py-1 text-xs text-sidebar-foreground/70">{{ chatQuery.trim() ? "No matching chats" : "No chats yet" }}</li>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Projects</SidebarGroupLabel>
        <Tooltip>
          <TooltipTrigger as-child>
            <SidebarGroupAction aria-label="New project" @click="newProjectOpen = true"><Plus /></SidebarGroupAction>
          </TooltipTrigger>
          <TooltipContent side="right">New project</TooltipContent>
        </Tooltip>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton as-child :is-active="ui.view === 'projects'" :aria-label="`All projects, ${counts.projects}`">
                <RouterLink :to="viewTo('projects')"><component :is="VIEW_ICON.projects" />All projects</RouterLink>
              </SidebarMenuButton>
              <SidebarMenuBadge>{{ counts.projects }}</SidebarMenuBadge>
            </SidebarMenuItem>
            <SidebarProjectItem v-for="p in openProjects" :key="p.slug" :project="p" :expanded="expanded(p.slug)" @toggle="toggle(p.slug)" />
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <!-- Finished projects, folded by default (the choice is kept). The current
           project opens the group, so its link is always in view. -->
      <Collapsible v-if="finishedProjects.length" v-model:open="archiveOpen" as-child>
        <SidebarGroup>
          <SidebarGroupLabel as-child>
            <CollapsibleTrigger class="flex w-full items-center gap-1.5">
              <ChevronRight class="size-3.5 transition-transform" :class="archiveOpen && 'rotate-90'" aria-hidden="true" />
              Archived projects<span class="ml-auto tabular">{{ finishedProjects.length }}</span>
            </CollapsibleTrigger>
          </SidebarGroupLabel>
          <CollapsibleContent>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarProjectItem v-for="p in finishedProjects" :key="p.slug" :project="p" :expanded="expanded(p.slug)" @toggle="toggle(p.slug)" />
              </SidebarMenu>
            </SidebarGroupContent>
          </CollapsibleContent>
        </SidebarGroup>
      </Collapsible>
    </SidebarContent>
    <SidebarFooter>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton as-child :is-active="ui.view === 'settings'">
            <RouterLink :to="viewTo('settings')"><component :is="VIEW_ICON.settings" />Settings</RouterLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  </Sidebar>
</template>
