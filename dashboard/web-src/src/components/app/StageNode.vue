<script setup lang="ts">
// One node of the goal's worktree graph (spec 7): the stage's shape from
// STAGE_SHAPE (the session card's shapes, larger), an outlined disc for a
// draft PR, and with `stacked` a second shape behind it for a folded stack.
// Decoration only: the row or count around it names the stage.
import { computed } from "vue"
import { STAGE_SHAPE, type Stage } from "@/lib/worktree-stage"

const props = defineProps<{ stage: Stage; draft?: boolean; stacked?: boolean }>()

/** Hollow shapes get the page color inside, so the shape behind a stacked node does not show through. */
const shape = computed(() => (props.stage === "open" && props.draft
  ? "border-2 border-track-pr bg-track-pr bg-clip-content p-[2px]"
  : STAGE_SHAPE[props.stage]))
const hollow = computed(() => !(props.stage === "open" && props.draft) && ["local", "pushed", "closed"].includes(props.stage))
</script>

<template>
  <span class="relative inline-flex size-3.5 shrink-0" aria-hidden="true">
    <span v-if="stacked" class="absolute inset-0 translate-x-[3px] -translate-y-[3px] rounded-full" :class="[shape, hollow && 'bg-background']" />
    <!-- An edge in the page color keeps two solid discs of one color apart. -->
    <span class="relative size-3.5 rounded-full" :class="[shape, hollow && 'bg-background', stacked && 'ring-[1.5px] ring-background']" />
  </span>
</template>
