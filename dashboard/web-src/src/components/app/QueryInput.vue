<script setup lang="ts">
// The filter field. Qualifiers (repo:nebula, -is:merged) show as chips, each
// with a remove button; free text stays in the field and filters as you type.
// A qualifier becomes a chip when you type a space after it, press Enter, or
// pick it from the menu. Backspace in an empty field selects the last chip,
// and a second Backspace removes it. Click a chip to edit it.
import ProjectLink from "@/components/app/ProjectLink.vue"
import { computed, nextTick, ref, watch } from "vue"
import { Search, X } from "@lucide/vue"
import { Kbd } from "@/components/ui/kbd"
import { cn } from "@/lib/utils"
import { projectName, projects } from "@/lib/store"
import ProjectIcon from "./ProjectIcon.vue"
import { addToken, format, parse, qualifier, serialize, usedOn, type Suggestion, type Token } from "@/lib/query"
import { pageFilter, type FilterField } from "@/lib/filters"

// filter: the page's filter (in the URL) unless given. id: the input's id;
// "/" focuses #view-filter. fill: take the container's width (the goal list).
// inDialog: Escape with no menu open goes on to the dialog (it closes), and
// the field does not blur.
// submit: Enter when no suggestion is chosen and no qualifier is half typed.
const props = withDefaults(defineProps<{ placeholder: string; filter?: FilterField; id?: string; fill?: boolean; inDialog?: boolean }>(), {
  filter: () => pageFilter, id: "view-filter", fill: false, inDialog: false,
})
const emit = defineEmits<{ submit: [] }>()
const f = computed(() => props.filter)
const page = computed(() => f.value.page)

const input = ref<HTMLInputElement | null>(null)
const chips = computed(() => f.value.tokens.filter((t) => t.key))
const freeOf = (q: string) => parse(q).filter((t) => !t.key)

// The field's text. Its last word is a draft while it looks like a qualifier
// (it has a "key:"), so a half-typed "repo:neb" does not filter yet.
const text = ref(serialize(freeOf(f.value.query)))
const draft = computed(() => /\S+$/.exec(text.value)?.[0] ?? "")
const draftIsQualifier = computed(() => /^-?[a-z]+:/i.test(draft.value))
const liveFree = computed(() => freeOf(draftIsQualifier.value ? text.value.slice(0, -draft.value.length) : text.value))

function commit(qualifiers: Token[] = chips.value) {
  f.value.query = serialize([...qualifiers, ...liveFree.value])
}
// A change from outside (Back, a link, Clear) resets the field's text.
watch(() => f.value.query, (q) => {
  if (serialize([...chips.value, ...liveFree.value]) !== q) text.value = serialize(freeOf(q))
})

const open = ref(false)
const active = ref(-1)
const armed = ref(false)   // the last chip is selected for removal
// In a dialog the menu covers the results, so with nothing typed it opens only on Down.
const browse = ref(false)
const sections = computed(() => (open.value && (!props.inDialog || draft.value || browse.value) ? f.value.suggest(draft.value) : []))
const options = computed(() => sections.value.flatMap((s) => s.items))
watch(draft, () => { active.value = draftIsQualifier.value ? 0 : -1 })

function onInput() {
  armed.value = false
  browse.value = false
  open.value = true
  // Lift each finished qualifier (one followed by a space) into a chip.
  const parts = text.value.split(/(\s+)/)
  let qs = chips.value
  let lifted = false
  const keep: string[] = []
  parts.forEach((w, i) => {
    const done = i < parts.length - 1   // a space follows it
    const t = done ? qualifier(w) : null
    if (t) { qs = addToken(qs, t); lifted = true } else keep.push(w)
  })
  if (lifted) text.value = keep.join("").replace(/^\s+/, "").replace(/\s+/g, " ")
  commit(qs)
}

function removeDraft() {
  text.value = text.value.slice(0, text.value.length - draft.value.length)
}
function apply(s: Suggestion) {
  removeDraft()
  if (s.insert.endsWith(":")) {
    text.value += s.insert
    active.value = 0
    commit()
  } else {
    const t = qualifier(s.insert)
    commit(t ? addToken(chips.value, t) : chips.value)
    open.value = false
    browse.value = false
  }
  void nextTick(() => input.value?.focus())
}
/** Turn a finished draft qualifier into a chip. */
function commitDraft() {
  const t = draftIsQualifier.value ? qualifier(draft.value) : null
  if (!t) return false
  removeDraft()
  commit(addToken(chips.value, t))
  return true
}

function remove(i: number) {
  const c = chips.value
  commit([...c.slice(0, i), ...c.slice(i + 1)])
  armed.value = false
  input.value?.focus()
}
function edit(i: number) {
  const t = chips.value[i]
  remove(i)
  text.value = `${text.value.trimEnd()} ${format(t)}`.trimStart()
  open.value = true
  void nextTick(() => {
    const el = input.value
    el?.focus()
    el?.setSelectionRange(text.value.length, text.value.length)
  })
}
function clear() {
  text.value = ""
  f.value.query = ""
  input.value?.focus()
}

function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLInputElement
  if (e.key === "Backspace" && el.selectionStart === 0 && el.selectionEnd === 0 && chips.value.length) {
    e.preventDefault()
    if (armed.value) remove(chips.value.length - 1)
    else armed.value = true
    return
  }
  armed.value = false
  const n = options.value.length
  if (e.key === "ArrowDown") {
    e.preventDefault()
    if (!open.value || (props.inDialog && !sections.value.length)) { open.value = true; browse.value = true; return }
    active.value = Math.min(active.value + 1, n - 1)
  } else if (e.key === "ArrowUp") {
    e.preventDefault()
    active.value = Math.max(active.value - 1, -1)
  } else if (e.key === "Enter") {
    if (open.value && active.value >= 0 && options.value[active.value]) { e.preventDefault(); apply(options.value[active.value]) }
    else if (commitDraft()) e.preventDefault()
    else { open.value = false; emit("submit") }
  } else if (e.key === "Tab" && !e.shiftKey && open.value && n && draft.value) {
    e.preventDefault()
    apply(options.value[Math.max(active.value, 0)])
  } else if (e.key === "Escape") {
    if (open.value && n) { e.stopPropagation(); open.value = false }
    else if (!props.inDialog) { e.stopPropagation(); el.blur() }
  }
}
function onBlur() {
  open.value = false
  browse.value = false
  armed.value = false
  commitDraft()
}

// A click on the box, outside the chips and the text, focuses the text.
function onBoxDown(e: MouseEvent) {
  const el = e.target as HTMLElement
  if (el === input.value || el.closest("button")) return
  e.preventDefault()
  input.value?.focus()
}
const projectLook = (slug: string) => projects.value.find((p) => p.slug === slug) ?? { slug, icon: null, color: null }
const chipTitle = (t: Token) => {
  if (!usedOn(t, page.value)) return `${format(t)} is not used on this page`
  if (t.key === "project") return `${t.neg ? "Not in" : "In"} project ${projectName(t.value)}`
  return undefined
}
const optionIndex = (si: number, ii: number) => sections.value.slice(0, si).reduce((a, s) => a + s.items.length, 0) + ii
</script>

<template>
  <div class="relative w-full min-w-0" :class="!fill && 'sm:w-[34rem] sm:min-w-[14rem] sm:shrink'">
    <div
      class="flex min-h-8 w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border border-input py-0.5 pr-1.5 pl-2 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30"
      @mousedown="onBoxDown"
    >
      <Search class="mr-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span
        v-for="(t, i) in chips" :key="format(t)"
        :class="cn(
          'inline-flex h-6 max-w-full items-center rounded-md font-mono text-xs',
          t.neg ? 'bg-rose-500/10 text-rose-900 dark:text-rose-200' : 'bg-blue-500/10 text-blue-950 dark:text-blue-100',
          !usedOn(t, page) && 'border border-dashed border-muted-foreground/50 bg-transparent text-muted-foreground dark:bg-transparent',
          armed && i === chips.length - 1 && 'ring-2 ring-ring',
        )"
      >
        <button type="button" class="min-w-0 truncate rounded-l-md py-0.5 pl-1.5 hover:underline" :title="chipTitle(t) ?? `Edit ${format(t)}`" @click="edit(i)">
          <ProjectIcon v-if="t.key === 'project'" :project="projectLook(t.value)" class="mr-1 inline size-3.5 align-[-2px]" />
          <span class="opacity-70">{{ t.neg ? "-" : "" }}{{ t.key }}:</span><span class="font-medium">{{ t.value }}</span>
        </button>
        <button type="button" class="ml-0.5 grid size-6 shrink-0 place-items-center rounded-r-md opacity-60 hover:bg-foreground/10 hover:opacity-100 focus-visible:opacity-100"
          :aria-label="`Remove ${format(t)}`" @click="remove(i)">
          <X class="size-3" />
        </button>
      </span>
      <input
        :id="id" ref="input" v-model="text" type="text" autocomplete="off" spellcheck="false"
        role="combobox" aria-autocomplete="list" :aria-controls="`${id}-menu`" :aria-expanded="open && options.length > 0"
        :aria-activedescendant="active >= 0 && open ? `${id}-option-${active}` : undefined"
        :aria-keyshortcuts="id === 'view-filter' ? '/' : undefined" :aria-label="placeholder" :placeholder="chips.length ? '' : placeholder"
        class="h-7 min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        @input="onInput" @keydown="onKey" @focus="open = true" @blur="onBlur"
      >
      <button v-if="f.query || text" type="button" class="grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground"
        aria-label="Clear filter" title="Clear filter" @click="clear">
        <X class="size-3.5" />
      </button>
      <Kbd v-else-if="id === 'view-filter'">/</Kbd>
    </div>

    <div v-if="open && options.length" :id="`${id}-menu`" role="listbox" aria-label="Filter suggestions"
      class="absolute top-full right-0 left-0 z-50 mt-1 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
      @mousedown.prevent>
      <div class="max-h-[min(24rem,60vh)] overflow-y-auto">
        <div v-for="(s, si) in sections" :key="s.title" role="group" :aria-label="s.title">
          <div class="px-2 pt-2 pb-1 text-xs text-muted-foreground">{{ s.title }}</div>
          <div
            v-for="(o, ii) in s.items" :id="`${id}-option-${optionIndex(si, ii)}`" :key="o.insert" role="option"
            :aria-selected="active === optionIndex(si, ii)"
            :class="cn('flex cursor-default items-center gap-3 rounded-md px-2 py-1.5 text-sm', active === optionIndex(si, ii) && 'bg-accent text-accent-foreground')"
            @mousemove="active = optionIndex(si, ii)" @click="apply(o)"
          >
            <span class="font-mono text-xs" :class="fill ? 'min-w-24' : 'min-w-40'">{{ o.insert }}</span>
            <ProjectLink v-if="/^-?project:/.test(o.insert) && !o.inQuery" :slug="o.insert.replace(/^-?project:/, '')" :link="false" class="min-w-0 flex-1 text-muted-foreground" />
            <span v-else class="min-w-0 flex-1 truncate text-muted-foreground">{{ o.note }}</span>
            <span v-if="o.count !== undefined" class="text-xs text-muted-foreground tabular-nums">{{ o.count.toLocaleString() }}</span>
          </div>
        </div>
      </div>
      <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-2 pt-2 pb-1 text-xs text-muted-foreground">
        <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> choose</span>
        <span><Kbd>Tab</Kbd> complete</span>
        <span>A leading <span class="font-mono">-</span> excludes</span>
        <span>Backspace removes the last chip</span>
      </div>
    </div>
  </div>
</template>
