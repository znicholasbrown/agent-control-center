// The subagents of one session, from each of its harness sessions that started
// any (GET /api/session/subagents). Read again when such a session's row moves.
import { computed, ref, watch, type Ref } from "vue"
import { fetchSubagents } from "./session-api"
import { harnessSessions } from "./store"
import type { SubagentRow } from "./subagents"

export function useSubagents(chatId: Ref<string>) {
  const sources = computed(() => harnessSessions.value.filter((r) => r.chat_id === chatId.value && r.subagents))
  const records = ref<SubagentRow[]>([])
  const loading = ref(true)
  const error = ref<string | null>(null)
  let seq = 0
  watch(() => sources.value.map((r) => `${r.id}:${r.subagents}:${r.state}:${r.last_item_at}`).join("|"), async () => {
    const n = ++seq
    try {
      const all = await Promise.all(sources.value.map(async (r) => (await fetchSubagents(r.id)).subagents.map((s) => ({ ...s, harness: r.id }))))
      if (n !== seq) return
      records.value = all.flat()
      error.value = null
    } catch (e) {
      if (n === seq) error.value = (e as Error).message
    }
    if (n === seq) loading.value = false
  }, { immediate: true })
  return { records, loading, error }
}
