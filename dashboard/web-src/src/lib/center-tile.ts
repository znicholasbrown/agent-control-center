// The control center's icon on a white tile, as in the sidebar, as a PNG: the
// picture of a desktop notification, and the icon of the installed app
// (app-install.ts). The browser tab has the icon already
// (components/app/CenterFavicon.vue); tabIcon adds its dot.
import { shallowRef } from "vue"
import type { Notice } from "./notices"

/** The control center's icon, without the tab's dot. CenterFavicon.vue sets it. */
export const centerIcon = shallowRef("/favicon.svg")

/** The colors of the state glyphs (components/app/StateGlyph.vue). Finished has none here: black, as on a light page, because the tile is white. */
const DOT: Partial<Record<Notice["kind"], string>> = { question: "--session-permission", blocked: "--session-permission", failed: "--destructive" }

/** Draws the center's icon in the middle. scale: the icon's part of the width. Throws when the icon cannot load. */
async function draw(size: number, scale: number, tile: (g: CanvasRenderingContext2D) => void): Promise<CanvasRenderingContext2D> {
  const box = size * scale
  const img = new Image(box, box)
  img.src = centerIcon.value
  await img.decode()
  const c = document.createElement("canvas")
  c.width = c.height = size
  const g = c.getContext("2d")!
  // White in both themes: the page's theme can differ from the desktop's.
  g.fillStyle = "white"
  tile(g)
  const iw = img.naturalWidth || box
  const ih = img.naturalHeight || box
  const k = box / Math.max(iw, ih)
  g.drawImage(img, (size - iw * k) / 2, (size - ih * k) / 2, iw * k, ih * k)
  return g
}

/** With a dot in the color of what happened. Undefined when the icon cannot load, so that the notification still shows. */
export async function noticeIcon(kind: Notice["kind"]): Promise<string | undefined> {
  try {
    const g = await draw(256, 0.58, (g) => {
      g.beginPath()
      g.roundRect(8, 8, 240, 240, 56)
      g.fill()
      g.lineWidth = 4
      g.strokeStyle = "rgb(0 0 0 / 0.12)"
      g.stroke()
    })
    g.beginPath()
    g.arc(208, 208, 36, 0, 2 * Math.PI)
    const color = DOT[kind]
    g.fillStyle = color ? getComputedStyle(document.documentElement).getPropertyValue(color) : "black"
    g.fill()
    g.lineWidth = 12
    g.strokeStyle = "white"
    g.stroke()
    return g.canvas.toDataURL("image/png")
  } catch {
    return undefined
  }
}

/** The browser tab's icon with a dot: sessions wait for you. The gap around the dot is clear, so it fits a light and a dark tab. */
export async function tabIcon(): Promise<string> {
  const g = await draw(64, 1, () => {})
  const circle = (r: number) => {
    g.beginPath()
    g.arc(50, 14, r, 0, 2 * Math.PI)
    g.fill()
  }
  g.globalCompositeOperation = "destination-out"
  circle(18)
  g.globalCompositeOperation = "source-over"
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--session-permission")
  circle(14)
  return g.canvas.toDataURL("image/png")
}

/** For the installed app. The operating system cuts the corners of a full square ("maskable"); elsewhere the tile has its own. */
export async function appIcon(maskable: boolean): Promise<string> {
  const g = await draw(512, maskable ? 0.5 : 0.46, (g) => {
    g.beginPath()
    if (maskable) g.rect(0, 0, 512, 512)
    else g.roundRect(50, 50, 412, 412, 92)
    g.fill()
  })
  return g.canvas.toDataURL("image/png")
}
