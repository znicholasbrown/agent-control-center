<script setup lang="ts">
// The five-step track: committed, pushed, PR open, merged, released.
// Hovering or focusing it shows what each step means and where this
// worktree stands, so no page needs a permanent legend.
import { computed } from "vue"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { STEPS, STEP_HELP, STEP_MARK, trackModel, type StepStyle } from "@/lib/format"
import { repoOf } from "@/lib/store"
import type { Worktree } from "@/lib/types"

const props = withDefaults(defineProps<{ worktree: Worktree; size?: "sm" | "lg"; showLabel?: boolean }>(), {
  size: "sm",
  showLabel: true,
})
const model = computed(() => trackModel(props.worktree, repoOf(props.worktree)))
const SPECIAL: [StepStyle, number, string][] = [
  ["half", 3, "Merged into a stacked branch, not yet into the default branch."],
  ["draft", 2, "Draft PR."],
  ["bad", 2, "PR closed without merging, or remote branch deleted."],
  ["na", 4, "The repo has no releases, so merged is the last step."],
  ["unknown", 4, "Unknown: a check could not run."],
]

function stepClass(style: StepStyle, i: number) {
  switch (style) {
    case "on": return STEP_MARK[i]
    case "half": return "bg-[linear-gradient(90deg,var(--track-merged)_50%,transparent_50%)] ring-1 ring-inset ring-track-merged"
    case "draft": return "outline-[1.5px] outline-dashed outline-track-pr -outline-offset-[1.5px]"
    case "bad": return "bg-track-bad"
    case "na": return "outline-1 outline-dotted outline-track-empty -outline-offset-1"
    case "unknown": return "bg-[repeating-linear-gradient(135deg,var(--track-empty)_0_1.5px,transparent_1.5px_4px)]"
    default: return "ring-1 ring-inset ring-track-empty"
  }
}
</script>

<template>
  <div v-if="size === 'lg'" class="grid grid-cols-5 gap-1.5">
    <div v-for="(name, i) in STEPS" :key="name" class="flex flex-col gap-1.5 text-xs"
      :class="i < model.reached ? 'text-foreground' : 'text-muted-foreground'">
      <span class="h-2.5 rounded-sm" :class="stepClass(model.steps[i], i)" />
      {{ name }}
    </div>
    <p class="col-span-5 mt-1 text-sm">{{ model.full }}</p>
  </div>

  <HoverCard v-else :open-delay="250" :close-delay="80">
    <HoverCardTrigger as-child>
      <span class="relative z-10 inline-flex min-w-0 items-center gap-2.5" role="img" :aria-label="`Progress: ${model.full}`">
        <span class="inline-grid shrink-0 grid-cols-5 gap-[3px]">
          <span v-for="(s, i) in model.steps" :key="i" class="h-2 w-[18px] rounded-[2px]" :class="stepClass(s, i)" />
        </span>
        <span v-if="showLabel" class="truncate text-xs text-muted-foreground">{{ model.label }}</span>
      </span>
    </HoverCardTrigger>
    <HoverCardContent class="w-72" side="top" align="start">
      <p class="text-sm font-medium">{{ model.full }}</p>
      <span class="mt-1.5 inline-grid grid-cols-5 gap-[3px]" aria-hidden="true">
        <span v-for="(s, i) in model.steps" :key="i" class="h-2 w-[18px] rounded-[2px]" :class="stepClass(s, i)" />
      </span>
      <p class="mt-3 border-t pt-2 text-xs font-medium text-muted-foreground">Key</p>
      <ol class="mt-1 flex flex-col gap-1">
        <li v-for="(name, i) in STEPS" :key="name" class="flex items-start gap-2 text-xs">
          <span class="mt-1 h-2 w-[18px] shrink-0 rounded-[2px]" :class="stepClass('on', i)" />
          <span><span class="font-medium">{{ name }}.</span> {{ STEP_HELP[i] }}</span>
        </li>
      </ol>
      <ul class="mt-2 flex flex-col gap-1 text-xs">
        <li v-for="[style, i, text] in SPECIAL" :key="text" class="flex items-start gap-2">
          <span class="mt-1 h-2 w-[18px] shrink-0 rounded-[2px]" :class="stepClass(style, i)" />{{ text }}
        </li>
        <li class="flex items-start gap-2">
          <span class="mt-1 h-2 w-[18px] shrink-0 rounded-[2px]" :class="stepClass('off', 0)" />Not reached yet.
        </li>
      </ul>
    </HoverCardContent>
  </HoverCard>
</template>
