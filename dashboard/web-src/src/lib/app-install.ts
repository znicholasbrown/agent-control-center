// The status page as an installed app: its own window, and notifications with
// the control center's name and icon in place of the browser's. The page writes
// the app's manifest itself, because it draws the icon (center-tile.ts).
import { computed, shallowRef } from "vue"
import { appIcon } from "./center-tile"

interface InstallEvent extends Event { prompt(): Promise<{ outcome: "accepted" | "dismissed" }> }

/** This window is the installed app. */
export const inApp = window.matchMedia("(display-mode: standalone)").matches

const offer = shallowRef<InstallEvent | null>(null)
/** The browser can install the app now: false when it is installed already, or the browser has no such step. */
export const canInstall = computed(() => offer.value !== null)

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault() // Settings has the button
  offer.value = e as InstallEvent
})
window.addEventListener("appinstalled", () => { offer.value = null })

export async function install() {
  const e = offer.value
  // An offer works one time. After a no, the browser makes a new one.
  offer.value = null
  await e?.prompt()
}

/** Call when the page's icon or the center's name changes. */
export async function updateManifest(center: string | null) {
  const root = `${location.origin}/`
  const name = center ? `Control center (${center})` : "Control center"
  const icon = async (maskable: boolean) =>
    ({ src: await appIcon(maskable), sizes: "512x512", type: "image/png", purpose: maskable ? "maskable" : "any" })
  let icons
  try {
    icons = [await icon(false), await icon(true)]
  } catch {
    return // the icon did not load: no app without one
  }
  const manifest = { id: root, name, short_name: name, start_url: root, scope: root, display: "standalone", icons }
  let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (!link) { link = document.createElement("link"); link.rel = "manifest"; document.head.append(link) }
  link.href = `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`
}
