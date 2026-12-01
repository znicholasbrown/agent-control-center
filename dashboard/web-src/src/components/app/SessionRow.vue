<script setup lang="ts">
import { computed } from "vue"
import ListRow from "./ListRow.vue"
import RowMenu from "./RowMenu.vue"
import StateDot from "./StateDot.vue"
import { SESSION, ago, plural, typed } from "@/lib/format"
import { open } from "@/lib/ui"
import { copy } from "@/lib/actions"
import type { Session } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const s = computed(() => props.session)
const waiting = computed(() => s.value.state === "waiting" || s.value.state === "needs-you")
// For a session that waits on you, the last thing you asked is the useful title.
const title = computed(() =>
  (waiting.value && (s.value.notification || typed(s.value.last_prompt))) || typed(s.value.first_prompt) || typed(s.value.last_prompt) || "No prompt yet")
const where = computed(() => s.value.worktree_id || (s.value.project ? `projects/${s.value.project}` : s.value.cwd))
</script>

<template>
  <ListRow :rail="SESSION[s.state].mark" :title="title" kind="session" :id="s.id">
    <template #meta>
      <StateDot :mark="SESSION[s.state].mark" :label="SESSION[s.state].label" />
      <span class="truncate font-mono text-[0.8rem] text-foreground/75">{{ where }}</span>
      <span>{{ plural(s.turns || 0, "turn") }}</span>
      <span v-if="s.compactions">{{ plural(s.compactions, "compaction") }}</span>
      <span class="tabular">{{ ago(s.last_activity) }}</span>
    </template>
    <template #menu>
      <RowMenu :label="`More actions for session ${s.id.slice(0, 8)}`" :items="[
        { label: 'Open details', run: () => open('session', s.id) },
        { label: 'Copy resume command', run: () => copy(s.resume) },
      ]" />
    </template>
  </ListRow>
</template>
