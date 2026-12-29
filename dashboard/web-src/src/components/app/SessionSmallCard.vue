<script setup lang="ts">
// One session as a small card (spec 8.1): the glyph, the title, the working
// time, the short summary, the worktree shapes, and the last message time.
// A click anywhere opens the session. The button lies under the content, so
// the glyph, the shapes, and the marks keep their tooltips above it.
// With showProject, a first line names the session's project. The `time` slot
// replaces the last message time.
import { computed } from "vue"
import { CircleAlert, PanelTop } from "@lucide/vue"
import IconTip from "./IconTip.vue"
import ProjectIcon from "./ProjectIcon.vue"
import StateGlyph from "./StateGlyph.vue"
import WorktreeShapes from "./WorktreeShapes.vue"
import { ago, since } from "@/lib/format"
import { glyphOf } from "@/lib/last-seen"
import { cardStuckMinutes, newestSummary } from "@/lib/queue"
import { GLYPH_LABEL } from "@/lib/session-state"
import { harnessSessions, now, projectName, projects } from "@/lib/store"
import type { Session } from "@/lib/types"

const props = defineProps<{ session: Session; marked?: boolean; showProject?: boolean }>()
const emit = defineEmits<{ open: [] }>()

/** The project line; none for a session outside every project. */
const project = computed(() => {
  const slug = props.showProject ? props.session.project : null
  if (!slug) return null
  return { name: projectName(slug), look: projects.value.find((p) => p.slug === slug) ?? { slug, icon: null, color: null } }
})

const rows = computed(() => harnessSessions.value.filter((s) => s.chat_id === props.session.id))
const summary = computed(() => {
  const s = newestSummary(rows.value)
  return s?.needs_you ?? s?.doing ?? null
})
const glyph = computed(() => (props.session.archived ? "archived" : glyphOf(props.session)))
// The store's clock ticks every 30 s: reading it keeps the three times current.
const stuck = computed(() => cardStuckMinutes(props.session, now.value))
// Since the start of the newest turn that runs now; none when no record has it.
const working = computed(() => {
  if (!now.value || props.session.state !== "working") return null
  const starts = rows.value.flatMap((r) => (r.state === "working" && r.turn_started ? [r.turn_started] : []))
  const start = starts.sort((a, b) => Date.parse(b) - Date.parse(a))[0]
  return start ? since(start) : null
})
const last = computed(() => (now.value ? ago(props.session.last_at) : ""))
</script>

<template>
  <article class="relative flex h-39 min-w-0 cursor-pointer flex-col rounded-xl border bg-background p-3.5 shadow-sm hover:shadow-md"
    :class="stuck !== null && 'border-destructive'" @click="emit('open')">
    <button type="button" class="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :aria-label="`${session.title}, ${GLYPH_LABEL[glyph]}`" />
    <div v-if="project" class="mb-1 flex h-4 items-center gap-1.5 text-xs text-muted-foreground">
      <ProjectIcon :project="project.look" />
      <span class="min-w-0 truncate">{{ project.name }}</span>
    </div>
    <div class="flex h-5 items-center gap-2">
      <StateGlyph class="relative" :glyph="glyph" :focusable="false" />
      <h3 class="min-w-0 flex-1 truncate text-sm font-semibold">{{ session.title }}</h3>
      <IconTip v-if="marked" :icon="PanelTop" label="Open in a tab" class="relative shrink-0 text-muted-foreground" />
      <span v-if="working" class="shrink-0 text-xs font-medium text-state-active-foreground tabular-nums">{{ working }}</span>
    </div>
    <p v-if="summary" class="mt-1.5 line-clamp-3 text-[13px] leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{{ summary }}</p>
    <div class="mt-auto flex h-4 items-center gap-2">
      <WorktreeShapes class="relative" :ids="session.worktrees ?? []" :max="8" />
      <slot name="time">
      <IconTip v-if="stuck !== null" :icon="CircleAlert" :label="`No update for ${stuck} min`" :name="`${last}, No update for ${stuck} min`"
        class="relative ml-auto shrink-0 text-xs font-medium text-destructive tabular-nums">{{ last }}</IconTip>
      <span v-else class="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{{ last }}</span>
      </slot>
    </div>
  </article>
</template>
