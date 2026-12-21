<script setup lang="ts">
// The sidebar: a narrow icon rail at the far left with the pages (Home,
// Goals, Worktrees, Releases, Sessions, Chats, Projects, Settings), and the
// goal list beside it. Each rail icon has its page's name, and its count, in a
// tooltip. Collapsing the sidebar leaves only the rail.
import { computed, type Component } from "vue"
import { RouterLink } from "vue-router"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { VIEW_ICON } from "@/lib/icons"
import { plural } from "@/lib/format"
import ProjectIcon from "./ProjectIcon.vue"
import IconPicker from "./IconPicker.vue"
import GoalList from "./GoalList.vue"
import { setCenterAppearance } from "@/lib/actions"
import { chats, projects, repos, sessions, snapshot, goals, worktrees } from "@/lib/store"
import { goalsTo, inProject, ui, viewTo, type View } from "@/lib/ui"

const counts = computed(() => {
  const ts = goals.value.filter((t) => inProject(t.project))
  return {
    home: sessions.value.filter((s) => (s.state === "waiting" || s.state === "needs-you") && inProject(s.project)).length,
    goals: ts.filter((t) => t.bucket === "inflight").length,
    worktrees: worktrees.value.filter((w) => !w.is_main && inProject(w.project)).length,
    releases: repos.value.filter((r) => r.projects.some((p) => inProject(p))).length,
    sessions: sessions.value.filter((s) => s.state !== "ended" && inProject(s.project)).length,
    chats: chats.value.filter((c) => !c.archived && inProject(c.project)).length,
    projects: projects.value.filter((p) => p.status !== "done" && inProject(p.slug)).length,
  } as Partial<Record<View, number>>
})
interface Page { view: View; label: string; icon: Component; tip: string }
const pages = computed<Page[]>(() => {
  const n = counts.value
  return [
    { view: "home", label: "Home", tip: n.home ? `Home, ${plural(n.home!, "session")} waiting on you` : "Home" },
    { view: "goals", label: "Goals", tip: `Goals, ${n.goals} active` },
    { view: "worktrees", label: "Worktrees", tip: `Worktrees, ${n.worktrees}` },
    { view: "releases", label: "Releases", tip: `Releases, ${n.releases} repos` },
    { view: "sessions", label: "Sessions", tip: `Sessions, ${n.sessions} open` },
    { view: "chats", label: "Chats", tip: `Chats, ${n.chats} not archived` },
    { view: "projects", label: "Projects", tip: `Projects, ${n.projects} open` },
  ].map((p) => ({ ...p, view: p.view as View, icon: VIEW_ICON[p.view] }))
})
const pageTo = (v: View) => (v === "goals" ? goalsTo() : viewTo(v))
// A project's page and its own pages count as the Projects page.
const isActive = (v: View) => (ui.scope ? v === "projects" : ui.view === v)
const centerLook = computed(() => ({ slug: "__center", icon: snapshot.value?.center.icon ?? null, color: snapshot.value?.center.color ?? null }))
const centerName = computed(() => snapshot.value?.center.name ?? "Control center")
</script>

<template>
  <Sidebar collapsible="icon" class="overflow-hidden *:data-[sidebar=sidebar]:flex-row">
    <Sidebar collapsible="none" class="w-[calc(var(--sidebar-width-icon)+1px)]! border-r" aria-label="Pages">
      <!-- The control center's icon: click to change it (the tab icon follows). -->
      <SidebarHeader class="items-center px-0 pt-3 pb-2">
        <IconPicker :project="centerLook" :save="setCenterAppearance">
          <Tooltip>
            <TooltipTrigger as-child>
              <button type="button" :aria-label="`${centerName}: change its icon and color`"
                class="grid size-8 shrink-0 place-items-center rounded-lg border bg-background outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <ProjectIcon v-if="centerLook.icon" :project="centerLook" />
                <img v-else src="/favicon.svg" alt="" class="size-5 rounded-[4px]" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{{ centerName }}: change its icon and color</TooltipContent>
          </Tooltip>
        </IconPicker>
      </SidebarHeader>
      <SidebarContent class="items-center">
        <SidebarMenu class="items-center gap-1 py-1">
          <SidebarMenuItem v-for="p in pages" :key="p.view">
            <Tooltip>
              <TooltipTrigger as-child>
                <SidebarMenuButton as-child :is-active="isActive(p.view)" class="size-8 justify-center p-0">
                  <RouterLink :to="pageTo(p.view)" :aria-label="p.tip"><component :is="p.icon" /></RouterLink>
                </SidebarMenuButton>
              </TooltipTrigger>
              <TooltipContent side="right">{{ p.tip }}</TooltipContent>
            </Tooltip>
            <!-- Sessions waiting on you: the one count the rail shows. -->
            <span v-if="p.view === 'home' && counts.home" aria-hidden="true"
              class="pointer-events-none absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-session-permission px-1 text-[10px] leading-none font-semibold text-white tabular">{{ counts.home }}</span>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarContent>
      <SidebarFooter class="items-center px-0">
        <SidebarMenu class="items-center">
          <SidebarMenuItem>
            <Tooltip>
              <TooltipTrigger as-child>
                <SidebarMenuButton as-child :is-active="ui.view === 'settings'" class="size-8 justify-center p-0">
                  <RouterLink :to="viewTo('settings')" aria-label="Settings"><component :is="VIEW_ICON.settings" /></RouterLink>
                </SidebarMenuButton>
              </TooltipTrigger>
              <TooltipContent side="right">Settings</TooltipContent>
            </Tooltip>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
    <Sidebar collapsible="none" class="min-w-0 flex-1" aria-label="Goals">
      <GoalList />
    </Sidebar>
  </Sidebar>
</template>
