// Page shortcuts. J/K move between rows, Enter opens (row titles are links), X selects,
// E archives a session,
// "/" filters, G then a letter switches view, R refreshes, ? lists them,
// Cmd/Ctrl+K opens the palette. Nothing fires while typing in a field.
import { onBeforeUnmount, onMounted } from "vue"
import { refreshing, requestRefresh } from "./store"
import { go, paletteOpen, shortcutsOpen, type View } from "./ui"

const G_KEYS: Record<string, View> = { q: "queue", t: "goals", w: "worktrees", r: "releases", s: "sessions", p: "projects" }

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
}
/** True when a dialog or menu is open. One that contains `inside` does not count. */
export function overlayOpen(inside?: Element | null) {
  return [...document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"]')]
    .some((el) => !inside || !el.contains(inside))
}
function moveRow(step: number) {
  const rows = [...document.querySelectorAll<HTMLElement>("#content [data-row-open]")]
  if (!rows.length) return
  const i = rows.indexOf(document.activeElement as HTMLElement)
  const next = rows[Math.max(0, Math.min(rows.length - 1, i === -1 ? 0 : i + step))]
  next.focus()
  next.scrollIntoView({ block: "nearest" })
}

export function useShortcuts(focusFilter: () => void) {
  let gAt = 0
  function onKey(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); paletteOpen.value = !paletteOpen.value; return }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || overlayOpen()) return
    const k = e.key
    if (Date.now() - gAt < 1200 && G_KEYS[k.toLowerCase()]) { e.preventDefault(); gAt = 0; go(G_KEYS[k.toLowerCase()]); return }
    if (k === "g") { gAt = Date.now(); return }
    if (k === "j") { e.preventDefault(); moveRow(1) }
    else if (k === "k") { e.preventDefault(); moveRow(-1) }
    else if (k === "x") {
      // Select the focused row for the selection bar.
      const box = (document.activeElement as HTMLElement | null)?.closest(".group\\/row")?.querySelector<HTMLInputElement>("[data-row-select]")
      if (box) { e.preventDefault(); box.click() }
    }
    else if (k === "e") {
      // Archive the selected sessions, else the focused row's, else the one on the page.
      const row = (document.activeElement as HTMLElement | null)?.closest(".group\\/row")
      const button = document.querySelector<HTMLElement>("[data-archive-selected]") ?? row?.querySelector<HTMLElement>("[data-archive]")
        ?? document.querySelector<HTMLElement>("header [data-archive]")
      if (!button || e.repeat) return
      e.preventDefault()
      // The row leaves its group: go on from the next one.
      if (row?.contains(button)) moveRow(1)
      button.click()
    }
    else if (k === "/") { e.preventDefault(); focusFilter() }
    else if (k === "?") { e.preventDefault(); shortcutsOpen.value = true }
    else if (k === "r") { e.preventDefault(); if (!e.repeat && !refreshing.value) requestRefresh() }
  }
  onMounted(() => window.addEventListener("keydown", onKey))
  onBeforeUnmount(() => window.removeEventListener("keydown", onKey))
}
