<script setup lang="ts">
// The Queue page's screen: a dim, softly blurred layer over the icon rail, the
// header, and the page background, under the cards (App.vue puts them above
// it). It goes away while you use the navigation. It takes no pointer events,
// so one click on the navigation works through it. It also tells the card's key
// tabs (inNav), which lie over the edge of the navigation, to fade out then.
import { onBeforeUnmount, onMounted } from "vue"
import { inNav } from "@/lib/queue-actions"

/** The navigation: the icon rail and the page header. */
const NAV = "[data-app-nav]"
let pointerIn = false

function update() {
  // A click leaves its link focused, so only focus that shows (from the keyboard) counts.
  // A menu opened from the navigation renders outside it; its trigger says that it is open.
  inNav.value = pointerIn
    || !!document.querySelector(`${NAV} :focus-visible, ${NAV} [aria-expanded="true"]`)
}
function onPointer(e: PointerEvent) {
  pointerIn = e.target instanceof Element && !!e.target.closest(NAV)
  update()
}
function onLeaveWindow() {
  pointerIn = false
  update()
}
// focusout fires before the focus has moved.
const onFocus = () => requestAnimationFrame(update)

onMounted(() => {
  document.addEventListener("pointerover", onPointer)
  document.documentElement.addEventListener("pointerleave", onLeaveWindow)
  document.addEventListener("focusin", onFocus)
  document.addEventListener("focusout", onFocus)
  // The page can open from a click in the rail: the pointer is still there.
  pointerIn = !!document.querySelector(`${NAV}:hover`)
  update()
})
onBeforeUnmount(() => {
  inNav.value = false
  document.removeEventListener("pointerover", onPointer)
  document.documentElement.removeEventListener("pointerleave", onLeaveWindow)
  document.removeEventListener("focusin", onFocus)
  document.removeEventListener("focusout", onFocus)
})
</script>

<template>
  <Transition appear enter-active-class="transition-opacity duration-300 ease-out" leave-active-class="transition-opacity duration-150 ease-out"
    enter-from-class="opacity-0" leave-to-class="opacity-0">
    <div v-if="!inNav" data-queue-screen aria-hidden="true" class="pointer-events-none fixed inset-0 z-[25] bg-black/35 backdrop-blur-[2px] dark:bg-black/60" />
  </Transition>
</template>
