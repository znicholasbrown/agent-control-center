<script setup lang="ts">
// Needs cleanup (the Goals tab) and a project page's problems: every problem
// grouped by cause, each group selectable as a whole for the selection bar.
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import RowGroup from "@/components/app/RowGroup.vue"
import GoalRow from "@/components/app/GoalRow.vue"
import SessionRow from "@/components/app/SessionRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { GROUP, fmtSize, plural } from "@/lib/format"
import { projectName, projects, sessions, goals } from "@/lib/store"
import { go, inProject, openProject, tokens, ui } from "@/lib/ui"
import { keepSession, keepGoal } from "@/lib/filters"
import { BUCKET_ICON, WAITING_ICON } from "@/lib/icons"
import { isWaiting } from "@/lib/sessions"
import type { Goal } from "@/lib/types"

// scope: limit to one project (the project page) instead of the page filter.
const props = defineProps<{ withSessions: boolean; scope?: string; hideEmpty?: boolean; hideClones?: boolean }>()
const inScope = (slug: string | null | undefined) => (props.scope ? slug === props.scope : inProject(slug))

const waiting = computed(() => props.withSessions
  ? sessions.value.filter((s) => !s.archived && isWaiting(s) && inScope(s.project) && keepSession(s))
  : [])

const groups = computed(() => {
  const by = new Map<string, Goal[]>()
  for (const t of goals.value) {
    if (!inScope(t.project) || !keepGoal(t)) continue
    const unknown = t.reasons.some((r) => r.code === "unknown-status")
    if (t.bucket !== "dangling" && !(props.withSessions && unknown)) continue
    const code = t.reasons[0]?.code ?? "other"
    by.set(code, [...(by.get(code) ?? []), t])
  }
  const order = Object.keys(GROUP)
  return [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
})

// The unused-clones note is not a row the query can filter, so hide it while a query beyond project: is on.
const filtering = computed(() => tokens.value.some((t) => t.key !== "project"))
const unusedClones = computed(() => projects.value.filter((p) => inScope(p.slug)).flatMap((p) => p.clones.filter((c) => c.flags.length)))
// When every unused clone belongs to one project, its page is the place to remove them.
const clonesProject = computed(() => {
  const owners = projects.value.filter((p) => inScope(p.slug) && p.clones.some((c) => c.flags.length)).map((p) => p.slug)
  return owners.length === 1 ? owners[0] : null
})
const unusedKb = computed(() => unusedClones.value.reduce((a, c) => a + (c.size_kb ?? 0), 0))

</script>

<template>
  <RowGroup v-if="waiting.length" title="Sessions waiting on you" :select-ids="waiting.map((s) => s.id)" :icon="WAITING_ICON" loud>
    <SessionRow v-for="s in waiting" :key="s.id" :session="s" />
  </RowGroup>

  <RowGroup v-for="[code, ts] in groups" :key="code" :title="GROUP[code] ?? 'Other'" :select-ids="ts.map((t) => t.id)" :icon="BUCKET_ICON.dangling">
    <GoalRow v-for="t in ts" :key="t.id" :goal="t" :group="code" :show-project="!ui.project && !scope" />
  </RowGroup>

  <section v-if="withSessions && !hideClones && unusedClones.length && !filtering" class="mt-6 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4">
    <div class="min-w-0 flex-1">
      <h2 class="text-sm font-semibold">Unused clones</h2>
      <p class="text-xs text-muted-foreground">
        {{ plural(unusedClones.length, "clone") }}<template v-if="unusedKb">, {{ fmtSize(unusedKb) }}</template>
      </p>
    </div>
    <Button variant="outline" size="sm" @click="clonesProject ? openProject(clonesProject) : go('projects')">
      {{ clonesProject ? `Show in ${projectName(clonesProject)}` : "Show in Projects" }}
    </Button>
  </section>

  <EmptyState v-if="!hideEmpty && !waiting.length && !groups.length && (!withSessions || hideClones || !unusedClones.length || filtering)"
    what="goals" :title="withSessions ? 'Nothing needs attention' : 'Nothing needs cleanup'" />
</template>
