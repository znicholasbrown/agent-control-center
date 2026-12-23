<script setup lang="ts">
// One subagent's result in the session panel (board FA2b): its name, state,
// duration, and date, then the full result text (GET /api/session/subagent).
// It reads again when the harness session's row moves, so a running one fills in.
import { computed, ref, watch } from "vue"
import { Bot } from "@lucide/vue"
import IconTip from "./IconTip.vue"
import StateGlyph from "./StateGlyph.vue"
import { renderMarkdown } from "@/lib/markdown"
import { fetchSubagent } from "@/lib/session-api"
import { harnessSessions, now } from "@/lib/store"
import { SUBAGENT_STATE, duration, shortDate, subagentGlyph } from "@/lib/subagents"
import type { SubagentRecord } from "@/lib/types"

const props = defineProps<{ harness: string; id: string; name: string }>()
const record = ref<SubagentRecord | null>(null)
const result = ref<string | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
const row = computed(() => harnessSessions.value.find((r) => r.id === props.harness))
watch(() => `${row.value?.state}:${row.value?.last_item_at}`, () => {
  fetchSubagent(props.harness, props.id)
    .then((r) => { record.value = r.record; result.value = r.result; loadError.value = null })
    .catch((e: Error) => { loadError.value = e.message })
    .finally(() => { loading.value = false })
}, { immediate: true })
const took = computed(() => {
  const r = record.value
  if (!r) return ""
  return r.ended_at ? duration(r.started_at, r.ended_at) : r.state === "running" && now.value ? duration(r.started_at, Date.now()) : ""
})
const html = computed(() => (result.value ? renderMarkdown(result.value).html : ""))
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex shrink-0 items-center gap-2 border-b px-4 py-3 text-sm">
      <IconTip :icon="Bot" label="Subagent" icon-class="size-4" class="shrink-0" />
      <h2 class="min-w-0 flex-1 truncate font-medium">{{ name }}</h2>
      <template v-if="record">
        <StateGlyph :glyph="subagentGlyph(record.state)" :label="SUBAGENT_STATE[record.state]" />
        <span class="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{{ took }}</span>
        <span class="shrink-0 text-xs whitespace-nowrap text-muted-foreground">{{ shortDate(record.started_at) }}</span>
      </template>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="loading" class="p-4 text-sm text-muted-foreground">Loading…</p>
      <p v-else-if="loadError" role="alert" class="p-4 text-sm text-destructive">{{ loadError }}</p>
      <div v-else-if="html" class="prose-goal p-4 text-sm [overflow-wrap:anywhere]" v-html="html" />
    </div>
  </div>
</template>
