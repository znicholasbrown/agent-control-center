<script setup lang="ts">
// The chat panel's Files tab: a search over the chat's worktrees and project
// docs, then the files the chat's agents read or edited (newest first), the
// attached tasks' handoffs and the project's notes, and the attached tasks'
// worktrees (open one to list its files). A click opens the file in a tab.
// The lists are fetched when the tab opens and again when the chat changes.
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { ChevronDown, ChevronRight, Eye, FilePen, Search } from "@lucide/vue"
import { Input } from "@/components/ui/input"
import IconTip from "./IconTip.vue"
import { ago, plural } from "@/lib/format"
import { agentLabel } from "@/lib/chat"
import { fetchChatFiles, searchChatFiles } from "@/lib/chats"
import { fileName, folderOf } from "@/lib/files"
import type { ChatFiles, ChatLog } from "@/lib/types"

const props = defineProps<{ log: ChatLog }>()
const emit = defineEmits<{ open: [path: string] }>()
const chatId = computed(() => props.log.chat.chat_id)
const prefix = computed(() => `projects/${props.log.chat.project}/`)
/** The folder part shown under a file name: relative to the project. */
const folder = (p: string) => {
  const f = folderOf(p)
  return f.startsWith(prefix.value) ? f.slice(prefix.value.length) : f + "/" === prefix.value ? "" : f
}

const files = ref<ChatFiles | null>(null)
const loadError = ref<string | null>(null)
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  try {
    const f = await fetchChatFiles(chatId.value)
    if (seq !== loadSeq) return
    files.value = f
    loadError.value = null
  } catch (e) {
    if (seq === loadSeq) loadError.value = (e as Error).message
  }
}
watch(() => props.log, () => { void load() }, { immediate: true })

// The search: 200 ms after the last key.
const query = ref("")
const results = ref<string[] | null>(null)
const searchError = ref<string | null>(null)
let timer: number | undefined
let searchSeq = 0
watch(query, (q) => {
  window.clearTimeout(timer)
  const want = q.trim()
  if (!want) { results.value = null; searchError.value = null; return }
  timer = window.setTimeout(async () => {
    const seq = ++searchSeq
    try {
      const r = await searchChatFiles(chatId.value, want)
      if (seq === searchSeq) { results.value = r; searchError.value = null }
    } catch (e) {
      if (seq === searchSeq) searchError.value = (e as Error).message
    }
  }, 200)
})
onBeforeUnmount(() => window.clearTimeout(timer))

// A worktree's files: the search with no query lists every file (at most 50
// paths, docs first); the ones under the worktree's path are its files.
const SEARCH_MAX = 50
const expanded = ref(new Map<string, { paths: string[] | null; capped: boolean; error: string | null }>())
async function toggle(w: { path: string }) {
  const next = new Map(expanded.value)
  if (next.has(w.path)) { next.delete(w.path); expanded.value = next; return }
  next.set(w.path, { paths: null, capped: false, error: null })
  expanded.value = next
  try {
    const all = await searchChatFiles(chatId.value, "")
    const under = all.filter((p) => p.startsWith(`${w.path}/`))
    if (expanded.value.has(w.path)) expanded.value = new Map(expanded.value).set(w.path, { paths: under, capped: all.length >= SEARCH_MAX, error: null })
  } catch (e) {
    if (expanded.value.has(w.path)) expanded.value = new Map(expanded.value).set(w.path, { paths: [], capped: false, error: (e as Error).message })
  }
}
watch(chatId, () => { files.value = null; query.value = ""; expanded.value = new Map() })
const wtLabel = (id: string) => id.split("/").slice(1).join(" / ")
const rowClass = "flex min-w-0 flex-1 flex-col rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
</script>

<template>
  <div class="flex flex-col gap-6 p-4 text-sm">
    <div class="relative">
      <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input v-model="query" type="search" class="h-8 pl-8 text-xs" aria-label="Search files"
        placeholder="Search files in this chat's worktrees and project docs" />
    </div>

    <section v-if="query.trim()" aria-label="Search results" class="flex flex-col gap-2">
      <p v-if="searchError" role="alert" class="text-destructive">{{ searchError }}</p>
      <p v-else-if="results === null" class="text-muted-foreground">Searching…</p>
      <p v-else-if="!results.length" class="text-muted-foreground">No files match</p>
      <ul v-else class="flex flex-col gap-2">
        <li v-for="p in results" :key="p" class="flex min-w-0">
          <button type="button" :class="rowClass" @click="emit('open', p)">
            <span class="truncate">{{ fileName(p) }}</span>
            <span class="truncate font-mono text-[11px] text-muted-foreground">{{ folder(p) }}</span>
          </button>
        </li>
      </ul>
    </section>

    <template v-else>
      <p v-if="loadError && !files" role="alert" class="text-destructive">Could not load the files: {{ loadError }}</p>
      <p v-else-if="!files" class="text-muted-foreground">Loading…</p>
      <template v-else>
        <section aria-labelledby="files-recent-h" class="flex flex-col gap-2">
          <h3 id="files-recent-h" class="text-xs font-medium text-muted-foreground">Recent in this chat</h3>
          <p v-if="!files.recent.length" class="text-muted-foreground">No files read or edited yet</p>
          <ul v-else class="flex flex-col gap-2">
            <li v-for="r in files.recent" :key="r.path" class="flex min-w-0 items-center gap-2">
              <button type="button" :class="rowClass" @click="emit('open', r.path)">
                <span class="truncate">{{ fileName(r.path) }}</span>
                <span class="truncate font-mono text-[11px] text-muted-foreground">{{ folder(r.path) }}</span>
              </button>
              <IconTip :icon="r.action === 'edit' ? FilePen : Eye" :label="r.action === 'edit' ? 'Edited' : 'Read'" class="shrink-0 text-muted-foreground" />
              <span class="shrink-0 text-xs text-muted-foreground">{{ agentLabel(r.agent) }}</span>
              <span class="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{{ ago(r.at) }}</span>
            </li>
          </ul>
        </section>

        <section aria-labelledby="files-docs-h" class="flex flex-col gap-2">
          <h3 id="files-docs-h" class="text-xs font-medium text-muted-foreground">Handoffs and notes</h3>
          <p v-if="!files.docs.length" class="text-muted-foreground">No handoffs or notes</p>
          <ul v-else class="flex flex-col gap-2">
            <li v-for="p in files.docs" :key="p" class="flex min-w-0">
              <button type="button" :class="rowClass" @click="emit('open', p)">
                <span class="truncate">{{ fileName(p) }}</span>
                <span class="truncate font-mono text-[11px] text-muted-foreground">{{ folder(p) }}</span>
              </button>
            </li>
          </ul>
        </section>

        <section aria-labelledby="files-wt-h" class="flex flex-col gap-2">
          <h3 id="files-wt-h" class="text-xs font-medium text-muted-foreground">Worktrees</h3>
          <p v-if="!files.worktrees.length" class="text-muted-foreground">No worktrees on the attached tasks</p>
          <ul v-else class="flex flex-col gap-2">
            <li v-for="w in files.worktrees" :key="w.id" class="min-w-0">
              <button type="button" :aria-expanded="expanded.has(w.path)"
                class="flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                @click="toggle(w)">
                <component :is="expanded.has(w.path) ? ChevronDown : ChevronRight" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0 truncate font-mono text-xs">{{ wtLabel(w.id) }}</span>
                <span v-if="w.dirty" class="ml-auto shrink-0 text-xs text-state-cleanup-foreground">{{ plural(w.dirty, "changed file") }}</span>
              </button>
              <div v-if="expanded.get(w.path)" class="mt-1.5 ml-1.5 border-l pl-3">
                <p v-if="expanded.get(w.path)!.error" role="alert" class="text-xs text-destructive">{{ expanded.get(w.path)!.error }}</p>
                <p v-else-if="expanded.get(w.path)!.paths === null" class="text-xs text-muted-foreground">Loading…</p>
                <p v-else-if="!expanded.get(w.path)!.paths!.length" class="text-xs text-muted-foreground">{{ expanded.get(w.path)!.capped ? "Search to find this worktree's files" : "No files" }}</p>
                <ul v-else class="flex flex-col gap-1">
                  <li v-for="p in expanded.get(w.path)!.paths!" :key="p" class="flex min-w-0">
                    <button type="button" class="min-w-0 truncate rounded-sm text-left font-mono text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      @click="emit('open', p)">{{ p.slice(w.path.length + 1) }}</button>
                  </li>
                  <li v-if="expanded.get(w.path)!.capped" class="text-xs text-muted-foreground">Search to find more files</li>
                </ul>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </template>
  </div>
</template>
