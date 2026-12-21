<script setup lang="ts">
// One project in the sidebar: its icon and name (a link to its page), and a
// chevron that expands links to its own Tasks, Worktrees, and Sessions pages.
// The Projects and Archived projects groups both use it.
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { ChevronRight } from "@lucide/vue"
import {
  SidebarMenuAction, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from "@/components/ui/sidebar"
import ProjectIcon from "./ProjectIcon.vue"
import { plural } from "@/lib/format"
import { sessions, tasks, worktrees } from "@/lib/store"
import { projectTo, scopedTo, tasksTo, ui, type View } from "@/lib/ui"
import type { Project } from "@/lib/types"

const props = defineProps<{ project: Project; expanded: boolean }>()
defineEmits<{ toggle: [] }>()
const p = computed(() => props.project)
const own = (slug: string | null | undefined) => slug === p.value.slug
const openCount = computed(() => tasks.value.filter((t) => own(t.project) && (t.bucket === "inflight" || t.bucket === "dangling")).length)
const subPages = computed(() => [
  { view: "tasks" as View, label: "Tasks", n: tasks.value.filter((t) => own(t.project) && t.bucket === "inflight").length, to: tasksTo("active", p.value.slug) },
  { view: "worktrees" as View, label: "Worktrees", n: worktrees.value.filter((w) => own(w.project) && !w.is_main).length, to: scopedTo(p.value.slug, "worktrees") },
  { view: "sessions" as View, label: "Sessions", n: sessions.value.filter((s) => own(s.project) && s.state !== "ended").length, to: scopedTo(p.value.slug, "sessions") },
])
</script>

<template>
  <SidebarMenuItem>
    <SidebarMenuButton as-child :is-active="ui.view === 'project' && ui.page === p.slug" class="pr-8" :aria-label="`${p.name}, ${plural(openCount, 'open task')}`">
      <RouterLink :to="projectTo(p.slug)"><ProjectIcon :project="p" /><span class="min-w-0 truncate">{{ p.name }}</span></RouterLink>
    </SidebarMenuButton>
    <SidebarMenuAction :aria-label="`${expanded ? 'Hide' : 'Show'} pages for ${p.name}`" :aria-expanded="expanded" @click="$emit('toggle')">
      <ChevronRight class="transition-transform" :class="expanded && 'rotate-90'" />
    </SidebarMenuAction>
    <SidebarMenuSub v-if="expanded">
      <SidebarMenuSubItem v-for="s in subPages" :key="s.view">
        <SidebarMenuSubButton as-child :is-active="ui.view === s.view && ui.scope === p.slug">
          <RouterLink :to="s.to" :aria-label="`${s.label} in ${p.name}, ${s.n}`">
            <span class="flex-1">{{ s.label }}</span><span class="text-xs text-muted-foreground tabular">{{ s.n }}</span>
          </RouterLink>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    </SidebarMenuSub>
  </SidebarMenuItem>
</template>
