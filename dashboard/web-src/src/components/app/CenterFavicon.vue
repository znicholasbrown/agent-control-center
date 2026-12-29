<script setup lang="ts">
// Keeps the browser tab's icon the same as the control center's icon in the
// sidebar. It draws the icon off screen, copies the drawn SVG with its color
// resolved, and sets it as the page's icon. A one-color custom icon is drawn
// as a CSS mask, which has no SVG to copy, so it is tinted on a canvas. A
// multi-color custom icon is an image, so its own URL is used. With no icon
// chosen, the tab keeps /favicon.svg, which the sidebar also shows. The
// installed app gets the same icon (lib/app-install.ts). While unread sessions
// wait for you, the tab's icon has a dot (lib/badge.ts).
import { computed, nextTick, ref, watch } from "vue"
import ProjectIcon from "./ProjectIcon.vue"
import { updateManifest } from "@/lib/app-install"
import { unreadCount } from "@/lib/badge"
import { centerIcon, tabIcon } from "@/lib/center-tile"
import { snapshot } from "@/lib/store"

const CENTER = "__center"
const look = computed(() => ({ slug: CENTER, icon: snapshot.value?.center.icon ?? null, color: snapshot.value?.center.color ?? null }))
const box = ref<HTMLElement | null>(null)

function setIcon(href: string) {
  centerIcon.value = href
  void updateManifest(snapshot.value?.center.name ?? null)
}

function setLink(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.append(link) }
  link.type = href.startsWith("data:image/svg") || href.endsWith(".svg") ? "image/svg+xml" : ""
  link.href = href
}
watch([centerIcon, () => !!unreadCount.value], async ([icon, dot], _, onCleanup) => {
  let old = false
  onCleanup(() => { old = true })
  // An icon that does not load gets no dot.
  const href = dot ? await tabIcon().catch(() => icon) : icon
  if (!old) setLink(href)
}, { immediate: true })

/** Large enough for a notification too (lib/center-tile.ts). */
const TINT = 256
/** A one-color icon (an SVG used as a mask) filled with a color, as a PNG. */
async function tint(url: string, color: string): Promise<string> {
  const img = new Image()
  img.src = url
  await img.decode()
  const c = document.createElement("canvas")
  c.width = c.height = TINT
  const g = c.getContext("2d")!
  // Fit inside the square and keep the icon's shape: a logo that is not
  // square was stretched when drawn as a square.
  // An SVG with only a viewBox has no reliable natural size; read its shape from the viewBox.
  const vb = /viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(await fetch(url).then((r) => r.text()).catch(() => ""))
  const iw = vb ? Number(vb[1]) : img.naturalWidth || 64
  const ih = vb ? Number(vb[2]) : img.naturalHeight || 64
  const k = TINT / Math.max(iw, ih)
  const w = iw * k
  const h = ih * k
  g.drawImage(img, (TINT - w) / 2, (TINT - h) / 2, w, h)
  g.globalCompositeOperation = "source-in"
  g.fillStyle = color
  g.fillRect(0, 0, TINT, TINT)
  return c.toDataURL("image/png")
}

async function update() {
  if (!snapshot.value) return
  if (!look.value.icon) { setIcon("/favicon.svg"); return }
  // Icons load on demand; give the glyph a moment to replace the fallback.
  for (let i = 0; i < 20; i++) {
    await nextTick()
    const svg = box.value?.querySelector("svg")
    const img = box.value?.querySelector("img")
    const mask = box.value?.querySelector<HTMLElement>("span[style*='mask']")
    if (img?.src) { setIcon(img.src); return }
    if (mask) {
      const url = /url\(["']?([^"')]+)["']?\)/.exec(mask.style.maskImage)?.[1]
      if (url) { setIcon(await tint(url, getComputedStyle(mask).backgroundColor)); return }
    }
    if (svg && !svg.classList.contains("lucide-folder")) {
      const copy = svg.cloneNode(true) as SVGElement
      copy.setAttribute("xmlns", "http://www.w3.org/2000/svg")
      copy.setAttribute("width", "32")
      copy.setAttribute("height", "32")
      copy.setAttribute("style", `color: ${getComputedStyle(svg).color}`)
      setIcon(`data:image/svg+xml,${encodeURIComponent(copy.outerHTML)}`)
      return
    }
    await new Promise((r) => setTimeout(r, 100))
  }
}
watch(() => [snapshot.value?.center.name, look.value.icon, look.value.color], update, { immediate: true, flush: "post" })
</script>

<template>
  <div ref="box" class="pointer-events-none fixed -left-[9999px] size-8" aria-hidden="true"><ProjectIcon :project="look" size="lg" /></div>
</template>
