<script setup lang="ts">
// The header of one session, as on the Queue's card and on the session page:
// the project and goal line, then the state glyph, the title, and the worktree
// shapes, then the summary. The `actions` slot is the right side of the project
// line; the `mark` slot follows the title. The project links to its page and the
// goal to the goal page. With `drawer` (Queue), the project and goal are one
// button that emits open-goal, so the Queue stays on screen.
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { PanelRight } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ProjectIcon from "./ProjectIcon.vue"
import StateGlyph from "./StateGlyph.vue"
import WorktreeShapes from "./WorktreeShapes.vue"
import { plain } from "@/lib/format"
import { glyphOf } from "@/lib/last-seen"
import { goalById, projectName, projects } from "@/lib/store"
import { goalTo, projectTo } from "@/lib/ui"
import type { Session } from "@/lib/types"

/** A session just made has no snapshot row, so no state: it shows no glyph. */
type HeaderSession = Pick<Session, "id" | "project" | "title" | "goals" | "worktrees" | "last_at" | "terminal"> & { state?: Session["state"] }

const props = withDefaults(defineProps<{ session: HeaderSession; summary: string | null; heading?: "h1" | "h2"; drawer?: boolean }>(), { heading: "h2" })
const emit = defineEmits<{ "open-goal": [goal: string] }>()

const project = computed(() => {
  const slug = props.session.project
  return slug ? projects.value.find((p) => p.slug === slug) ?? { slug, name: slug, icon: null, color: null } : null
})
const goal = computed(() => props.session.goals[0] ?? null)
const goalTitle = computed(() => (goal.value ? plain(goalById.value.get(goal.value)?.title || goal.value.split("/").slice(1).join("/")) : null))
const glyph = computed(() => (props.session.state ? glyphOf({ ...props.session, state: props.session.state }) : null))
const linkClass = "rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
</script>

<template>
  <header class="shrink-0">
    <div class="flex h-12 items-center gap-3 border-b px-5 text-[13px]">
      <template v-if="project && goal">
        <Tooltip v-if="drawer">
          <TooltipTrigger as-child>
            <button type="button" class="flex min-w-0 items-center gap-2" :class="linkClass" @click="emit('open-goal', goal)">
              <ProjectIcon :project="project" />
              <span class="shrink-0 text-muted-foreground">{{ projectName(project.slug) }}</span>
              <span class="text-muted-foreground" aria-hidden="true">/</span>
              <span class="truncate">{{ goalTitle }}</span>
              <PanelRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent class="flex max-w-[min(42rem,90vw)] flex-col items-start [overflow-wrap:anywhere]">
            <span>{{ goalTitle }}</span>
            <span class="text-muted-foreground">Goal details</span>
          </TooltipContent>
        </Tooltip>
        <span v-else class="flex min-w-0 items-center gap-2">
          <RouterLink :to="projectTo(project.slug)" class="flex shrink-0 items-center gap-2 text-muted-foreground max-sm:min-w-0 max-sm:shrink" :class="linkClass">
            <ProjectIcon :project="project" /><span class="truncate">{{ projectName(project.slug) }}</span>
          </RouterLink>
          <span class="text-muted-foreground" aria-hidden="true">/</span>
          <Tooltip>
            <TooltipTrigger as-child>
              <RouterLink :to="goalTo({ id: goal, project: goal.split('/')[0] })" class="truncate" :class="linkClass">{{ goalTitle }}</RouterLink>
            </TooltipTrigger>
            <TooltipContent class="max-w-[min(42rem,90vw)] [overflow-wrap:anywhere]">{{ goalTitle }}</TooltipContent>
          </Tooltip>
        </span>
      </template>
      <span v-else-if="project && drawer" class="flex min-w-0 items-center gap-2">
        <ProjectIcon :project="project" />
        <span class="truncate text-muted-foreground">{{ projectName(project.slug) }}</span>
      </span>
      <RouterLink v-else-if="project" :to="projectTo(project.slug)" class="flex min-w-0 items-center gap-2 text-muted-foreground" :class="linkClass">
        <ProjectIcon :project="project" />
        <span class="truncate">{{ projectName(project.slug) }}</span>
      </RouterLink>
      <div class="ml-auto flex shrink-0 items-center gap-2"><slot name="actions" /></div>
    </div>
    <div class="border-b px-5 py-3">
      <div class="flex items-center gap-2.5">
        <StateGlyph v-if="glyph" :glyph="glyph" />
        <component :is="heading" class="min-w-0 truncate text-[19px] font-semibold tracking-tight">{{ session.title }}</component>
        <slot name="mark" />
        <WorktreeShapes class="ml-auto" :ids="session.worktrees ?? []" :max="8" />
      </div>
      <p v-if="summary" class="mt-0.5 truncate pl-6 text-sm text-muted-foreground">{{ summary }}</p>
    </div>
  </header>
</template>
