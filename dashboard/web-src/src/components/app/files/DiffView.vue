<script setup lang="ts">
// One file's git diff against its repo's last commit: each hunk with its
// header, and each line with its old and new line numbers. Added lines are
// green, removed lines red; the sign column says it without color too.
import { computed } from "vue"
import { parseDiff } from "@/lib/diff"

const props = defineProps<{ diff: string }>()
const rows = computed(() => parseDiff(props.diff))
const added = computed(() => rows.value.filter((r) => r.kind === "add").length)
const removed = computed(() => rows.value.filter((r) => r.kind === "del").length)
const ROW: Record<string, string> = {
  add: "bg-[color-mix(in_oklab,var(--project-green)_14%,transparent)]",
  del: "bg-[color-mix(in_oklab,var(--project-red)_14%,transparent)]",
  ctx: "",
  hunk: "bg-muted/60 text-muted-foreground",
}
const SIGN: Record<string, string> = { add: "+", del: "-", ctx: " ", hunk: "" }
</script>

<template>
  <div class="min-w-0 font-mono text-xs">
    <p class="sticky top-0 z-[1] flex gap-3 border-b bg-background px-4 py-1.5 text-muted-foreground">
      <span class="text-[var(--project-green)]">+{{ added }}</span><span class="text-[var(--project-red)]">-{{ removed }}</span>
      <span class="sr-only">{{ added }} lines added, {{ removed }} lines removed</span>
    </p>
    <table class="w-full border-collapse">
      <tbody>
        <tr v-for="(r, i) in rows" :key="i" :class="ROW[r.kind]">
          <template v-if="r.kind === 'hunk'">
            <td colspan="4" class="px-4 py-1 whitespace-pre">{{ r.text }}</td>
          </template>
          <template v-else>
            <td class="w-px px-2 text-right text-muted-foreground/70 tabular-nums select-none">{{ r.old ?? "" }}</td>
            <td class="w-px px-2 text-right text-muted-foreground/70 tabular-nums select-none">{{ r.new ?? "" }}</td>
            <td class="w-px pl-1 text-muted-foreground select-none" aria-hidden="true">{{ SIGN[r.kind] }}</td>
            <td class="pr-4 whitespace-pre-wrap [overflow-wrap:anywhere]">
              <span v-if="r.kind !== 'ctx'" class="sr-only">{{ r.kind === "add" ? "Added: " : "Removed: " }}</span>{{ r.text }}
            </td>
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>
