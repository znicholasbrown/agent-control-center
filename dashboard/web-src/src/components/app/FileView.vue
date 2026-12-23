<script setup lang="ts">
// One open file in the session panel: a header with where it is (FileCrumbs),
// the Preview, Diff, and Edit switch, Save in Edit mode, and Close; under it the file. Preview shows a
// Markdown file rendered (its frontmatter as a row of tags) and any other
// file in a read-only CodeMirror with syntax colors; it shows your unsaved
// edits. Diff (only for a file with changes in git) shows its changes against
// the repo's last commit (DiffView). CodeMirror loads on first use (its own
// chunk), and each language's parser loads when a file needs it
// (@codemirror/language-data), so the page does not grow.
// An image shows whole in the panel; a click opens it in ImageViewer. A file
// that is not text offers a download. Text that is not UTF-8 opens read only
// (its encoding shows under the header), because a save writes UTF-8. Save, or Cmd+S,
// sends the mtime the file was read with: a file that changed on disk since
// then is refused, and Reload reads it again; with unsaved edits, Reload
// asks first, because it drops them. With diffOnly (a Diff tab) it shows only
// the changes, with no switch and no Save; a file without changes shows as in
// Preview.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import type { EditorView } from "codemirror"
import { Download, RotateCw, Save, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import DiffView from "./files/DiffView.vue"
import FileCrumbs from "./files/FileCrumbs.vue"
import ImageViewer from "./ImageViewer.vue"
import { rawFileUrl } from "@/lib/session-api"
import { renderDoc } from "@/lib/markdown-view"
import { isEdited, loadFile, saveOpenFile, type OpenFile } from "@/lib/open-files"
import { fileName } from "@/lib/files"
import { confirm } from "@/lib/ui"

const props = defineProps<{ chat: string; project: string; file: OpenFile; diffOnly?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const markdown = computed(() => /\.(md|markdown)$/i.test(props.file.path))
const mode = computed(() => (props.diffOnly ? (props.file.diff ? "diff" : "preview") : props.file.mode))
const doc = computed(() => (markdown.value && mode.value === "preview" ? renderDoc(props.file.draft) : null))
const tags = computed(() => Object.entries(doc.value?.frontmatter ?? {}))
const edited = computed(() => isEdited(props.file))
const raw = computed(() => rawFileUrl(props.chat, props.file.path))
const viewing = ref(false)
const textFile = computed(() => props.file.kind === "text")
// The server saves only in the session's project: a worktree of another project opens read only.
const editable = computed(() => textFile.value && props.file.encoding === "utf-8" && props.file.path.startsWith(`projects/${props.project}/`))
const ENCODING: Record<string, string> = { "utf-8-bom": "UTF-8 with a byte order mark", "utf-16le": "UTF-16", "utf-16be": "UTF-16", "windows-1252": "Windows-1252 (Latin-1)" }

const save = () => saveOpenFile(props.chat, props.file.path)
async function reload() {
  if (edited.value) {
    const r = await confirm({ title: "Reload and drop your edits?", paragraphs: [`Your edits to ${fileName(props.file.path)} are not saved.`], ok: "Reload", danger: true })
    if (!r.ok) return
  }
  await loadFile(props.chat, props.file.path)
}
function onKey(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
    e.preventDefault()
    if (edited.value) void save()
  }
}

// CodeMirror: mounted while Edit shows a read file, or Preview shows a file
// that is not Markdown (read only); destroyed otherwise.
const host = ref<HTMLElement | null>(null)
const view = shallowRef<EditorView | null>(null)
const editorError = ref<string | null>(null)
const usesEditor = computed(() => textFile.value && (mode.value === "edit" || (mode.value === "preview" && !markdown.value)))
let mounting = 0
async function mountEditor(editable: boolean) {
  const seq = ++mounting
  try {
    const [{ EditorView: View, basicSetup }, { EditorState }, { lineNumbers, highlightSpecialChars }, { LanguageDescription }, { languages }, { editorHighlight }] = await Promise.all([
      import("codemirror"), import("@codemirror/state"), import("@codemirror/view"), import("@codemirror/language"),
      import("@codemirror/language-data"), import("@/lib/editor-style"),
    ])
    const lang = await LanguageDescription.matchFilename(languages, fileName(props.file.path))?.load().catch(() => null)
    if (seq !== mounting || !host.value) return
    const f = props.file
    view.value = new View({
      parent: host.value,
      doc: f.draft,
      extensions: [
        // Read only: line numbers and colors, no editing aids.
        ...(editable ? [basicSetup] : [lineNumbers(), highlightSpecialChars(), EditorState.readOnly.of(true), View.editable.of(false)]),
        // basicSetup's default style is only a fallback: this one replaces it.
        editorHighlight,
        // Prose wraps; code keeps its lines and scrolls sideways.
        ...(markdown.value ? [View.lineWrapping] : []),
        ...(lang ? [lang] : []),
        View.updateListener.of((u) => { if (u.docChanged) f.draft = u.state.doc.toString() }),
        View.theme({
          "&": { height: "100%", fontSize: "12px", backgroundColor: "var(--background)", color: "var(--foreground)" },
          "&.cm-focused": { outline: "none" },
          ".cm-scroller": { fontFamily: "var(--font-mono)" },
          ".cm-content": { caretColor: "var(--foreground)" },
          ".cm-gutters": { backgroundColor: "var(--muted)", color: "var(--muted-foreground)", borderRight: "1px solid var(--border)" },
          ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: editable ? "color-mix(in oklab, var(--muted) 60%, transparent)" : "transparent" },
        }),
      ],
    })
    editorError.value = null
  } catch (e) {
    editorError.value = `Could not load the editor: ${(e as Error).message}`
  }
}
function destroyEditor() {
  mounting++
  view.value?.destroy()
  view.value = null
}
watch(() => [mode.value, usesEditor.value, props.file.base !== null, host.value] as const, ([mode, uses, loaded, el], old) => {
  // A switch between Preview and Edit makes a new editor: one is read only.
  if (old && old[0] !== mode) destroyEditor()
  if (uses && loaded && el) { if (!view.value) void mountEditor(mode === "edit") } else destroyEditor()
}, { immediate: true, flush: "post" })
// Reload replaces the text: put it in the editor too.
watch(() => props.file.draft, (t) => {
  const v = view.value
  if (v && v.state.doc.toString() !== t) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } })
})
onBeforeUnmount(destroyEditor)
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" @keydown="onKey">
    <div class="@container flex h-12 shrink-0 items-center gap-2 border-b px-3">
      <FileCrumbs :path="file.path" :project="project" />
      <Tabs v-if="textFile && !diffOnly" v-model="file.mode" class="shrink-0">
        <TabsList class="h-7">
          <TabsTrigger value="preview" class="px-2 text-xs">Preview</TabsTrigger>
          <TabsTrigger v-if="file.diff" value="diff" class="px-2 text-xs">Diff</TabsTrigger>
          <TabsTrigger v-if="editable" value="edit" class="px-2 text-xs">Edit</TabsTrigger>
        </TabsList>
      </Tabs>
      <Tooltip v-if="!textFile">
        <TooltipTrigger as-child>
          <Button as="a" :href="raw" :download="fileName(file.path)" variant="ghost" size="icon-sm" :aria-label="`Download ${fileName(file.path)}`"><Download /></Button>
        </TooltipTrigger>
        <TooltipContent>Download</TooltipContent>
      </Tooltip>
      <Button v-if="mode === 'edit' && editable" size="sm" class="h-7" :disabled="!edited || file.saving || file.base === null" @click="save"><Save />Save</Button>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button variant="ghost" size="icon-sm" :aria-label="`Close ${fileName(file.path)}`" @click="emit('close')"><X /></Button>
        </TooltipTrigger>
        <TooltipContent>Close</TooltipContent>
      </Tooltip>
    </div>
    <div v-if="file.saveError || editorError" role="alert" class="flex shrink-0 items-center gap-2 border-b bg-destructive/5 px-3 py-2 text-xs text-destructive">
      <span class="min-w-0 flex-1">{{ file.saveError ?? editorError }}</span>
      <Button v-if="file.conflict" size="sm" variant="outline" class="h-7" :disabled="file.loading" @click="reload"><RotateCw />Reload</Button>
    </div>
    <p v-if="textFile && !diffOnly && file.base !== null && file.encoding !== 'utf-8'" class="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
      Read only: this file is {{ ENCODING[file.encoding] ?? file.encoding }} text. Only UTF-8 files can be edited here.
    </p>
    <div v-if="file.kind === 'image' && !file.deleted" class="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 p-4">
      <button type="button" class="max-h-full max-w-full rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`View ${fileName(file.path)}`" @click="viewing = true">
        <img :src="raw" :alt="fileName(file.path)" class="max-h-[calc(100svh-10rem)] max-w-full cursor-zoom-in object-contain" />
      </button>
      <ImageViewer v-model:open="viewing" :src="raw" :name="fileName(file.path)" />
    </div>
    <div v-else-if="file.kind === 'binary'" class="flex flex-col items-start gap-2 p-4 text-sm">
      <p class="text-muted-foreground">This file is not text, so it does not show here.</p>
      <Button as="a" :href="raw" :download="fileName(file.path)" size="sm" variant="outline"><Download />Download</Button>
    </div>
    <p v-else-if="(file.loading && file.base === null) || (diffOnly && file.diff === undefined)" class="p-4 text-sm text-muted-foreground">Loading…</p>
    <div v-else-if="file.loadError && file.base === null && !(diffOnly && file.diff)" role="alert" class="flex flex-col items-start gap-2 p-4 text-sm">
      <p class="text-destructive">Could not open this file: {{ file.loadError }}</p>
      <Button size="sm" variant="outline" @click="reload"><RotateCw />Try again</Button>
    </div>
    <div v-else-if="usesEditor" ref="host" class="min-h-0 flex-1 overflow-hidden" />
    <div v-else-if="mode === 'diff' && file.diff" class="min-h-0 flex-1 overflow-y-auto">
      <DiffView :diff="file.diff" />
    </div>
    <div v-else class="min-h-0 flex-1 overflow-y-auto">
      <template v-if="doc">
        <ul v-if="tags.length" aria-label="Frontmatter" class="flex flex-wrap gap-1.5 px-4 pt-4">
          <li v-for="[k, v] in tags" :key="k" class="max-w-full truncate rounded-full border bg-muted/50 px-2 py-0.5 font-mono text-[13px] text-muted-foreground">{{ k }}: {{ v }}</li>
        </ul>
        <div class="prose-doc px-4 py-4 text-sm [overflow-wrap:anywhere]" v-html="doc.html" />
      </template>
      <pre v-else class="px-4 py-4 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ file.draft }}</pre>
    </div>
  </div>
</template>
