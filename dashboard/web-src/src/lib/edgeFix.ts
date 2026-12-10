// Backdrops and the right-hand panel must reach the window's right edge.
// html keeps a stable scrollbar gutter (style.css), and how a fixed layer
// relates to that gutter while a dialog locks scrolling differs between
// scrollbar modes (always shown or overlay) and Chrome versions; 100vw is
// not reliable either. So measure where each layer's right edge landed when
// it mounts, and move it out by any gap. offsetLeft and offsetWidth ignore
// the slide-in transform.
const SELECTOR = '[data-slot="sheet-overlay"], [data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"], [data-slot="sheet-content"][data-side="right"]'

function fit(el: HTMLElement) {
  el.style.right = ""
  const gap = window.innerWidth - (el.offsetLeft + el.offsetWidth)
  if (gap > 0 && gap < 40) el.style.right = `${-gap}px`
}

export function startEdgeFix() {
  const seen = new WeakSet<HTMLElement>()
  const scan = () => {
    for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
      if (seen.has(el)) continue
      seen.add(el)
      requestAnimationFrame(() => fit(el))
    }
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true })
  window.addEventListener("resize", () => document.querySelectorAll<HTMLElement>(SELECTOR).forEach(fit))
}
