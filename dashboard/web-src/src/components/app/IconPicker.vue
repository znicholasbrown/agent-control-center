<script setup lang="ts">
// Icon and color picker for a project, after Linear's: search, a row of
// colors, the icon categories, and an icon grid. "General" is Lucide plus the
// center's own general icons (icons/general); each other category from
// icons/index.json (the template ships "brands") gets its own button. A choice saves at once. The grid renders in pages as you scroll,
// so the full Lucide set (2,000+) stays fast.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { Check, Folder, Shapes } from "@lucide/vue"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconGlyph from "./IconGlyph.vue"
import {
  PROJECT_COLORS, SUGGESTED_ICONS, colorVar, customSets, customUrl, findIcon, iconIndex, loadCustomIcons, loadIcons, projectColor,
  type Glyph,
} from "@/lib/projectLook"
import { setProjectAppearance } from "@/lib/actions"
import type { Project } from "@/lib/types"

// project: anything with an icon and color (a project, or the control center
// as { slug, icon, color }). save: where a choice goes; a project by default.
// The slot is the button itself. Its tooltip is `tip`: a Tooltip inside the
// slot would take the trigger's click handler, and the picker would not open.
const props = defineProps<{ project: Pick<Project, "slug" | "icon" | "color">; save?: (icon: string, color: string) => void; tip?: string }>()
const open = ref(false)
const query = ref("")
const source = ref("general")
const hovered = ref<string | null>(null)

// Hover preview: one floating box beside the picker, level with the hovered
// icon, so it never covers the icons around it. It follows keyboard focus too.
const PREVIEW_W = 168
const preview = ref<{ item: Item; top: number; left: number } | null>(null)
let anchor: { item: Item; el: HTMLElement } | null = null
function show(item: Item, e: Event) {
  hovered.value = item.ref
  anchor = { item, el: e.currentTarget as HTMLElement }
  place()
}
/** Level with the anchor icon; hidden while the icon is scrolled out of the grid. */
function place() {
  if (!anchor) return
  const btn = anchor.el.getBoundingClientRect()
  const box = anchor.el.closest("[data-slot=popover-content]")?.getBoundingClientRect()
  const view = scroller.value?.getBoundingClientRect()
  if (!box || !view || btn.bottom < view.top || btn.top > view.bottom) {
    preview.value = null
    return
  }
  const right = box.right + 10
  const left = right + PREVIEW_W <= window.innerWidth - 8 ? right : Math.max(8, box.left - 10 - PREVIEW_W)
  const top = Math.min(Math.max(btn.top + btn.height / 2, 90), window.innerHeight - 90)
  preview.value = { item: anchor.item, top, left }
}
function hide() {
  hovered.value = null
  preview.value = null
  anchor = null
}

interface Item { ref: string; name: string; glyph: Glyph }
const current = computed(() => props.project.icon ?? "folder")
const color = computed(() => projectColor(props.project))

watch(open, (v) => {
  if (!v) return hide()
  loadIcons()
  loadCustomIcons()
  query.value = ""
  hide()
  const slash = current.value.indexOf("/")
  source.value = slash > 0 ? current.value.slice(0, slash) : "general"
})

const lucide = computed<Item[]>(() => {
  const idx = iconIndex.value
  if (!idx) return []
  return [...idx.values()].map((v) => ({ ref: v.name, name: v.name, glyph: { kind: "lucide" as const, component: v.component } }))
    .sort((a, b) => a.name.localeCompare(b.name))
})
const suggested = computed<Item[]>(() => SUGGESTED_ICONS.map((n) => findIcon(n)).filter((x) => !!x)
  .map((v) => ({ ref: v!.name, name: v!.name, glyph: { kind: "lucide" as const, component: v!.component } })))
const customItems = (id: string, icons: { name: string; mono: boolean }[]) =>
  icons.map((i): Item => ({ ref: `${id}/${i.name}`, name: i.name, glyph: { kind: i.mono ? "mask" : "image", url: customUrl(`${id}/${i.name}`) } }))
const ownGeneral = computed(() => {
  const g = customSets.value?.find((s) => s.id === "general")
  return g ? customItems(g.id, g.icons) : []
})
// Each category button shows the Lucide icon its sets.json entry names.
const general = computed(() => customSets.value?.find((s) => s.id === "general"))
const sources = computed(() => [
  { id: "general", label: general.value?.label ?? "General", icon: findIcon(general.value?.icon)?.component ?? Shapes,
    items: [...lucide.value, ...ownGeneral.value] },
  ...(customSets.value ?? []).filter((s) => s.id !== "general").map((s) => ({
    id: s.id, label: s.label, icon: findIcon(s.icon)?.component ?? Folder, items: customItems(s.id, s.icons),
  })),
])
const fmt = (n: number) => n.toLocaleString()

const q = computed(() => query.value.trim().toLowerCase().replace(/\s+/g, "-"))
const hits = (items: Item[]) => (q.value ? items.filter((i) => i.name.includes(q.value)) : items)
const counts = computed(() => Object.fromEntries(sources.value.map((s) => [s.id, hits(s.items).length])))
const chosen = computed(() => sources.value.find((s) => s.id === source.value) ?? sources.value[0])
const results = computed(() => hits(chosen.value.items))
const showSuggested = computed(() => !q.value && source.value === "general")
// In General, Lucide comes first, then the center's own icons under their own heading.
const page = computed(() => results.value.slice(0, shown.value))
const lucideCount = computed(() => (source.value === "general" ? results.value.filter((r) => !r.ref.includes("/")).length : 0))
const parts = computed(() => source.value === "general" && ownGeneral.value.length
  ? [
      { key: "lucide", heading: showSuggested.value ? "All icons" : "", items: page.value.slice(0, lucideCount.value) },
      { key: "own", heading: "From your repos", items: page.value.slice(lucideCount.value) },
    ]
  : [{ key: "all", heading: showSuggested.value ? "All icons" : "", items: page.value }])

// When a search empties the chosen source but another has matches, show that one.
watch(q, () => {
  if (q.value && !counts.value[source.value]) {
    const other = sources.value.find((s) => counts.value[s.id])
    if (other) source.value = other.id
  }
})

// Paged rendering: a sentinel at the end of the grid loads the next page.
const PAGE = 240
const shown = ref(PAGE)
watch([q, source], () => {
  shown.value = PAGE
  void nextTick(() => scroller.value?.scrollTo({ top: 0 }))
})
const scroller = ref<HTMLElement | null>(null)
const sentinel = ref<HTMLElement | null>(null)
let io: IntersectionObserver | null = null
watch(sentinel, (el) => {
  io?.disconnect()
  if (!el) return
  io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) shown.value += PAGE }, { root: scroller.value, rootMargin: "200px" })
  io.observe(el)
})
onBeforeUnmount(() => io?.disconnect())

const loading = computed(() => (source.value === "general" ? !iconIndex.value : !customSets.value))

function pick(icon: string, c: string) {
  if (props.save) props.save(icon, c)
  else setProjectAppearance(props.project.slug, icon, c)
}
</script>

<template>
  <Popover v-model:open="open">
    <Tooltip :disabled="!tip">
      <TooltipTrigger as-child>
        <PopoverTrigger as-child>
          <slot :open="open" />
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent v-if="tip" side="right">{{ tip }}</TooltipContent>
    </Tooltip>
    <PopoverContent class="w-[31.5rem] p-0" align="start">
      <div class="flex flex-col gap-3 p-3 pb-2">
        <Input v-model="query" placeholder="Search icons" class="h-9" aria-label="Search icons" />
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Color">
          <button v-for="c in PROJECT_COLORS" :key="c" type="button" :aria-label="c" :aria-pressed="c === color" :title="c"
            class="grid size-6 place-items-center rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring"
            :class="c === color && 'ring-2 ring-foreground/60'" :style="{ background: colorVar(c) }" @click="pick(current, c)">
            <Check v-if="c === color" class="size-3.5 text-white" aria-hidden="true" />
          </button>
        </div>
        <div v-if="sources.length > 1" class="flex flex-wrap gap-1.5" role="group" aria-label="Icon category">
          <button v-for="s in sources" :key="s.id" type="button" :aria-pressed="s.id === source"
            class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            :class="s.id === source ? 'border-foreground/30 bg-muted font-medium' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'"
            :disabled="!!q && !counts[s.id]" @click="source = s.id">
            <component :is="s.icon" class="size-3.5 shrink-0" aria-hidden="true" />
            {{ s.label }}
            <span class="ml-0.5 font-normal tabular text-muted-foreground">{{ fmt(counts[s.id] ?? 0) }}</span>
          </button>
        </div>
      </div>
      <div ref="scroller" class="max-h-72 overflow-x-hidden overflow-y-auto border-t px-3 py-2" @mouseleave="hide" @scroll.passive="place">
        <p v-if="loading" class="py-6 text-center text-sm text-muted-foreground">Loading icons…</p>
        <p v-else-if="!results.length" class="py-6 text-center text-sm text-muted-foreground">No icons match</p>
        <template v-else>
          <template v-if="showSuggested">
            <h3 class="px-1 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">Suggested</h3>
            <div class="grid grid-cols-12 gap-1" role="group" aria-label="Suggested icons">
              <!-- v-memo: a hover changes only the footer and the preview; without it,
                 every hover re-rendered every icon button (about 45 ms each). -->
              <button v-for="r in suggested" :key="r.ref" v-memo="[r.ref === current, color]" type="button" :title="r.name" :aria-label="r.name" :aria-pressed="r.ref === current"
                class="grid size-8 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                :class="r.ref === current && 'bg-muted ring-1 ring-foreground/20'" @click="pick(r.ref, color)" @mouseenter="show(r, $event)" @focus="show(r, $event)" @blur="hide">
                <IconGlyph :glyph="r.glyph" :color="colorVar(color)" class="size-4" />
              </button>
            </div>
          </template>
          <template v-for="part in parts" :key="part.key">
            <template v-if="part.items.length">
              <h3 v-if="part.heading" class="px-1 pt-3 pb-1.5 text-xs font-medium text-muted-foreground first:pt-1">{{ part.heading }}</h3>
              <div class="grid grid-cols-12 gap-1" role="group" :aria-label="part.heading || `${chosen.label} icons`">
                <button v-for="r in part.items" :key="r.ref" v-memo="[r.ref === current, color]" type="button" :title="r.name" :aria-label="r.name" :aria-pressed="r.ref === current"
                  class="grid size-8 place-items-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  :class="r.ref === current && 'bg-muted ring-1 ring-foreground/20'" @click="pick(r.ref, color)" @mouseenter="show(r, $event)" @focus="show(r, $event)" @blur="hide">
                  <IconGlyph :glyph="r.glyph" :color="colorVar(color)" class="size-4" />
                </button>
              </div>
            </template>
          </template>
          <div v-if="shown < results.length" ref="sentinel" class="h-px" aria-hidden="true" />
        </template>
      </div>
      <p class="truncate border-t px-3 py-2 font-mono text-xs text-muted-foreground">{{ hovered ?? current }}</p>
    </PopoverContent>
    <Teleport to="body">
      <div v-if="open && preview" aria-hidden="true"
        class="pointer-events-none fixed z-[60] flex -translate-y-1/2 flex-col items-center gap-3 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg"
        :style="{ top: `${preview.top}px`, left: `${preview.left}px`, width: `${PREVIEW_W}px` }">
        <div class="grid size-24 place-items-center rounded-lg border bg-background">
          <IconGlyph :glyph="preview.item.glyph" :color="colorVar(color)" class="size-16" />
        </div>
        <span class="max-w-full break-all text-center font-mono text-xs text-muted-foreground">{{ preview.item.ref }}</span>
      </div>
    </Teleport>
  </Popover>
</template>
