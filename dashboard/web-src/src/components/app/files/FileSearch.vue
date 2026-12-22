<script setup lang="ts">
// The file search: a field, then the open files whose names match, then
// the server's matches in the session's worktrees and project docs (200 ms
// after the last key). Up and Down move between the field and the rows,
// Enter opens. The Files tab shows it inline; the narrow panel shows it in
// a popover. With an empty field it shows nothing, so the host shows its
// own lists under it (`searching` tells the host which).
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { Search } from "@lucide/vue"
import FileRow from "./FileRow.vue"
import { searchSessionFiles } from "@/lib/session-api"
import { fileName } from "@/lib/files"
import { isEdited, type OpenFile } from "@/lib/open-files"

const props = defineProps<{ chat: string; project: string; open: OpenFile[]; active?: string | null; autofocus?: boolean }>()
const emit = defineEmits<{ open: [path: string] }>()
const query = defineModel<string>({ default: "" })

const results = ref<string[] | null>(null)
const error = ref<string | null>(null)
let timer: number | undefined
let seq = 0
watch(query, (q) => {
  window.clearTimeout(timer)
  const want = q.trim()
  if (!want) { results.value = null; error.value = null; return }
  timer = window.setTimeout(async () => {
    const mine = ++seq
    try {
      const r = await searchSessionFiles(props.chat, want)
      if (mine === seq) { results.value = r; error.value = null }
    } catch (e) {
      if (mine === seq) error.value = (e as Error).message
    }
  }, 200)
}, { immediate: true })
watch(() => props.chat, () => { query.value = "" })
onBeforeUnmount(() => window.clearTimeout(timer))

const q = computed(() => query.value.trim())
const openHits = computed(() => props.open.filter((f) => fileName(f.path).toLowerCase().includes(q.value.toLowerCase())))
const otherHits = computed(() => (results.value ?? []).filter((p) => !props.open.some((f) => f.path === p)))

const field = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const rows = () => [...(list.value?.querySelectorAll<HTMLButtonElement>("button[data-row]") ?? [])]
function move(e: KeyboardEvent) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
  const all = rows()
  if (!all.length) return
  e.preventDefault()
  const i = all.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === "ArrowDown" ? i + 1 : i - 1
  if (next < 0) field.value?.focus()
  else all[Math.min(next, all.length - 1)]?.focus()
}
if (props.autofocus) void nextTick(() => field.value?.focus())
defineExpose({ focus: () => field.value?.focus() })
</script>

<template>
  <div class="flex min-h-0 flex-col gap-1" @keydown="move">
    <div class="relative">
      <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input ref="field" v-model="query" type="search" placeholder="Search files"
        aria-label="Search files in this session's worktrees and project docs"
        class="h-8 w-full rounded-md border bg-transparent pr-2 pl-8 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
        @keydown.enter.prevent="rows()[0]?.click()" />
    </div>
    <div v-if="q" ref="list" aria-label="Search results" class="flex min-h-0 flex-col overflow-y-auto">
      <FileRow v-for="f in openHits" :key="f.path" :path="f.path" :project="project" :query="q" place
        :active="f.path === active" :edited="isEdited(f)" @open="emit('open', $event)" />
      <p v-if="error" role="alert" class="px-2 py-1.5 text-xs text-destructive">{{ error }}</p>
      <p v-else-if="results === null && !openHits.length" class="px-2 py-1.5 text-xs text-muted-foreground">Searching…</p>
      <p v-else-if="results !== null && !openHits.length && !otherHits.length" class="px-2 py-1.5 text-xs text-muted-foreground">No files match</p>
      <FileRow v-for="p in otherHits" :key="p" :path="p" :project="project" :query="q" place @open="emit('open', $event)" />
    </div>
  </div>
</template>
