<script setup lang="ts">
// A nearly full-screen view of one image, over the page. It opens at the
// image's own size, or smaller to fit the window; it never enlarges the image
// to fit. Zoom: the buttons, the mouse wheel or a trackpad pinch (at the
// pointer), a two-finger pinch on a touch screen, a double click (zoom in at
// the pointer, or back to fit), and the keys + - 0 (fit) and 1 (actual size).
// Drag the image, or use the arrow keys, to move it when it is larger than
// the window. Escape or Close closes the view.
import { computed, ref, watch } from "vue"
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from "reka-ui"
import { ExternalLink, Maximize, Minus, Plus, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const props = defineProps<{ src: string; name: string }>()
const open = defineModel<boolean>("open", { required: true })

const MAX = 16
const stage = ref<HTMLElement | null>(null)
const natural = ref<{ w: number; h: number } | null>(null)
const scale = ref(1)
const tx = ref(0)
const ty = ref(0)
const failed = ref(false)

// The scale that fits the image in the stage, never above its own size.
function fitScale(): number {
  const el = stage.value
  const n = natural.value
  if (!el || !n || !n.w || !n.h) return 1
  return Math.min(1, (el.clientWidth - 32) / n.w, (el.clientHeight - 32) / n.h)
}
const minScale = () => Math.min(fitScale(), 0.1)
function fit() {
  scale.value = fitScale()
  tx.value = 0
  ty.value = 0
}
function onLoad(e: Event) {
  const img = e.target as HTMLImageElement
  // An SVG without a width or height reports 0: draw it at a usual size.
  natural.value = { w: img.naturalWidth || 800, h: img.naturalHeight || 600 }
  failed.value = false
  fit()
}
watch([open, () => props.src], () => {
  natural.value = null
  failed.value = false
})

/** Zooms to `next`, keeping the image point under (x, y) (stage coordinates; default: its center) in place. */
function zoomTo(next: number, x?: number, y?: number) {
  const el = stage.value
  if (!el) return
  const s = Math.min(MAX, Math.max(minScale(), next))
  const cx = el.clientWidth / 2
  const cy = el.clientHeight / 2
  const px = x ?? cx
  const py = y ?? cy
  // The point's offset from the image center, in image pixels, stays under the pointer.
  const ux = (px - cx - tx.value) / scale.value
  const uy = (py - cy - ty.value) / scale.value
  scale.value = s
  if (s <= fitScale() + 1e-6) {
    tx.value = 0
    ty.value = 0
  } else {
    tx.value = px - cx - s * ux
    ty.value = py - cy - s * uy
  }
}
const zoomBy = (f: number, x?: number, y?: number) => zoomTo(scale.value * f, x, y)
const local = (e: { clientX: number; clientY: number }) => {
  const r = stage.value!.getBoundingClientRect()
  return [e.clientX - r.left, e.clientY - r.top] as const
}

function onWheel(e: WheelEvent) {
  // A trackpad pinch arrives as a wheel event with ctrlKey.
  const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))
  zoomBy(f, ...local(e))
}
function onDoubleClick(e: MouseEvent) {
  const f = fitScale()
  if (scale.value > f + 1e-6) fit()
  else zoomTo(Math.max(1, f * 2), ...local(e))
}

// Drag with one pointer; pinch with two.
const pointers = new Map<number, { x: number; y: number }>()
let pinch: { dist: number } | null = null
function onPointerDown(e: PointerEvent) {
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) }
  }
}
function onPointerMove(e: PointerEvent) {
  const last = pointers.get(e.pointerId)
  if (!last) return
  const now = { x: e.clientX, y: e.clientY }
  pointers.set(e.pointerId, now)
  if (pointers.size === 2 && pinch) {
    const [a, b] = [...pointers.values()]
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    if (pinch.dist > 0) zoomBy(dist / pinch.dist, ...local({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }))
    pinch.dist = dist
  } else if (pointers.size === 1 && scale.value > fitScale() + 1e-6) {
    tx.value += now.x - last.x
    ty.value += now.y - last.y
  }
}
function onPointerUp(e: PointerEvent) {
  pointers.delete(e.pointerId)
  if (pointers.size < 2) pinch = null
}
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const step = 48
  const keys: Record<string, () => void> = {
    "+": () => zoomBy(1.25), "=": () => zoomBy(1.25), "-": () => zoomBy(0.8), "0": fit, "1": () => zoomTo(1),
    ArrowLeft: () => { tx.value += step }, ArrowRight: () => { tx.value -= step },
    ArrowUp: () => { ty.value += step }, ArrowDown: () => { ty.value -= step },
  }
  const run = keys[e.key]
  if (!run) return
  e.preventDefault()
  run()
}

const percent = computed(() => `${Math.round(scale.value * 100)}%`)
const zoomed = computed(() => !!natural.value && scale.value > fitScale() + 1e-6)
const transform = computed(() => `translate(calc(-50% + ${tx.value}px), calc(-50% + ${ty.value}px)) scale(${scale.value})`)
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/80 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
      <DialogContent class="fixed inset-3 z-50 flex flex-col overflow-hidden rounded-xl bg-background shadow-2xl outline-none sm:inset-6" @keydown="onKey">
        <div class="flex h-12 shrink-0 items-center gap-1 border-b px-3">
          <DialogTitle class="min-w-0 flex-1 truncate font-mono text-xs font-medium">{{ name }}</DialogTitle>
          <DialogDescription class="sr-only">The image at its own size or smaller. Zoom with the buttons, the wheel, or the keys plus, minus, 0, and 1.</DialogDescription>
          <span v-if="natural" class="mr-2 hidden text-xs text-muted-foreground tabular-nums sm:inline">{{ natural.w }} × {{ natural.h }}</span>
          <Tooltip>
            <TooltipTrigger as-child><Button variant="ghost" size="icon-sm" aria-label="Zoom out" :disabled="!natural" @click="zoomBy(0.8)"><Minus /></Button></TooltipTrigger>
            <TooltipContent>Zoom out</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="ghost" size="sm" class="w-14 tabular-nums" aria-label="Actual size" :disabled="!natural" @click="zoomTo(1)">{{ percent }}</Button>
            </TooltipTrigger>
            <TooltipContent>Actual size</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child><Button variant="ghost" size="icon-sm" aria-label="Zoom in" :disabled="!natural" @click="zoomBy(1.25)"><Plus /></Button></TooltipTrigger>
            <TooltipContent>Zoom in</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child><Button variant="ghost" size="icon-sm" aria-label="Fit to window" :disabled="!natural" @click="fit"><Maximize /></Button></TooltipTrigger>
            <TooltipContent>Fit to window</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button as="a" :href="src" target="_blank" rel="noopener" variant="ghost" size="icon-sm" aria-label="Open in a new tab"><ExternalLink /></Button>
            </TooltipTrigger>
            <TooltipContent>Open in a new tab</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child><Button variant="ghost" size="icon-sm" aria-label="Close" @click="open = false"><X /></Button></TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        </div>
        <div ref="stage" class="relative min-h-0 flex-1 touch-none overflow-hidden bg-muted/40 select-none"
          :class="zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'"
          @wheel.prevent="onWheel" @dblclick="onDoubleClick"
          @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
          <p v-if="failed" class="absolute inset-0 grid place-items-center text-sm text-muted-foreground">This image could not be shown.</p>
          <img v-else :src="src" :alt="name" draggable="false" class="absolute top-1/2 left-1/2 max-w-none origin-center"
            :class="natural ? '' : 'invisible'" :style="{ transform, width: natural ? `${natural.w}px` : undefined }"
            @load="onLoad" @error="failed = true" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
