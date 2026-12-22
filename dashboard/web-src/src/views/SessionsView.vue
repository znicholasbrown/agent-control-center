<script setup lang="ts">
// Every session in one list, grouped by state, the archived ones last. Only
// Waiting on you is loud. Each group but Working can be archived at once, and
// the selection bar archives any set of rows. Ended and Archived grow with
// time, so they start with their newest rows.
import { computed, ref, type Component } from "vue"
import { Button } from "@/components/ui/button"
import EmptyState from "@/components/app/EmptyState.vue"
import RowGroup from "@/components/app/RowGroup.vue"
import SessionRow from "@/components/app/SessionRow.vue"
import ShowMoreRow from "@/components/app/ShowMoreRow.vue"
import WorkingRing from "@/components/app/WorkingRing.vue"
import { keepSession } from "@/lib/filters"
import { ACTION_ICON, SESSION_ICON } from "@/lib/icons"
import { archive } from "@/lib/session-tabs"
import { sessions } from "@/lib/store"
import type { Session, SessionState } from "@/lib/types"

const SHOWN = 10
const list = computed(() => sessions.value.filter(keepSession))
const is = (...states: SessionState[]) => (s: Session) => !s.archived && states.includes(s.state)
interface Group { title: string; icon: Component; has: (s: Session) => boolean; loud?: boolean; archive?: boolean; long?: boolean }
const GROUPS: Group[] = [
  { title: "Waiting on you", icon: SESSION_ICON.waiting, has: is("needs-you", "waiting"), loud: true, archive: true },
  { title: "Working", icon: WorkingRing, has: is("working") },
  { title: "Idle", icon: SESSION_ICON.idle, has: is("idle"), archive: true },
  { title: "Lost", icon: SESSION_ICON.lost, has: is("lost"), archive: true },
  { title: "Ended", icon: SESSION_ICON.ended, has: is("ended"), archive: true, long: true },
  { title: "Archived", icon: ACTION_ICON.archive, has: (s) => s.archived, long: true },
]
const opened = ref(new Set<string>())
function toggle(title: string) {
  const o = new Set(opened.value)
  if (!o.delete(title)) o.add(title)
  opened.value = o
}
const groups = computed(() => GROUPS.map((g) => {
  const all = list.value.filter(g.has)
  const folds = !!g.long && all.length > SHOWN + 1
  return { ...g, all, folds, rows: folds && !opened.value.has(g.title) ? all.slice(0, SHOWN) : all }
}).filter((g) => g.all.length))
</script>

<template>
  <RowGroup v-for="g in groups" :key="g.title" :title="g.title" :icon="g.icon" :loud="g.loud" :select-ids="g.rows.map((s) => s.id)">
    <template v-if="g.archive" #action>
      <Button variant="ghost" size="sm" :aria-label="`Archive all: ${g.title}`" @click="archive(g.all.map((s) => s.id))"><component :is="ACTION_ICON.archive" aria-hidden="true" />Archive all</Button>
    </template>
    <SessionRow v-for="s in g.rows" :key="s.id" :session="s" />
    <ShowMoreRow v-if="g.folds" :hidden="g.all.length - SHOWN" :open="opened.has(g.title)" @toggle="toggle(g.title)" />
  </RowGroup>
  <EmptyState v-if="!groups.length" what="sessions" title="No sessions yet" description="Start one with New session." />
</template>
