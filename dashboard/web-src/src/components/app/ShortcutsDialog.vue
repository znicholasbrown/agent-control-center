<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { shortcutsOpen } from "@/lib/ui"

const KEYS: [string[], string][] = [
  [["⌘", "K"], "Go to"],
  [["J"], "Next row"],
  [["K"], "Previous row"],
  [["Enter"], "Open the row"],
  [["X"], "Select the row (for actions on many rows)"],
  [["E"], "Archive the session, or the selected ones"],
  [["Esc"], "Close"],
  [["/"], "Filter (type is: or repo: for suggestions)"],
  [["G", "Q"], "Queue"],
  [["G", "T"], "Goals"],
  [["G", "W"], "Worktrees"],
  [["G", "R"], "Releases"],
  [["G", "S"], "Sessions"],
  [["G", "P"], "Projects"],
  [["R"], "Refresh"],
  [["⌥", "1–9"], "Session tab 1 to 9"],
  [["⌥", "["], "Previous session tab"],
  [["⌥", "]"], "Next session tab"],
  [["?"], "Keyboard shortcuts"],
]
</script>

<template>
  <Dialog v-model:open="shortcutsOpen">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription class="sr-only">Keys that work outside text fields; the session tab keys work in them too</DialogDescription>
      </DialogHeader>
      <dl class="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
        <template v-for="[keys, what] in KEYS" :key="what">
          <dt class="flex gap-1"><Kbd v-for="k in keys" :key="k">{{ k }}</Kbd></dt>
          <dd>{{ what }}</dd>
        </template>
      </dl>
    </DialogContent>
  </Dialog>
</template>
