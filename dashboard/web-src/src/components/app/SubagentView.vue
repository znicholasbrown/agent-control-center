<script setup lang="ts">
// One subagent's result in the session panel: its name, then the full result
// text (GET /api/session/subagent).
import { ref } from "vue"
import { fetchSubagent } from "@/lib/session-api"

const props = defineProps<{ harness: string; id: string; name: string }>()
const result = ref<string | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
fetchSubagent(props.harness, props.id)
  .then((r) => { result.value = r.result })
  .catch((e: Error) => { loadError.value = e.message })
  .finally(() => { loading.value = false })
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <h2 class="shrink-0 truncate border-b px-4 py-3 text-sm font-medium">{{ name }}</h2>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="loading" class="p-4 text-sm text-muted-foreground">Loading…</p>
      <p v-else-if="loadError" role="alert" class="p-4 text-sm text-destructive">{{ loadError }}</p>
      <pre v-else class="px-4 py-4 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ result }}</pre>
    </div>
  </div>
</template>
