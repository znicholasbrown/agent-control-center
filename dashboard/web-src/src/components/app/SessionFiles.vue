<script setup lang="ts">
// The session panel's Files tab: a search over the session's worktrees and project
// docs, then the open files (close one with its X), the attached goals'
// worktrees as folder trees (FileTree), opened to the files the agents
// touched, the files the session's agents read or edited (newest first), and the
// attached goals' goal files and the project's notes. A click opens the file
// next to this list or in its place. Rows are buttons with a hover
// background; no underlines.
// The lists are fetched when the tab opens, when the session changes, and when
// one of its turns ends: each fetch runs git status in every worktree, so
// not on every refresh of a running turn.
import { computed, ref, watch } from "vue"
import { Eye, FilePen, X } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import FileRow from "./files/FileRow.vue"
import FileTree from "./files/FileTree.vue"
import FileSearch from "./files/FileSearch.vue"
import { ago } from "@/lib/format"
import { agentLabel } from "@/lib/chat"
import { fetchSessionFiles } from "@/lib/session-api"
import { fileName, locate } from "@/lib/files"
import { isEdited, type OpenFile } from "@/lib/open-files"
import type { SessionFiles, SessionLogs } from "@/lib/types"

const props = defineProps<{ log: SessionLogs; open: OpenFile[]; active: string | null }>()
const emit = defineEmits<{ open: [path: string]; close: [file: OpenFile] }>()
const chatId = computed(() => props.log.chat.chat_id)
/** Empty for a session outside every project: it has no files to show. */
const project = computed(() => props.log.chat.project ?? "")

const files = ref<SessionFiles | null>(null)
const loadError = ref<string | null>(null)
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  try {
    const f = await fetchSessionFiles(chatId.value)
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

watch(chatId, () => { files.value = null; void load() })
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
        <section aria-labelledby="files-wt-h" class="flex flex-col gap-0.5">
          <h3 id="files-wt-h" :class="heading">Worktrees</h3>
          <p v-if="!files.worktrees.length" class="px-2 text-muted-foreground">No worktrees on the attached goals</p>
          <FileTree v-for="w in files.worktrees" :key="w.id" :chat="chatId" :project="project" :worktree="w" :recent="files.recent"
            :active="active" :open-at-start="files.worktrees.length === 1" @open="emit('open', $event)" />
        </section>

        <section aria-labelledby="files-recent-h" class="flex flex-col gap-0.5">
          <h3 id="files-recent-h" :class="heading">Recent in this session <span class="font-normal tabular-nums">{{ files.recent.length || "" }}</span></h3>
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

      </template>
    </template>
  </div>
</template>
