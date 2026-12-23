<script setup lang="ts">
// The sidebar: a narrow icon rail at the far left. Top to bottom: the control
// center's icon, New session, the pages (Queue, Focus, Goals, Projects,
// Worktrees, Releases), and Settings at the bottom. Each rail icon has its
// page's name, and its count, in a tooltip.
import { computed, type Component } from "vue"
import { RouterLink } from "vue-router"
import { Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { VIEW_ICON } from "@/lib/icons"
import ProjectIcon from "./ProjectIcon.vue"
import IconPicker from "./IconPicker.vue"
import { setCenterAppearance } from "@/lib/actions"
import { waitingPile } from "@/lib/queue-actions"
import { sessions, projects, repos, snapshot, goals, worktrees } from "@/lib/store"
import { isOpen } from "@/lib/sessions"
import { goalsTo, inProject, newSessionTo, ui, viewTo, type View } from "@/lib/ui"

const counts = computed(() => {
  const ts = goals.value.filter((t) => inProject(t.project))
  return {
    // The Queue has no filter, so its count takes none.
    queue: waitingPile.value.length,
    goals: ts.filter((t) => t.bucket === "inflight").length,
    worktrees: worktrees.value.filter((w) => !w.is_main && inProject(w.project)).length,
    releases: repos.value.filter((r) => r.projects.some((p) => inProject(p))).length,
    focus: sessions.value.filter((s) => isOpen(s) && inProject(s.project)).length,
    projects: projects.value.filter((p) => p.status !== "done" && inProject(p.slug)).length,
  } as Partial<Record<View, number>>
})
interface Page { view: View; label: string; icon: Component; tip: string }
const pages = computed<Page[]>(() => {
  const n = counts.value
  return [
    { view: "queue", label: "Queue", tip: `Queue, ${n.queue} waiting` },
    { view: "focus", label: "Focus", tip: `Focus, ${n.focus} open` },
    { view: "goals", label: "Goals", tip: `Goals, ${n.goals} active` },
    { view: "projects", label: "Projects", tip: `Projects, ${n.projects} open` },
    { view: "worktrees", label: "Worktrees", tip: `Worktrees, ${n.worktrees}` },
    { view: "releases", label: "Releases", tip: `Releases, ${n.releases} repos` },
  ].map((p) => ({ ...p, view: p.view as View, icon: VIEW_ICON[p.view] }))
})
const pageTo = (v: View) => (v === "goals" ? goalsTo() : viewTo(v))
// A project's page and its own pages count as the Projects page, and the
// session pages as Focus.
const isActive = (v: View) => {
  if (ui.scope) return v === "projects"
  return v === "focus" ? ui.view === "session" || ui.view === "session-new" : ui.view === v
}
const centerLook = computed(() => ({ slug: "__center", icon: snapshot.value?.center.icon ?? null, color: snapshot.value?.center.color ?? null }))
const centerName = computed(() => snapshot.value?.center.name ?? "Control center")
</script>

<template>
  <Sidebar collapsible="none" class="sticky top-0 h-svh w-[calc(var(--sidebar-width-icon)+1px)] shrink-0 border-r" aria-label="Pages">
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
        <SidebarMenuItem>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button as-child size="icon" class="size-8">
                <RouterLink :to="newSessionTo()" aria-label="New session"><Plus /></RouterLink>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">New session</TooltipContent>
          </Tooltip>
        </SidebarMenuItem>
        <SidebarMenuItem v-for="p in pages" :key="p.view">
          <Tooltip>
            <TooltipTrigger as-child>
              <SidebarMenuButton as-child :is-active="isActive(p.view)" class="size-8 justify-center p-0">
                <RouterLink :to="pageTo(p.view)" :aria-label="p.tip"><component :is="p.icon" /></RouterLink>
              </SidebarMenuButton>
            </TooltipTrigger>
            <TooltipContent side="right">{{ p.tip }}</TooltipContent>
          </Tooltip>
          <!-- Sessions waiting in the Queue: the one count the rail shows. -->
          <span v-if="p.view === 'queue' && counts.queue" aria-hidden="true"
            class="pointer-events-none absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-session-permission px-1 text-[10px] leading-none font-semibold text-white tabular">{{ counts.queue }}</span>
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
</template>
