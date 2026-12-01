<script setup lang="ts">
import { computed } from "vue"
import RowGroup from "@/components/app/RowGroup.vue"
import SessionRow from "@/components/app/SessionRow.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import { plural } from "@/lib/format"
import { sessions } from "@/lib/store"
import { inProject, matches } from "@/lib/ui"
import type { SessionState } from "@/lib/types"

const list = computed(() => sessions.value.filter((s) => inProject(s.project)
  && matches(s.id, s.cwd, s.first_prompt, s.last_prompt, s.worktree_id)))
const GROUPS: [string, SessionState[], string][] = [
  ["Live", ["needs-you", "waiting", "working", "idle"], ""],
  ["Lost", ["lost"], "These sessions stopped without a session-end event. A crash, a closed terminal, or a restart can cause this."],
  ["Ended in the last 3 days", ["ended"], ""],
]
const groups = computed(() => GROUPS.map(([title, states, note]) => ({ title, note, rows: list.value.filter((s) => states.includes(s.state)) }))
  .filter((g) => g.rows.length))
</script>

<template>
  <RowGroup v-for="g in groups" :key="g.title" :title="g.title" :note="`${plural(g.rows.length, 'session')}. ${g.note}`">
    <SessionRow v-for="s in g.rows" :key="s.id" :session="s" />
  </RowGroup>
  <EmptyState v-if="!groups.length" what="sessions" title="No sessions recorded"
    description="Sessions appear here after the session hook is installed. Run bin/link.sh once, then start a new agent session in this control center." />
</template>
