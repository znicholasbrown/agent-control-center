<script setup lang="ts">
import { computed } from "vue"
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem,
} from "@/components/ui/sidebar"
import StateDot from "./StateDot.vue"
import { BUCKET, plural } from "@/lib/format"
import { projects, repos, sessions, snapshot, tasks, worktrees } from "@/lib/store"
import { VIEW_BUCKET, go, inProject, ui, type View } from "@/lib/ui"

const counts = computed(() => {
  const ts = tasks.value.filter((t) => inProject(t.project))
  const n = (b: string) => ts.filter((t) => t.bucket === b).length
  const waiting = sessions.value.filter((s) => (s.state === "waiting" || s.state === "needs-you") && inProject(s.project)).length
  return {
    attention: n("dangling") + waiting, active: n("inflight"), paused: n("paused"), cleanup: n("dangling"), finished: n("archived"),
    worktrees: worktrees.value.filter((w) => !w.is_main && inProject(w.project)).length,
    releases: repos.value.filter((r) => !ui.project || r.projects.includes(ui.project)).length,
    sessions: sessions.value.filter((s) => s.state !== "ended" && inProject(s.project)).length,
    projects: projects.value.filter((p) => inProject(p.slug)).length,
  } as Record<View, number>
})
const taskViews: { view: View; bucket: keyof typeof BUCKET }[] = (["active", "paused", "cleanup", "finished"] as const)
  .map((v) => ({ view: v, bucket: VIEW_BUCKET[v] }))
const codeViews: [View, string][] = [["worktrees", "Worktrees"], ["releases", "Releases"], ["sessions", "Sessions"], ["projects", "Projects"]]
const openProjects = computed(() => projects.value.filter((p) => p.status !== "done"))
const openCount = (slug: string) => tasks.value.filter((t) => t.project === slug && (t.bucket === "inflight" || t.bucket === "dangling")).length
</script>

<template>
  <Sidebar>
    <SidebarHeader class="px-4 pt-4 pb-1">
      <div class="text-base font-semibold tracking-tight">{{ snapshot?.center.name ?? "Control center" }}</div>
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton :is-active="ui.view === 'attention'" class="font-medium" :aria-label="`Needs attention, ${counts.attention}`" @click="go('attention')">Needs attention</SidebarMenuButton>
            <SidebarMenuBadge :class="counts.attention > 0 ? 'text-state-cleanup-foreground font-semibold' : ''">{{ counts.attention }}</SidebarMenuBadge>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Tasks</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-for="t in taskViews" :key="t.view">
              <SidebarMenuButton :is-active="ui.view === t.view" :aria-label="`${BUCKET[t.bucket].label} tasks, ${counts[t.view]}`" @click="go(t.view)">
                <StateDot :mark="BUCKET[t.bucket].mark" :label="BUCKET[t.bucket].label" />
              </SidebarMenuButton>
              <SidebarMenuBadge>{{ counts[t.view] }}</SidebarMenuBadge>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Code and sessions</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-for="[view, label] in codeViews" :key="view">
              <SidebarMenuButton :is-active="ui.view === view" :aria-label="`${label}, ${counts[view]}`" @click="go(view)">{{ label }}</SidebarMenuButton>
              <SidebarMenuBadge>{{ counts[view] }}</SidebarMenuBadge>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Show project</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton :is-active="!ui.project" @click="ui.project = null">All projects</SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem v-for="p in openProjects" :key="p.slug">
              <SidebarMenuButton :is-active="ui.project === p.slug" :aria-label="`${p.name}, ${plural(openCount(p.slug), 'open task')}`" @click="ui.project = p.slug">{{ p.name }}</SidebarMenuButton>
              <SidebarMenuBadge v-if="openCount(p.slug)" :title="plural(openCount(p.slug), 'open task')">{{ openCount(p.slug) }}</SidebarMenuBadge>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
  </Sidebar>
</template>
