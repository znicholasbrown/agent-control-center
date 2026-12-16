<script setup lang="ts">
// Where an open file is, as a breadcrumb: the repo and the worktree as
// badges (for worktree files), then the folders, then the name. Long folder
// paths cut from the left, so the folders next to the name stay visible.
// The full path is in the tooltip. In a narrow header (a container query on
// FileView's header) the repo, then the folders, then the worktree hide.
import { computed } from "vue"
import { GitBranch } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fileName, folderOf, locate } from "@/lib/files"

const props = defineProps<{ path: string; project: string }>()
const where = computed(() => locate(props.path, props.project))
const folders = computed(() => folderOf(where.value.rel))
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <p tabindex="0" class="flex min-w-0 flex-1 items-center gap-1 rounded-sm font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <template v-if="where.repo">
          <span class="hidden max-w-32 shrink-0 truncate rounded-sm border px-1 text-muted-foreground @[32rem]:inline">{{ where.repo }}</span>
          <span class="hidden max-w-36 shrink items-center gap-0.5 rounded-sm bg-ref px-1 text-ref-foreground @[24rem]:inline-flex">
            <GitBranch class="size-3 shrink-0" aria-hidden="true" /><span class="truncate">{{ where.worktree }}</span>
          </span>
        </template>
        <span v-if="folders" class="hidden min-w-0 truncate text-muted-foreground [direction:rtl] @[28rem]:inline"><bdi>{{ folders }}</bdi></span>
        <span v-if="folders" class="hidden shrink-0 text-muted-foreground/60 @[28rem]:inline" aria-hidden="true">/</span>
        <span class="min-w-0 truncate font-medium text-foreground">{{ fileName(path) }}</span>
      </p>
    </TooltipTrigger>
    <TooltipContent>{{ path }}</TooltipContent>
  </Tooltip>
</template>
