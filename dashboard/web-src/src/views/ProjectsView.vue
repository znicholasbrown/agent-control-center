<script setup lang="ts">
// One card per project. Status is a badge; status changes and Finish project
// live in the card's ⋯ menu, so the page does not repeat controls 15 times.
// Finished projects have their own tab.
import { computed, ref } from "vue"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardAction } from "@/components/ui/card"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import RowMenu, { type MenuItem } from "@/components/app/RowMenu.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { ago, fmtSize, plural } from "@/lib/format"
import { projects } from "@/lib/store"
import { go, matches, ui } from "@/lib/ui"
import { finishProject, removeClone, setProjectStatus } from "@/lib/actions"
import type { Project } from "@/lib/types"

const tab = ref<"open" | "finished">("open")
const visible = computed(() => projects.value.filter((p) => (!ui.project || p.slug === ui.project)
  && matches(p.slug, p.name, p.clones.map((c) => c.repo).join(" "))))
const open = computed(() => visible.value.filter((p) => p.status !== "done")
  .sort((a, b) => (a.status === "paused" ? 1 : 0) - (b.status === "paused" ? 1 : 0) || a.name.localeCompare(b.name)))
const finished = computed(() => visible.value.filter((p) => p.status === "done").sort((a, b) => a.name.localeCompare(b.name)))
const shown = computed(() => (tab.value === "open" ? open.value : finished.value))

const totalKb = computed(() => visible.value.reduce((a, p) => a + (p.size_kb ?? 0), 0))
const sized = computed(() => visible.value.every((p) => p.size_kb != null || !p.clones.length))
const unused = computed(() => visible.value.flatMap((p) => p.clones.filter((c) => c.flags.length)))
const unusedKb = computed(() => unused.value.reduce((a, c) => a + (c.size_kb ?? 0), 0))

const STATUS_LABEL: Record<string, string> = { active: "Active", paused: "Paused", done: "Finished" }

// Only the counts that are not zero.
function summary(p: Project) {
  const t = p.tasks
  const parts = [[t.inflight, "active"], [t.paused, "paused"], [t.dangling, "need cleanup"], [t.archived, "finished"]]
    .filter(([n]) => n).map(([n, w]) => `${n} ${w}`)
  const tasks = parts.length ? `Tasks: ${parts.join(", ")}.` : "No tasks."
  return p.size_kb != null && p.clones.length ? `${tasks} ${fmtSize(p.size_kb)} on disk.` : tasks
}

function menu(p: Project): MenuItem[] {
  const items: MenuItem[] = [{ label: "Show this project's tasks", run: () => { ui.project = p.slug; go("attention") } }]
  if (p.status !== "active") items.push({ label: "Set to active", run: () => setProjectStatus(p.slug, "active"), separatorBefore: true })
  if (p.status !== "paused") items.push({ label: "Set to paused", run: () => setProjectStatus(p.slug, "paused"), separatorBefore: p.status === "active" })
  if (p.status !== "done") items.push({ label: "Set to finished (keep code)", run: () => setProjectStatus(p.slug, "done") })
  if (p.code_exists || p.status !== "done") items.push({ label: "Finish project…", run: () => finishProject(p.slug), danger: true, separatorBefore: true })
  return items
}
</script>

<template>
  <div class="mt-2 flex flex-wrap items-center gap-3">
    <p class="max-w-prose text-sm">
      <template v-if="sized">Code on disk: {{ fmtSize(totalKb) }}.</template>
      <template v-else>Disk sizes appear after the first GitHub check.</template>{{ " " }}
      <template v-if="unused.length">
        {{ plural(unused.length, "clone") }} {{ unused.length === 1 ? "is" : "are" }} not used<template v-if="sized"> ({{ fmtSize(unusedKb) }})</template>.
        <span class="text-muted-foreground">You can remove a clone when it has no unpushed work. To get it back, clone the repo again.</span>
      </template>
    </p>
    <Tabs v-model="tab" class="ml-auto">
      <TabsList>
        <TabsTrigger value="open">Active and paused ({{ open.length }})</TabsTrigger>
        <TabsTrigger value="finished">Finished ({{ finished.length }})</TabsTrigger>
      </TabsList>
    </Tabs>
  </div>

  <div class="mt-4 grid grid-cols-1 gap-4 @5xl:grid-cols-2">
    <Card v-for="p in shown" :key="p.slug" class="gap-3 py-4">
      <CardHeader class="px-4">
        <CardTitle class="flex items-center gap-2 text-base">
          {{ p.name }}
          <Badge v-if="p.status !== 'active'" variant="outline">{{ STATUS_LABEL[p.status] ?? p.status }}</Badge>
        </CardTitle>
        <CardDescription class="text-xs">{{ summary(p) }}</CardDescription>
        <CardAction><RowMenu :items="menu(p)" :label="`Actions for ${p.name}`" :heading="p.name" /></CardAction>
      </CardHeader>
      <CardContent class="px-4">
        <ul v-if="p.flags.length" class="mb-2 flex flex-col gap-0.5 text-xs text-state-cleanup-foreground">
          <li v-for="f in p.flags" :key="f.code">{{ f.text }}</li>
        </ul>
        <ul v-if="p.clones.length" class="divide-y rounded-md border">
          <li v-for="c in p.clones" :key="c.repo" class="flex items-center gap-3 px-3 py-2">
            <span class="min-w-0 flex-1">
              <span class="block break-all text-sm font-medium">{{ c.repo }}</span>
              <span class="block text-xs text-muted-foreground">
                <span v-if="c.flags.length" class="font-medium text-state-paused-foreground" :title="c.flags[0].text">Not used. </span>
                {{ plural(c.worktrees, "worktree") }}, {{ plural(c.open_tasks, "open task") }}<template v-if="c.last_activity">, active {{ ago(c.last_activity) }}</template>
              </span>
            </span>
            <span class="text-xs text-muted-foreground tabular">{{ fmtSize(c.size_kb) }}</span>
            <Button v-if="c.flags.length && !c.worktrees" variant="outline" size="sm" @click="removeClone(p.slug, c.repo)">Remove…</Button>
          </li>
        </ul>
        <p v-else class="text-xs text-muted-foreground">No code on disk.</p>
      </CardContent>
    </Card>
  </div>
  <EmptyState v-if="!shown.length" what="projects" :title="tab === 'open' ? 'No active or paused projects' : 'No finished projects'" />
</template>
