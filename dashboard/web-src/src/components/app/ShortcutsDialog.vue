<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { shortcutsOpen } from "@/lib/ui"

const KEYS: [string[], string][] = [
  [["⌘", "K"], "Go to a view, project, task, or worktree"],
  [["J"], "Next row"],
  [["K"], "Previous row"],
  [["Enter"], "Open the details panel"],
  [["Esc"], "Close the panel or dialog"],
  [["/"], "Filter this view"],
  [["G", "A"], "Needs attention"],
  [["G", "W"], "Worktrees"],
  [["G", "R"], "Releases"],
  [["G", "S"], "Sessions"],
  [["G", "P"], "Projects"],
  [["R"], "Check worktrees and GitHub now"],
  [["?"], "Show these shortcuts"],
]
</script>

<template>
  <Dialog v-model:open="shortcutsOpen">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>Shortcuts work when the focus is not in a text field.</DialogDescription>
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
