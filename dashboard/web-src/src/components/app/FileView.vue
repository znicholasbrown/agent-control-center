<script setup lang="ts">
// One open file in the chat panel: a header with its path, the Preview and
// Edit switch, and Save in Edit mode; under it the file. Preview shows a
// Markdown file rendered (its frontmatter as a row of tags) and any other
// file as plain text; it shows your unsaved edits. Edit loads CodeMirror on
// first use (its own chunk), so the page does not grow. Save, or Cmd+S,
// sends the mtime the file was read with: a file that changed on disk since
// then is refused, and Reload reads it again; with unsaved edits, Reload
// asks first, because it drops them.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import type { EditorView } from "codemirror"
import { RotateCw, Save } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { renderDoc } from "@/lib/markdown-view"
import { isEdited, loadFile, saveOpenFile, type OpenFile } from "@/lib/open-files"
import { fileName } from "@/lib/files"
import { confirm } from "@/lib/ui"

const props = defineProps<{ chat: string; project: string; file: OpenFile }>()

const shown = computed(() => {
  const prefix = `projects/${props.project}/`
  return props.file.path.startsWith(prefix) ? props.file.path.slice(prefix.length) : props.file.path
})
const markdown = computed(() => /\.(md|markdown)$/i.test(props.file.path))
const doc = computed(() => (markdown.value && props.file.mode === "preview" ? renderDoc(props.file.draft) : null))
const tags = computed(() => Object.entries(doc.value?.frontmatter ?? {}))
const edited = computed(() => isEdited(props.file))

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

// CodeMirror: mounted while Edit shows a read file, destroyed otherwise.
const host = ref<HTMLElement | null>(null)
const view = shallowRef<EditorView | null>(null)
const editorError = ref<string | null>(null)
let mounting = 0
async function mountEditor() {
  const seq = ++mounting
  try {
    const [{ EditorView: View, basicSetup }, { markdown: md }, { editorHighlight }] = await Promise.all([
      import("codemirror"), import("@codemirror/lang-markdown"), import("@/lib/editor-style"),
    ])
    if (seq !== mounting || !host.value) return
    const f = props.file
    view.value = new View({
      parent: host.value,
      doc: f.draft,
      extensions: [
        basicSetup,
        // basicSetup's default style is only a fallback: this one replaces it.
        editorHighlight,
        View.lineWrapping,
        ...(markdown.value ? [md()] : []),
        View.updateListener.of((u) => { if (u.docChanged) f.draft = u.state.doc.toString() }),
        View.theme({
          "&": { height: "100%", fontSize: "12px", backgroundColor: "var(--background)", color: "var(--foreground)" },
          "&.cm-focused": { outline: "none" },
          ".cm-scroller": { fontFamily: "var(--font-mono)" },
          ".cm-content": { caretColor: "var(--foreground)" },
          ".cm-gutters": { backgroundColor: "var(--muted)", color: "var(--muted-foreground)", borderRight: "1px solid var(--border)" },
          ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in oklab, var(--muted) 60%, transparent)" },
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
watch(() => [props.file.mode, props.file.base !== null, host.value] as const, ([mode, loaded, el]) => {
  if (mode === "edit" && loaded && el) { if (!view.value) void mountEditor() } else destroyEditor()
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
    <div class="flex shrink-0 items-center gap-2 border-b px-3 py-2">
      <Tooltip>
        <TooltipTrigger as-child>
          <p tabindex="0" class="min-w-0 flex-1 truncate rounded-sm text-left font-mono text-xs text-muted-foreground outline-none [direction:rtl] focus-visible:ring-2 focus-visible:ring-ring"><bdi>{{ shown }}</bdi></p>
        </TooltipTrigger>
        <TooltipContent>{{ file.path }}</TooltipContent>
      </Tooltip>
      <Tabs v-model="file.mode">
        <TabsList class="h-7">
          <TabsTrigger value="preview" class="px-2 text-xs">Preview</TabsTrigger>
          <TabsTrigger value="edit" class="px-2 text-xs">Edit</TabsTrigger>
        </TabsList>
      </Tabs>
      <Button v-if="file.mode === 'edit'" size="sm" class="h-7" :disabled="!edited || file.saving || file.base === null" @click="save"><Save />Save</Button>
    </div>
    <div v-if="file.saveError || editorError" role="alert" class="flex shrink-0 items-center gap-2 border-b bg-destructive/5 px-3 py-2 text-xs text-destructive">
      <span class="min-w-0 flex-1">{{ file.saveError ?? editorError }}</span>
      <Button v-if="file.conflict" size="sm" variant="outline" class="h-7" :disabled="file.loading" @click="reload"><RotateCw />Reload</Button>
    </div>
    <p v-if="file.loading && file.base === null" class="p-4 text-sm text-muted-foreground">Loading…</p>
    <div v-else-if="file.loadError && file.base === null" role="alert" class="flex flex-col items-start gap-2 p-4 text-sm">
      <p class="text-destructive">Could not open this file: {{ file.loadError }}</p>
      <Button size="sm" variant="outline" @click="reload"><RotateCw />Try again</Button>
    </div>
    <div v-else-if="file.mode === 'edit'" ref="host" class="min-h-0 flex-1 overflow-hidden" />
    <div v-else class="min-h-0 flex-1 overflow-y-auto">
      <template v-if="doc">
        <ul v-if="tags.length" aria-label="Frontmatter" class="flex flex-wrap gap-1.5 px-4 pt-4">
          <li v-for="[k, v] in tags" :key="k" class="max-w-full truncate rounded-full border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">{{ k }}: {{ v }}</li>
        </ul>
        <div class="prose-doc px-4 py-4 text-sm [overflow-wrap:anywhere]" v-html="doc.html" />
      </template>
      <pre v-else class="px-4 py-4 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ file.draft }}</pre>
    </div>
  </div>
</template>
