<script setup lang="ts">
// One file in a panel list: its icon, its name (the search match marked),
// and the folder it is in. With `place`, a worktree file also shows its
// worktree, for lists that mix worktrees. The row is a button with a hover
// background, not a link: no underline. Extra columns (action icon, time,
// close) go in the slot, after the button, so they stay their own targets.
// A row can be dragged onto the message box to attach the file. A
// `deleted` file has its name struck through and cannot be dragged.
import { computed } from "vue"
import { GitBranch } from "@lucide/vue"
import FileIcon from "./FileIcon.vue"
import { fileName, folderOf, locate, splitMatch } from "@/lib/files"

const props = defineProps<{ path: string; project: string; query?: string; place?: boolean; active?: boolean; edited?: boolean; deleted?: boolean }>()
defineEmits<{ open: [path: string] }>()
const where = computed(() => locate(props.path, props.project))
function onDragStart(e: DragEvent) {
  e.dataTransfer?.setData("application/x-acc-path", props.path)
  e.dataTransfer?.setData("text/plain", props.path)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"
}
const parts = computed(() => splitMatch(fileName(props.path), props.query?.trim() ?? ""))
</script>

<template>
  <div class="group/row flex min-w-0 items-center gap-1 rounded-md pr-1 hover:bg-muted/70 has-focus-visible:bg-muted/70"
    :class="active && 'bg-muted'">
    <button type="button" data-row :aria-current="active ? 'true' : undefined" :title="path"
      class="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :draggable="!deleted" @dragstart="onDragStart" @click="$emit('open', path)">
      <FileIcon :path="path" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="truncate" :class="[active && 'font-medium', deleted && 'line-through']">{{ parts[0] }}<mark class="rounded-[2px] bg-state-paused/25 text-inherit">{{ parts[1] }}</mark>{{ parts[2] }}</span>
          <span v-if="deleted" class="sr-only">(deleted)</span>
          <span v-if="edited" class="size-1.5 shrink-0 rounded-full bg-foreground/70" aria-hidden="true" />
          <span v-if="edited" class="sr-only">(edited)</span>
        </span>
        <span class="flex min-w-0 items-center gap-1.5 font-mono text-[13px] text-muted-foreground">
          <span v-if="place && where.worktree" class="inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-ref px-1 text-ref-foreground">
            <GitBranch class="size-2.5" aria-hidden="true" />{{ where.worktree }}
          </span>
          <span class="truncate">{{ folderOf(where.rel) }}</span>
        </span>
      </span>
    </button>
    <slot />
  </div>
</template>
