<script setup lang="ts">
// The chat panel's Files tab: a search over the chat's worktrees and project
// docs, then the open files (close one with its X), the files the chat's
// agents read or edited (newest first), the attached goals' goal files and the
// project's notes, and the attached goals' worktrees (open one to list its
// files). A click opens the file next to this list or in its place. Rows
// are buttons with a hover background; no underlines.
// The lists are fetched when the tab opens, when the chat changes, and when
// one of its turns ends: each fetch runs git status in every worktree, so
// not on every refresh of a running turn.
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { ChevronRight, Eye, FilePen, GitBranch, X } from "@lucide/vue"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import FileRow from "./files/FileRow.vue"
import FileSearch from "./files/FileSearch.vue"
import { ago, plural } from "@/lib/format"
import { agentLabel } from "@/lib/chat"
import { fetchChatFiles, searchChatFiles } from "@/lib/chats"
import { fileName, locate } from "@/lib/files"
import { isEdited, type OpenFile } from "@/lib/open-files"
import type { ChatFiles, ChatLog } from "@/lib/types"

const props = defineProps<{ log: ChatLog; open: OpenFile[]; active: string | null }>()
const emit = defineEmits<{ open: [path: string]; close: [file: OpenFile] }>()
const chatId = computed(() => props.log.chat.chat_id)
const project = computed(() => props.log.chat.project)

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
void load()
const running = computed(() => props.log.sessions.filter((s) => s.running).map((s) => s.meta.dispatch_id))
watch(running, (now, before) => { if (before.some((id) => !now.includes(id))) void load() })

const query = ref("")
// Show the worktree on each row only when the recent files span more than one.
const mixed = computed(() => new Set((files.value?.recent ?? []).map((r) => locate(r.path, project.value).worktree).filter(Boolean)).size > 1)

// A worktree's files: the search inside that worktree, at most 50 paths.
// When a list is cut at 50, a field under it searches the worktree's files.
const SEARCH_MAX = 50
type WorktreeList = { q: string; paths: string[] | null; capped: boolean; error: string | null }
const expanded = ref(new Map<string, WorktreeList>())
const listSeq = new Map<string, number>()
const listTimers = new Map<string, number>()
function setList(path: string, patch: Partial<WorktreeList>) {
  const cur = expanded.value.get(path)
  if (cur) expanded.value = new Map(expanded.value).set(path, { ...cur, ...patch })
}
async function listWorktree(path: string) {
  const seq = (listSeq.get(path) ?? 0) + 1
  listSeq.set(path, seq)
  const q = expanded.value.get(path)?.q.trim() ?? ""
  try {
    const paths = await searchChatFiles(chatId.value, q, path)
    if (listSeq.get(path) === seq) setList(path, { paths, capped: paths.length >= SEARCH_MAX, error: null })
  } catch (e) {
    if (listSeq.get(path) === seq) setList(path, { paths: [], capped: false, error: (e as Error).message })
  }
}
function toggle(w: { path: string }) {
  const next = new Map(expanded.value)
  if (next.has(w.path)) { next.delete(w.path); expanded.value = next; return }
  next.set(w.path, { q: "", paths: null, capped: false, error: null })
  expanded.value = next
  void listWorktree(w.path)
}
function filterWorktree(path: string, q: string) {
  setList(path, { q })
  window.clearTimeout(listTimers.get(path))
  listTimers.set(path, window.setTimeout(() => { void listWorktree(path) }, 200))
}
onBeforeUnmount(() => { for (const t of listTimers.values()) window.clearTimeout(t) })
watch(chatId, () => { files.value = null; expanded.value = new Map(); void load() })
const wtLabel = (id: string) => id.split("/").slice(1).join(" / ")
const heading = "flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground"
</script>

<template>
  <div class="flex flex-col gap-5 p-3 text-sm">
    <FileSearch v-model="query" :chat="chatId" :project="project" :open="open" :active="active" @open="emit('open', $event)" />

    <template v-if="!query.trim()">
      <section v-if="open.length" aria-labelledby="files-open-h" class="flex flex-col gap-0.5">
        <h3 id="files-open-h" :class="heading">Open files <span class="font-normal tabular-nums">{{ open.length }}</span></h3>
        <FileRow v-for="f in open" :key="f.path" :path="f.path" :project="project" place :active="f.path === active" :edited="isEdited(f)"
          @open="emit('open', $event)">
          <Tooltip>
            <TooltipTrigger as-child>
              <button type="button" :aria-label="`Close ${fileName(f.path)}`"
                class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 outline-none group-hover/row:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                @click="emit('close', f)"><X class="size-3.5" aria-hidden="true" /></button>
            </TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        </FileRow>
      </section>

      <p v-if="loadError && !files" role="alert" class="px-2 text-destructive">Could not load the files: {{ loadError }}</p>
      <p v-else-if="!files" class="px-2 text-muted-foreground">Loading…</p>
      <template v-else>
        <section aria-labelledby="files-recent-h" class="flex flex-col gap-0.5">
          <h3 id="files-recent-h" :class="heading">Recent in this chat <span class="font-normal tabular-nums">{{ files.recent.length || "" }}</span></h3>
          <p v-if="!files.recent.length" class="px-2 text-muted-foreground">No files read or edited yet</p>
          <FileRow v-for="r in files.recent" :key="r.path" :path="r.path" :project="project" :place="mixed" :active="r.path === active"
            @open="emit('open', $event)">
            <IconTip :icon="r.action === 'edit' ? FilePen : Eye" :label="`${r.action === 'edit' ? 'Edited' : 'Read'} by ${agentLabel(r.agent)}`" class="shrink-0 text-muted-foreground" />
            <span class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{{ ago(r.at) }}</span>
          </FileRow>
        </section>

        <section aria-labelledby="files-docs-h" class="flex flex-col gap-0.5">
          <h3 id="files-docs-h" :class="heading">Goal files and notes <span class="font-normal tabular-nums">{{ files.docs.length || "" }}</span></h3>
          <p v-if="!files.docs.length" class="px-2 text-muted-foreground">No goal files or notes</p>
          <FileRow v-for="p in files.docs" :key="p" :path="p" :project="project" :active="p === active" @open="emit('open', $event)" />
        </section>

        <section aria-labelledby="files-wt-h" class="flex flex-col gap-0.5">
          <h3 id="files-wt-h" :class="heading">Worktrees</h3>
          <p v-if="!files.worktrees.length" class="px-2 text-muted-foreground">No worktrees on the attached goals</p>
          <Collapsible v-for="w in files.worktrees" :key="w.id" :open="expanded.has(w.path)" @update:open="toggle(w)">
            <CollapsibleTrigger
              class="group/wt flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/wt:rotate-90" aria-hidden="true" />
              <GitBranch class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 truncate font-mono text-xs">{{ wtLabel(w.id) }}</span>
              <span v-if="w.dirty" class="ml-auto shrink-0 text-xs text-state-cleanup-foreground">{{ plural(w.dirty, "changed file") }}</span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div v-if="expanded.get(w.path)" class="ml-3.5 border-l pl-1.5">
                <p v-if="expanded.get(w.path)!.error" role="alert" class="px-2 py-1 text-xs text-destructive">{{ expanded.get(w.path)!.error }}</p>
                <p v-else-if="expanded.get(w.path)!.paths === null" class="px-2 py-1 text-xs text-muted-foreground">Loading…</p>
                <template v-else>
                  <Input v-if="expanded.get(w.path)!.capped || expanded.get(w.path)!.q" :model-value="expanded.get(w.path)!.q" type="search"
                    class="my-1 h-7 text-xs" :aria-label="`Search files in ${wtLabel(w.id)}`" placeholder="Search files in this worktree"
                    @update:model-value="(v) => filterWorktree(w.path, String(v))" />
                  <p v-if="!expanded.get(w.path)!.paths!.length" class="px-2 py-1 text-xs text-muted-foreground">{{ expanded.get(w.path)!.q.trim() ? "No files match" : "No files" }}</p>
                  <FileRow v-for="p in expanded.get(w.path)!.paths!" :key="p" :path="p" :project="project" :query="expanded.get(w.path)!.q" :active="p === active"
                    @open="emit('open', $event)" />
                  <p v-if="expanded.get(w.path)!.capped" class="px-2 py-1 text-xs text-muted-foreground">Search to find more files</p>
                </template>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </section>
      </template>
    </template>
  </div>
</template>
