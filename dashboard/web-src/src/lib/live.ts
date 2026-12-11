// When the page holds its events stream open. The server fetches from GitHub
// only while some page holds a stream open, so a hidden tab must hold none:
// not the current stream, and not one that a pending reconnect opens later.
export interface LiveDeps {
  hidden(): boolean
  isOpen(): boolean
  open(): void
  close(): void
  setTimeout(fn: () => void, ms: number): number
  clearTimeout(id: number): void
}

export const RECONNECT_MS = 60_000

export function liveControl(d: LiveDeps) {
  let retry: number | undefined
  const cancelRetry = () => {
    if (retry !== undefined) d.clearTimeout(retry)
    retry = undefined
  }
  return {
    /** The tab is hidden: close the stream and drop any pending reconnect. */
    pause() {
      cancelRetry()
      d.close()
    },
    /** The tab is visible: open a stream unless one is open. */
    resume() {
      cancelRetry()
      if (!d.isOpen()) d.open()
    },
    /** The stream failed: close it and try again later, once, if the tab is visible then. */
    failed() {
      d.close()
      if (retry !== undefined) return
      retry = d.setTimeout(() => {
        retry = undefined
        if (!d.hidden() && !d.isOpen()) d.open()
      }, RECONNECT_MS)
    },
  }
}
