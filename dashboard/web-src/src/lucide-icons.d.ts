// @lucide/vue's icon index has no type file of its own; each export is a component.
declare module "@lucide/vue/dist/esm/icons/index.mjs" {
  import type { Component } from "vue"
  const icons: Record<string, Component>
  export = icons
}
