<script setup lang="ts">
// The open sessions as flat tabs above the session (boards S4, T7, T9). Each tab: the
// project color as a 3px top edge, the project icon, the title (bold when
// active, unread, or needing you), and the state glyph; the active tab is white
// with a dark line at the bottom. The tooltip has the title, the project name,
// the goal, and the hotkey (Option+1 to 9). Close (the X; on other tabs it shows on hover, or a middle click) hides
// the tab. Drag a tab to reorder; double click it to rename in place. Right
// click (or the context menu key) opens the session's menu (SessionMenu) under the
// tab. Too many tabs scroll sideways with no scrollbar, with a shadow on each
// side that has more tabs. + opens the New session screen. The list and its
// order are this browser's (lib/session-tabs.ts). The project switcher at the
// left filters the New session screen only; it never hides a tab.
import { computed, nextTick, reactive, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { useResizeObserver } from "@vueuse/core"
import { Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ProjectIcon from "./ProjectIcon.vue"
import ProjectSwitcher from "./ProjectSwitcher.vue"
import SessionMenu from "./SessionMenu.vue"
import StateGlyph from "./StateGlyph.vue"
import { sessionWrite, closeTab, focusRename, openTabs, renamingTab, reorderTab } from "@/lib/session-tabs"
import { renameSession } from "@/lib/session-api"
import { ACTION_ICON } from "@/lib/icons"
import { glyphOf } from "@/lib/last-seen"
import { colorVar, projectColor } from "@/lib/projectLook"
import { sessions, projects } from "@/lib/store"
import { STARTING_TABS } from "@/lib/tabs"
import { sessionTo, newSessionTo, pageSessionId, ui } from "@/lib/ui"

const NEW_TITLE = "New session"
const byId = computed(() => new Map(sessions.value.map((c) => [c.id, c])))
const projectOf = (slug: string) => projects.value.find((p) => p.slug === slug) ?? { slug, name: slug, icon: null, color: null }
const tabs = computed(() => openTabs.value.map((id, i) => {
  const c = byId.value.get(id)
  const glyph = c ? glyphOf(c) : "idle"
  const active = id === pageSessionId.value
  const project = c?.project ? projectOf(c.project) : null
  return {
    id, chat: c, glyph, active, project,
    title: c?.title ?? NEW_TITLE,
    goal: c?.goals[0]?.split("/")[1] ?? null,
    color: project ? colorVar(projectColor(project)) : "transparent",
    hotkey: i < STARTING_TABS ? String(i + 1) : null,
    strong: active || glyph === "unread" || glyph === "needs-you",
  }
}))

// Overflow: a shadow on each side that has more tabs. The wheel scrolls sideways.
const scroller = ref<HTMLElement | null>(null)
const more = reactive({ left: false, right: false })
function measure() {
  const el = scroller.value
  if (!el) return
  more.left = el.scrollLeft > 1
  more.right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}
// A resize can push the active tab out of view.
useResizeObserver(scroller, () => { measure(); revealActive() })
watch(openTabs, () => void nextTick(measure))
function onWheel(e: WheelEvent) {
  const el = scroller.value
  if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  e.preventDefault()
  el.scrollLeft += e.deltaY
}
// The active tab stays in view, also after a hotkey picks one out of view,
// and on a page load, when the snapshot adds the other tabs.
function revealActive() {
  const id = pageSessionId.value
  if (id) document.getElementById(`tab-${id}`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
}
watch(() => [pageSessionId.value, tabs.value.length], () => void nextTick(revealActive), { immediate: true })

// Rename in place: Enter or leaving the box saves, Escape cancels.
const draft = ref("")
watch(renamingTab, (id) => { if (id) draft.value = byId.value.get(id)?.title ?? "" })
async function startRename(id: string) {
  renamingTab.value = id
  await nextTick()
  focusRename()
}
async function endRename(save: boolean) {
  const id = renamingTab.value
  if (!id) return
  renamingTab.value = null
  const t = draft.value.trim()
  await nextTick()
  document.querySelector<HTMLElement>(`#tab-${id} a`)?.focus()
  if (save && t && t !== byId.value.get(id)?.title) await sessionWrite(() => renameSession(id, t))
}

// Drag to reorder. The dragged tab moves to the place of the tab under the pointer.
const TAB_TYPE = "application/x-acc-tab"
const dragging = ref<string | null>(null)
function onDragStart(e: DragEvent, id: string) {
  if (!e.dataTransfer) return
  e.dataTransfer.setData(TAB_TYPE, id)
  e.dataTransfer.effectAllowed = "move"
  dragging.value = id
}
function onDragOver(e: DragEvent, id: string) {
  if (!dragging.value || !e.dataTransfer?.types.includes(TAB_TYPE)) return
  e.preventDefault()
  e.dataTransfer.dropEffect = "move"
  if (id !== dragging.value) reorderTab(dragging.value, id)
}

// The tab menu opens under the tab, at the pointer (or the tab's start, from the keyboard).
const bar = ref<HTMLElement | null>(null)
const menu = reactive({ open: false, id: "", x: 0, y: 0, byPointer: false })
const menuSession = computed(() => byId.value.get(menu.id))
function onContextMenu(e: MouseEvent, id: string) {
  if (!byId.value.has(id) || !bar.value) return
  e.preventDefault()
  const b = bar.value.getBoundingClientRect()
  const tab = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const x = e.clientX >= tab.left && e.clientX <= tab.right ? e.clientX : tab.left + 8
  Object.assign(menu, { id, x: x - b.left, y: tab.bottom - b.top, byPointer: e.button === 2, open: true })
}
// From the keyboard the focus goes back to the tab. After a right click it
// does not: the focus would open the tab's tooltip over the session header.
function onMenuClosed(e: Event) {
  e.preventDefault()
  if (renamingTab.value) focusRename()
  else if (!menu.byPointer) document.querySelector<HTMLElement>(`#tab-${menu.id} a`)?.focus()
}
function onMiddle(e: MouseEvent, id: string) {
  if (e.button !== 1) return
  e.preventDefault()
  closeTab(id)
}
</script>

<template>
  <nav ref="bar" aria-label="Open sessions" class="relative flex h-10 shrink-0 items-stretch border-b bg-muted/50">
    <ProjectSwitcher />
    <div class="relative min-w-0 flex-1">
      <div ref="scroller" class="flex h-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" @scroll.passive="measure" @wheel="onWheel">
        <div v-for="t in tabs" :id="`tab-${t.id}`" :key="t.id" :draggable="renamingTab !== t.id"
          class="group/tab relative flex w-49 shrink-0 items-center border-r text-[12.5px]"
          :class="[t.active ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-background/60 hover:text-foreground', dragging === t.id && 'opacity-60']"
          @dragstart="onDragStart($event, t.id)" @dragover="onDragOver($event, t.id)" @drop.prevent @dragend="dragging = null"
          @contextmenu="onContextMenu($event, t.id)">
          <span aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-[3px]" :style="{ background: t.color }" />
          <span v-if="t.active" aria-hidden="true" class="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />
          <input v-if="renamingTab === t.id" id="tab-rename" v-model="draft" aria-label="Session title"
            class="mx-1.5 h-7 min-w-0 flex-1 rounded-sm border bg-background px-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            @keydown.enter.prevent="endRename(true)" @keydown.escape.prevent="endRename(false)" @blur="endRename(true)" />
          <Tooltip v-else>
            <TooltipTrigger as-child>
              <RouterLink :to="sessionTo(t.id)" draggable="false" :aria-current="t.active ? 'page' : undefined"
                class="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                :class="t.strong && 'font-semibold'"
                @dblclick.prevent="startRename(t.id)" @mousedown.middle.prevent @auxclick="onMiddle($event, t.id)">
                <ProjectIcon v-if="t.project" :project="t.project" />
                <span class="truncate">{{ t.title }}</span>
                <StateGlyph :glyph="t.glyph" :focusable="false" class="ml-auto" />
              </RouterLink>
            </TooltipTrigger>
            <TooltipContent data-passive class="flex-col items-start gap-1">
              <span class="flex items-center gap-2">
                <span>{{ t.title }}</span>
                <span v-if="t.hotkey" class="flex gap-0.5"><Kbd>⌥</Kbd><Kbd>{{ t.hotkey }}</Kbd></span>
              </span>
              <span v-if="t.project || t.goal" class="flex items-center gap-2 opacity-70">
                <span v-if="t.project">{{ t.project.name }}</span>
                <span v-if="t.goal" class="font-mono">{{ t.goal }}</span>
              </span>
            </TooltipContent>
          </Tooltip>
          <Tooltip v-if="renamingTab !== t.id">
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon-xs" :aria-label="`Close ${t.title}`"
                class="mr-1.5 shrink-0 text-muted-foreground"
                :class="!t.active && 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100'"
                @click="closeTab(t.id)"><component :is="ACTION_ICON.close" /></Button>
            </TooltipTrigger>
            <TooltipContent>Close tab</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <span v-show="more.left" aria-hidden="true" class="pointer-events-none absolute inset-y-0 left-0 w-7 bg-linear-to-r from-black/10 to-transparent dark:from-black/40" />
      <span v-show="more.right" aria-hidden="true" class="pointer-events-none absolute inset-y-0 right-0 w-7 bg-linear-to-l from-black/10 to-transparent dark:from-black/40" />
    </div>
    <Tooltip>
      <TooltipTrigger as-child>
        <Button as-child variant="ghost" class="h-full w-10 shrink-0 rounded-none text-muted-foreground" :class="ui.view === 'session-new' && 'bg-background text-foreground'">
          <RouterLink :to="newSessionTo()" aria-label="New session"><Plus /></RouterLink>
        </Button>
      </TooltipTrigger>
      <TooltipContent>New session</TooltipContent>
    </Tooltip>
    <DropdownMenu v-model:open="menu.open">
      <DropdownMenuTrigger as-child>
        <span tabindex="-1" class="pointer-events-none absolute size-px" :style="{ left: `${menu.x}px`, top: `${menu.y}px` }" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="min-w-52 p-1.5" @close-auto-focus="onMenuClosed">
        <SessionMenu v-if="menuSession" :session="menuSession" />
      </DropdownMenuContent>
    </DropdownMenu>
  </nav>
</template>
