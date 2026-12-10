<script setup lang="ts">
import { computed, type Component } from "vue"
import { SESSION_ICON } from "@/lib/icons"
import RowGroup from "@/components/app/RowGroup.vue"
import SessionRow from "@/components/app/SessionRow.vue"
import SessionCard from "@/components/app/SessionCard.vue"
import WorkingRing from "@/components/app/WorkingRing.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { sessions } from "@/lib/store"
import { keepSession } from "@/lib/filters"
import type { Session, SessionState } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { removeSessions } from "@/lib/actions"

const list = computed(() => sessions.value.filter(keepSession))
// Grouped by state, so the rows need not say it; only Waiting on you is loud.
// Lost and ended sessions will not run again, so their groups offer to remove them all.
const GROUPS: [string, SessionState[], Component, boolean][] = [
  ["Waiting on you", ["needs-you", "waiting"], SESSION_ICON.waiting, true],
  ["Working", ["working"], WorkingRing, false],
  ["Idle", ["idle"], SESSION_ICON.idle, false],
  ["Lost", ["lost"], SESSION_ICON.lost, false],
  ["Ended in the last 3 days", ["ended"], SESSION_ICON.ended, false],
]
const groups = computed(() => GROUPS.map(([title, states, icon, loud]) => ({ title, icon, loud, rows: list.value.filter((s) => states.includes(s.state)), cards: states.includes("waiting") || states.includes("working"), stale: states.includes("lost") || states.includes("ended") }))
  .filter((g) => g.rows.length))
</script>

<template>
  <RowGroup v-for="g in groups" :key="g.title" :title="g.title" :icon="g.icon" :loud="g.loud" :cards="g.cards">
    <template v-if="g.stale" #action>
      <Button variant="ghost" size="sm" @click="removeSessions(g.rows as Session[])">Remove all</Button>
    </template>
    <template v-if="g.cards"><SessionCard v-for="s in g.rows" :key="s.id" :session="s" /></template>
    <template v-else><SessionRow v-for="s in g.rows" :key="s.id" :session="s" /></template>
  </RowGroup>
  <EmptyState v-if="!groups.length" what="sessions" title="No sessions recorded"
    description="Run bin/link.sh to record sessions." />
</template>
