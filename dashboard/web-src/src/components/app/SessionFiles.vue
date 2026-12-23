<script setup lang="ts">
// The session panel's Files tab: a search over the session's worktrees and
// project docs; then the files the session changed, grouped by worktree in
// stage order (server chat-files.ts changedFiles), each group with its stage
// shape, repo, branch, local state, and line counts; then the changed project
// files outside any worktree; then the folded goal files and notes. A row
// opens the file as a tab; its line counts open its diff as a tab. A deleted
// file has only the diff. Files the session only read are found by search.
// The lists are fetched when the tab opens, when the session changes, when one
// of its turns ends, and when the worktrees it wrote to change: each fetch runs
// git in every worktree, so not on every refresh of a running turn.
import { computed, ref, watch } from "vue"
import { ChevronRight } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ProjectIcon from "./ProjectIcon.vue"
import StageNode from "./StageNode.vue"
import FileRow from "./files/FileRow.vue"
import FileSearch from "./files/FileSearch.vue"
import { fetchSessionFiles } from "@/lib/session-api"
import { fileName } from "@/lib/files"
import { localState, stageWords } from "@/lib/format"
import { isEdited, type OpenFile } from "@/lib/open-files"
import { projectName, projects, repoOf, sessions, worktreeById } from "@/lib/store"
import { stageOf } from "@/lib/worktree-stage"
import type { ChangedFile, FileGroup, SessionFiles, SessionLogs } from "@/lib/types"

const props = defineProps<{ log: SessionLogs; open: OpenFile[]; active: string | null }>()
const emit = defineEmits<{ open: [path: string]; diff: [path: string, deleted: boolean] }>()
const chatId = computed(() => props.log.chat.chat_id)
/** Empty for a session outside every project. */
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
// A session in a terminal has no turn here: its row tells when it stops or writes to another worktree.
const row = computed(() => sessions.value.find((s) => s.id === chatId.value))
watch(() => `${row.value?.state} ${row.value?.worktrees?.join(" ")}`, () => void load())

const query = ref("")
const docsOpen = ref(false)
watch(chatId, () => { files.value = null; docsOpen.value = false; void load() })

const sum = (list: ChangedFile[], k: "added" | "removed") => list.reduce((n, f) => n + (f[k] ?? 0), 0)
const groups = computed(() => (files.value?.groups ?? []).map((g: FileGroup) => {
  const w = g.worktree ? worktreeById.value.get(g.worktree) : undefined
  const stage = w ? stageOf(w, w.pr ?? null) : null
  return {
    ...g,
    w, stage,
    draft: w?.pr?.state === "OPEN" && !w.pr.stale && !!w.pr.isDraft,
    words: w ? stageWords(w, repoOf(w)) : "",
    state: w ? localState(w) : "",
    added: sum(g.files, "added"),
    removed: sum(g.files, "removed"),
  }
}))
const ownProject = computed(() => projects.value.find((p) => p.slug === project.value) ?? { slug: project.value, name: project.value, icon: null, color: null })
const edited = computed(() => new Set(props.open.filter(isEdited).map((f) => f.path)))
const openRow = (f: ChangedFile) => (f.deleted ? emit("diff", f.path, true) : emit("open", f.path))

const heading = "flex min-w-0 items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground"
const counts = "flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums"
</script>

<template>
  <div class="flex flex-col gap-5 p-3 text-sm">
    <FileSearch v-model="query" :chat="chatId" :project="project" :open="open" :active="active" @open="emit('open', $event)" />

    <template v-if="!query.trim()">
      <p v-if="loadError && !files" role="alert" class="px-2 text-destructive">Could not load the files: {{ loadError }}</p>
      <p v-else-if="!files" class="px-2 text-muted-foreground">Loading…</p>
      <template v-else>
        <section v-for="g in groups" :key="g.worktree ?? ''" :aria-label="g.worktree ? `${g.repo} ${g.branch ?? g.w?.name ?? ''}` : projectName(project)" class="flex flex-col gap-0.5">
          <h3 :class="heading">
            <template v-if="g.worktree">
              <Tooltip v-if="g.stage">
                <TooltipTrigger as-child>
                  <span tabindex="0" role="img" :aria-label="g.words" class="mr-0.5 inline-flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <StageNode :stage="g.stage" :draft="g.draft" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{ g.words }}</TooltipContent>
              </Tooltip>
              <span class="shrink-0 font-semibold text-foreground">{{ g.repo }}</span>
              <span class="min-w-0 truncate font-mono font-normal text-foreground">{{ g.branch ?? g.w?.name }}</span>
            </template>
            <template v-else>
              <ProjectIcon :project="ownProject" />
              <span class="min-w-0 truncate font-semibold text-foreground">{{ projectName(project) }}</span>
            </template>
            <span :class="counts" class="ml-auto pl-2 font-normal">
              <span v-if="g.added" class="text-[var(--project-green)]">+{{ g.added }}</span>
              <span v-if="g.removed" class="text-[var(--project-red)]">-{{ g.removed }}</span>
            </span>
          </h3>
          <p v-if="g.state" class="px-2 pb-0.5 text-xs text-muted-foreground">{{ g.state }}</p>
          <FileRow v-for="f in g.files" :key="f.path" :path="f.path" :project="project" :active="f.path === active"
            :edited="edited.has(f.path)" :deleted="f.deleted" @open="openRow(f)">
            <!-- A binary file has no counts; a file without changes since the last commit has no diff. -->
            <Tooltip v-if="f.added || f.removed">
              <TooltipTrigger as-child>
                <button type="button" :aria-label="`Diff of ${fileName(f.path)}: ${f.added} lines added, ${f.removed} lines removed`"
                  :class="counts" class="rounded-sm px-1 py-0.5 outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
                  @click="emit('diff', f.path, !!f.deleted)">
                  <span v-if="f.added" class="text-[var(--project-green)]">+{{ f.added }}</span>
                  <span v-if="f.removed" class="text-[var(--project-red)]">-{{ f.removed }}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>Diff</TooltipContent>
            </Tooltip>
          </FileRow>
        </section>

        <section aria-labelledby="files-docs-h" class="flex flex-col gap-0.5">
          <h3 id="files-docs-h">
            <button type="button" :aria-expanded="docsOpen" class="w-full rounded-md py-1 text-left outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
              :class="heading" @click="docsOpen = !docsOpen">
              <ChevronRight class="size-3.5 shrink-0 transition-transform" :class="docsOpen && 'rotate-90'" aria-hidden="true" />
              Goal files and notes <span class="font-normal tabular-nums">{{ files.docs.length || "" }}</span>
            </button>
          </h3>
          <template v-if="docsOpen">
            <p v-if="!files.docs.length" class="px-2 text-muted-foreground">No goal files or notes</p>
            <FileRow v-for="p in files.docs" :key="p" :path="p" :project="project" :active="p === active" @open="emit('open', $event)" />
          </template>
        </section>
      </template>
    </template>
  </div>
</template>
