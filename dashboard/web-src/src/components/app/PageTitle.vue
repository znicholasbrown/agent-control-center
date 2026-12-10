<script setup lang="ts">
// The page heading, with the page's sidebar icon. On a project's pages it
// starts with the project's icon,
// which opens the icon and color picker. A project's own Tasks, Worktrees,
// and Sessions pages show a breadcrumb: the project (a link to its page),
// then the page.
import RefBadge from "@/components/app/RefBadge.vue"
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { ChevronRight } from "@lucide/vue"
import IconPicker from "./IconPicker.vue"
import ProjectIcon from "./ProjectIcon.vue"
import { projectName, projects } from "@/lib/store"
import { VIEW_TITLE, pageTaskId, projectTo, tasksTo, ui } from "@/lib/ui"
import { STATUS_ICON, VIEW_ICON } from "@/lib/icons"

const slug = computed(() => ui.scope)
const project = computed(() => projects.value.find((p) => p.slug === slug.value))
</script>

<template>
  <h1 class="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight">
    <template v-if="slug">
      <IconPicker v-if="project" :project="project">
        <button type="button" :aria-label="`Change the icon and color of ${project.name}`"
          class="grid size-8 shrink-0 place-items-center rounded-lg border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <ProjectIcon :project="project" />
        </button>
      </IconPicker>
      <template v-if="ui.view === 'project'">
        <span class="truncate">{{ projectName(slug) }}</span>
        <!-- A finished or paused project says so in its title. -->
        <span v-if="project && project.status !== 'active'" class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium text-muted-foreground">
          <component :is="STATUS_ICON[project.status === 'done' ? 'finished' : project.status]" class="size-4" aria-hidden="true" />{{ project.status === "done" ? "Finished" : "Paused" }}
        </span>
      </template>
      <template v-else>
        <RouterLink :to="projectTo(slug)" class="truncate rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">{{ projectName(slug) }}</RouterLink>
        <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <template v-if="ui.view === 'task'">
          <RouterLink :to="tasksTo('active', slug)" class="flex shrink-0 items-center gap-2 rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <component :is="VIEW_ICON.tasks" class="size-5" aria-hidden="true" />Tasks
          </RouterLink>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <RefBadge size="lg" aria-current="page">{{ pageTaskId?.split("/").slice(1).join("/") }}</RefBadge>
        </template>
        <span v-else class="flex min-w-0 items-center gap-2" aria-current="page">
          <component :is="VIEW_ICON[ui.view]" class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" /><span class="truncate">{{ VIEW_TITLE[ui.view] }}</span>
        </span>
      </template>
    </template>
    <template v-else>
      <component :is="VIEW_ICON[ui.view]" v-if="VIEW_ICON[ui.view]" class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="truncate">{{ VIEW_TITLE[ui.view] }}</span>
    </template>
  </h1>
</template>
