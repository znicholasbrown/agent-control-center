<script setup lang="ts">
// The session panel's Subagents tab (board FA2): the subagents grouped under
// the turn that started them, newest turn first. A group folds. Each row has
// the name, the first line of the result, the state glyph, and the duration;
// selecting it opens the full result as a panel tab.
import { computed, ref, toRef } from "vue"
import { Bot, ChevronDown, ChevronRight, User } from "@lucide/vue"
import IconTip from "./IconTip.vue"
import StateGlyph from "./StateGlyph.vue"
import { plural } from "@/lib/format"
import { showTab } from "@/lib/open-files"
import { now } from "@/lib/store"
import { SUBAGENT_STATE, duration, shortDate, subagentGlyph, subagentGroups, type SubagentRow } from "@/lib/subagents"
import { useSubagents } from "@/lib/use-subagents"
import { turnLine, useTurns } from "@/lib/use-turns"
import type { SessionLogs } from "@/lib/types"

const props = defineProps<{ log: SessionLogs }>()
const chatId = computed(() => props.log.chat.chat_id)
const { records, loading, error } = useSubagents(chatId)
const turns = useTurns(toRef(props, "log"))
// Codex keeps no subagent records, so its turns start none.
const groups = computed(() => subagentGroups(records.value, turns.value.filter((t) => t.harness !== "codex")))
const lines = computed(() => new Map(turns.value.map((t) => [t.key, turnLine(t)])))

const closed = ref(new Set<string>())
function toggle(turn: string) {
  const s = new Set(closed.value)
  if (!s.delete(turn)) s.add(turn)
  closed.value = s
}
const nameOf = (r: SubagentRow) => r.description ?? r.type ?? "Subagent"
const took = (r: SubagentRow) => (r.ended_at ? duration(r.started_at, r.ended_at) : r.state === "running" && now.value ? duration(r.started_at, Date.now()) : "")
const openResult = (r: SubagentRow) => showTab(chatId.value, { subagent: r.id, harness: r.harness, name: nameOf(r) })
</script>

<template>
  <div class="flex flex-col gap-2 p-2 text-sm">
    <p v-if="error" role="alert" class="p-2 text-destructive">{{ error }}</p>
    <p v-else-if="!loading && !groups.length" class="p-2 text-muted-foreground">No subagents</p>
    <section v-for="g in groups" :key="g.turn">
      <button type="button" :aria-expanded="!closed.has(g.turn)" class="flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
        @click="toggle(g.turn)">
        <component :is="closed.has(g.turn) ? ChevronRight : ChevronDown" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <IconTip v-if="lines.get(g.turn)" :icon="User" label="You" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate font-medium">{{ lines.get(g.turn) }}</span>
        <span class="shrink-0 text-xs text-muted-foreground">{{ shortDate(g.at) }}</span>
        <IconTip :icon="Bot" :label="plural(g.rows.length, 'subagent')" :focusable="false" icon-class="size-3.5" class="shrink-0 text-xs text-muted-foreground tabular-nums">{{ g.rows.length }}</IconTip>
      </button>
      <ul v-if="!closed.has(g.turn)">
        <li v-for="r in g.rows" :key="`${r.harness}:${r.id}`">
          <button type="button" class="flex w-full min-w-0 items-center gap-2 rounded-md py-1.5 pr-2 pl-7 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            @click="openResult(r)">
            <IconTip :icon="Bot" label="Subagent" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ nameOf(r) }}</span>
              <span v-if="r.first_line" class="block truncate text-xs text-muted-foreground">{{ r.first_line }}</span>
            </span>
            <StateGlyph :glyph="subagentGlyph(r.state)" :label="SUBAGENT_STATE[r.state]" :focusable="false" />
            <span class="w-20 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">{{ took(r) }}</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
