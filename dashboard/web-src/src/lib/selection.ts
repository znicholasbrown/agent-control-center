// The selected rows (goal ids, which hold a "/", and session ids, which do not) for the selection bar. Leaving the
// page or switching a Goals tab clears it, so an action never applies to
// rows the user can no longer see.
import { computed, ref, watch } from "vue"
import { router } from "./ui"

export const selection = ref(new Set<string>())
export const selecting = computed(() => selection.value.size > 0)

export const isSelected = (id: string) => selection.value.has(id)
export function setSelected(ids: string[], on: boolean) {
  const s = new Set(selection.value)
  for (const id of ids) {
    if (on) s.add(id)
    else s.delete(id)
  }
  selection.value = s
}
export const clearSelection = () => { if (selection.value.size) selection.value = new Set() }

watch(() => [router.currentRoute.value.path, router.currentRoute.value.query.tab], clearSelection)
