// Keeps the newest message of a conversation in view while you are at the
// bottom. When you scroll up to read, new messages do not move you.
import { nextTick, type Ref } from "vue"

/** How close to the end counts as being at the bottom, in pixels. */
const NEAR = 80

export function useStickToBottom(scroller: Ref<HTMLElement | null>) {
  let atBottom = true
  return {
    /** The scroller's scroll listener. */
    onScroll() {
      const el = scroller.value
      if (el) atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR
    },
    /** Stays where the conversation goes next, before its scroll event says so (a jump to a turn). */
    release() { atBottom = false },
    /** Goes to the newest message, when you are at the bottom or with `force`. */
    async follow(force = false) {
      if (!force && !atBottom) return
      await nextTick()
      const el = scroller.value
      if (el) el.scrollTop = el.scrollHeight
      atBottom = true
    },
  }
}
