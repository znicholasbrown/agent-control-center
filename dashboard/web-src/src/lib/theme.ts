// Light, dark, or the system setting. shadcn themes switch on the .dark class.
import { useColorMode } from "@vueuse/core"

export const mode = useColorMode({ storageKey: "cc-theme", emitAuto: true, initialValue: "auto" })
