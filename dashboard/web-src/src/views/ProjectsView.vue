<script setup lang="ts">
// Projects in sections by status: Active, then Paused. Each section folds
// (the choice is kept) and shows its size on disk at the right. Finished
// projects live in the sidebar's Archived projects group; here they show
// only when the filter asks for them (is:finished, or a name that matches).
// Status changes and Finish project live in each card's ⋯ menu.
import { computed, ref, watch } from "vue"
import { ChevronRight, HardDrive } from "@lucide/vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import IconTip from "@/components/app/IconTip.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import ProjectCard from "@/components/app/ProjectCard.vue"
import { fmtSize, plural } from "@/lib/format"
import { STATUS_ICON } from "@/lib/icons"
import { projects } from "@/lib/store"
import { ui } from "@/lib/ui"
import { keepProject } from "@/lib/filters"
import type { Project } from "@/lib/types"

const visible = computed(() => projects.value.filter(keepProject))
const byName = (a: Project, b: Project) => a.name.localeCompare(b.name)
const SECTIONS = [
  { status: "active", title: "Active", icon: STATUS_ICON.active },
  { status: "paused", title: "Paused", icon: STATUS_ICON.paused },
  { status: "done", title: "Finished", icon: STATUS_ICON.finished },
] as const
const sections = computed(() => SECTIONS.map((s) => {
  const list = visible.value.filter((p) => p.status === s.status).sort(byName)
  const kb = list.reduce((a, p) => a + (p.size_kb ?? 0), 0)
  const unused = list.flatMap((p) => p.clones.filter((c) => c.flags.length))
  const unusedKb = unused.reduce((a, c) => a + (c.size_kb ?? 0), 0)
  const sized = list.every((p) => p.size_kb != null || !p.clones.length)
  const size = sized && list.length ? fmtSize(kb) : null
  const sizeLabel = sized
    ? `${fmtSize(kb)} on disk` + (unused.length ? `, ${fmtSize(unusedKb)} of it in ${plural(unused.length, "unused clone")}` : "")
    : "Size on disk not measured yet"
  return { ...s, list, size, sizeLabel }
// Active and Paused always show, so each status keeps its place; Finished
// projects only while filtering, since the sidebar lists them otherwise.
}).filter((s) => (s.status === "done" ? s.list.length > 0 && !!ui.query.trim() : s.list.length > 0 || !ui.query.trim())))

// Open or folded, per section, kept across visits.
const KEY = "acc.projectSections"
const folded = ref<Record<string, boolean>>(JSON.parse(localStorage.getItem(KEY) ?? "{}"))
watch(folded, (v) => localStorage.setItem(KEY, JSON.stringify(v)), { deep: true })
</script>

<template>
  <!-- Generous space between sections, so each status reads as its own block. -->
  <Collapsible v-for="(s, i) in sections" :key="s.status" :open="!folded[s.status]" :class="i ? 'mt-14' : 'mt-6'"
    @update:open="(o: boolean) => (folded[s.status] = !o)">
    <div class="mb-4 flex items-center gap-3 border-b pb-2.5">
      <CollapsibleTrigger class="flex items-center gap-2 rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight class="size-4 text-muted-foreground transition-transform" :class="!folded[s.status] && 'rotate-90'" aria-hidden="true" />
        <component :is="s.icon" class="size-4 text-muted-foreground" aria-hidden="true" />{{ s.title }}
      </CollapsibleTrigger>
      <IconTip v-if="s.size" :icon="HardDrive" :label="s.sizeLabel" class="ml-auto text-sm text-muted-foreground tabular">{{ s.size }}</IconTip>
    </div>
    <CollapsibleContent>
      <!-- Masonry: CSS columns, so each card keeps its own height and the next card
           fills the gap below it. Cards read top to bottom, then the next column. -->
      <p v-if="!s.list.length" class="text-sm text-muted-foreground">No {{ s.title.toLowerCase() }} projects.</p>
      <div v-else class="columns-1 gap-6 @5xl:columns-2 @[110rem]:columns-3">
        <ProjectCard v-for="p in s.list" :key="p.slug" :project="p" class="mb-6 break-inside-avoid" />
      </div>
    </CollapsibleContent>
  </Collapsible>
  <EmptyState v-if="!sections.length" what="projects" title="No projects" />
</template>
