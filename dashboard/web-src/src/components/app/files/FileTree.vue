<script setup lang="ts">
// One worktree of a session as a folder tree, in the Files tab. The top row is
// the worktree (its name, and its changed files); under it, its folders and
// files as git lists them (server listDir: tracked files, and new ones that
// .gitignore does not exclude). Folders load when they open.
// The folders that hold files the session's agents read or edited open by
// themselves, at the start and when a later turn touches a new file; those
// files show the read or edit icon. A folder you close stays closed until a
// turn touches a new file in it.
// When `recent` changes (a turn ended), the open folders load again, so new
// and deleted files show.
import { computed, ref, watch } from "vue"
import { ChevronRight, Eye, FilePen, Folder, FolderOpen, GitBranch } from "@lucide/vue"
import IconTip from "../IconTip.vue"
import FileRow from "./FileRow.vue"
import { agentLabel } from "@/lib/chat"
import { listSessionDir } from "@/lib/session-api"
import { plural } from "@/lib/format"
import type { SessionFiles, DirEntry } from "@/lib/types"

type Recent = SessionFiles["recent"][number]
const props = defineProps<{
  chat: string
  project: string
  worktree: SessionFiles["worktrees"][number]
  /** The session's recent files, all worktrees: the tree takes its own. */
  recent: Recent[]
  active: string | null
  /** Open the worktree at the start even with no recent file in it. */
  openAtStart?: boolean
}>()
const emit = defineEmits<{ open: [path: string] }>()

const prefix = computed(() => `${props.worktree.path}/`)
// This worktree's recent files, by their path inside it.
const mine = computed(() => new Map(props.recent
  .filter((r) => r.path.startsWith(prefix.value))
  .map((r) => [r.path.slice(prefix.value.length), r] as const)))
const ancestors = (rel: string) => {
  const parts = rel.split("/").slice(0, -1)
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))]
}

// Folder path inside the worktree ("" is its top) to its entries; null while it loads.
type Listing = DirEntry[] | null | { error: string }
const listings = ref(new Map<string, Listing>())
const expanded = ref(new Set<string>())
const seq = new Map<string, number>()
async function load(dir: string) {
  const n = (seq.get(dir) ?? 0) + 1
  seq.set(dir, n)
  if (!listings.value.has(dir)) listings.value = new Map(listings.value).set(dir, null)
  let next: Listing
  try {
    next = await listSessionDir(props.chat, props.worktree.path, dir)
  } catch (e) {
    next = { error: (e as Error).message }
  }
  if (seq.get(dir) === n) listings.value = new Map(listings.value).set(dir, next)
}
function setOpen(dir: string, open: boolean) {
  const next = new Set(expanded.value)
  if (open) next.add(dir)
  else next.delete(dir)
  expanded.value = next
  if (open && !listings.value.has(dir)) void load(dir)
}

// Open the folders of the recent files that were not seen before.
const seen = new Set<string>()
function openRecent(first: boolean) {
  const add = new Set<string>()
  for (const rel of mine.value.keys()) {
    if (seen.has(rel)) continue
    seen.add(rel)
    for (const a of ancestors(rel)) add.add(a)
  }
  if (first && props.openAtStart) add.add("")
  for (const d of add) if (!expanded.value.has(d)) setOpen(d, true)
}
openRecent(true)
watch(() => props.recent, () => {
  openRecent(false)
  // Load the open folders again; drop the closed ones, so they load fresh when they open.
  const keep = new Map([...listings.value].filter(([d]) => expanded.value.has(d)))
  listings.value = keep
  for (const d of keep.keys()) void load(d)
})

type Row =
  | { kind: "dir"; rel: string; name: string; depth: number; open: boolean }
  | { kind: "file"; rel: string; path: string; depth: number; recent: Recent | undefined }
  | { kind: "note"; key: string; text: string; depth: number; error?: boolean }
const rows = computed(() => {
  const out: Row[] = []
  const walk = (dir: string, depth: number) => {
    const l = listings.value.get(dir)
    if (l === undefined) return
    if (l === null) return void out.push({ kind: "note", key: `${dir}:loading`, text: "Loading…", depth })
    if (!Array.isArray(l)) return void out.push({ kind: "note", key: `${dir}:error`, text: `Could not list the folder: ${l.error}`, depth, error: true })
    if (!l.length) return void out.push({ kind: "note", key: `${dir}:empty`, text: "No files", depth })
    for (const e of l) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      if (e.dir) {
        const open = expanded.value.has(rel)
        out.push({ kind: "dir", rel, name: e.name, depth, open })
        if (open) walk(rel, depth + 1)
      } else {
        out.push({ kind: "file", rel, path: prefix.value + rel, depth, recent: mine.value.get(rel) })
      }
    }
  }
  if (expanded.value.has("")) walk("", 1)
  return out
})
const indent = (depth: number) => ({ paddingLeft: `${depth * 12}px` })
const label = computed(() => props.worktree.id.split("/").slice(1).join(" / "))
const rowButton = "flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
</script>

<template>
  <div class="flex flex-col gap-0.5">
    <button type="button" :class="rowButton" class="py-1.5" :aria-expanded="expanded.has('')" @click="setOpen('', !expanded.has(''))">
      <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform" :class="expanded.has('') && 'rotate-90'" aria-hidden="true" />
      <GitBranch class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="min-w-0 truncate font-mono text-xs">{{ label }}</span>
      <span v-if="worktree.dirty" class="ml-auto shrink-0 text-xs text-state-cleanup-foreground">{{ plural(worktree.dirty, "changed file") }}</span>
    </button>
    <template v-for="r in rows" :key="r.kind === 'note' ? r.key : r.rel">
      <button v-if="r.kind === 'dir'" type="button" :class="rowButton" :style="indent(r.depth)" :aria-expanded="r.open" :title="r.rel"
        @click="setOpen(r.rel, !r.open)">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform" :class="r.open && 'rotate-90'" aria-hidden="true" />
        <component :is="r.open ? FolderOpen : Folder" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="min-w-0 truncate">{{ r.name }}</span>
      </button>
      <FileRow v-else-if="r.kind === 'file'" compact :path="r.path" :project="project" :active="r.path === active"
        :style="{ paddingLeft: `${r.depth * 12 + 12}px` }" @open="emit('open', $event)">
        <IconTip v-if="r.recent" :icon="r.recent.action === 'edit' ? FilePen : Eye"
          :label="`${r.recent.action === 'edit' ? 'Edited' : 'Read'} by ${agentLabel(r.recent.agent)}`" class="shrink-0 text-muted-foreground" />
      </FileRow>
      <p v-else class="py-1 text-xs" :class="r.error ? 'text-destructive' : 'text-muted-foreground'" :role="r.error ? 'alert' : undefined"
        :style="{ paddingLeft: `${r.depth * 12 + 20}px` }">{{ r.text }}</p>
    </template>
  </div>
</template>
