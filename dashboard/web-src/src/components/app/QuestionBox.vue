<script setup lang="ts">
// An agent's questions at the top of the message box (ChatComposer): a tab for
// each question (a check mark once it has an answer; no tabs for one question),
// the question, its choices, and a line above the text input. The text input
// is your own answer to the question that shows. Enter on a choice picks it;
// on a picked choice it goes on (next). A picked choice's preview shows under it.
import { computed, nextTick, ref, watch } from "vue"
import { Check } from "@lucide/vue"
import { Kbd } from "@/components/ui/kbd"
import { isAnswered, type Answer } from "@/lib/questions"
import type { Question } from "@/lib/types"

const props = defineProps<{
  questions: Question[]
  answers: Answer[]
  /** The number keys pick choices (the Queue): each choice shows its key. */
  numberKeys?: boolean
  disabled?: boolean
}>()
const tab = defineModel<number>("tab", { required: true })
const emit = defineEmits<{ pick: [label: string]; next: [] }>()
const q = computed(() => props.questions[tab.value])
const picked = (label: string) => props.answers[tab.value]?.picks.includes(label) ?? false

function onEnter(e: KeyboardEvent, label: string) {
  if (!picked(label)) return   // the button's own click picks it
  e.preventDefault()
  emit("next")
}

// The choices of the last question go away with their focus: it stays in the group.
const group = ref<HTMLElement | null>(null)
watch(tab, async () => {
  const had = !!group.value?.contains(document.activeElement)
  await nextTick()
  if (group.value) group.value.scrollTop = 0
  if (had) group.value?.focus()
}, { flush: "pre" })
</script>

<template>
  <div class="-mx-2 -mt-2 flex flex-col border-b">
    <nav v-if="questions.length > 1" aria-label="Questions" class="flex overflow-x-auto border-b px-2 [scrollbar-width:none]">
      <button v-for="(x, i) in questions" :key="i" type="button" :aria-current="i === tab ? 'true' : undefined"
        class="relative flex h-9 shrink-0 items-center gap-1.5 px-2.5 text-[13px] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        :class="i === tab ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'" @click="tab = i">
        <span class="max-w-48 truncate">{{ x.header || `Question ${i + 1}` }}</span>
        <Check v-if="isAnswered(answers[i])" class="size-3.5" role="img" aria-label="Answered" />
        <span v-if="i === tab" aria-hidden="true" class="absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />
      </button>
    </nav>
    <div ref="group" role="group" :aria-label="q.question" tabindex="-1" class="flex max-h-[45vh] flex-col gap-1 overflow-y-auto p-2 outline-none"
      @keydown.enter.self.prevent="emit('next')">
      <p class="px-2 py-1 text-sm font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{{ q.question }}</p>
      <div v-for="(c, i) in q.choices" :key="`${tab}:${i}`">
        <button type="button" :aria-pressed="picked(c.label)" :disabled="disabled"
          class="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          :class="picked(c.label) && 'bg-muted'" @click="emit('pick', c.label)" @keydown.enter="onEnter($event, c.label)">
          <span aria-hidden="true" class="mt-0.5 flex size-4 shrink-0 items-center justify-center border"
            :class="[q.multi ? 'rounded-[4px]' : 'rounded-full', picked(c.label) ? 'border-foreground bg-foreground text-background' : 'border-muted-foreground/50']">
            <Check v-if="picked(c.label)" class="size-3" />
          </span>
          <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span class="block font-medium">{{ c.label }}</span>
            <span v-if="c.description" class="block text-[13px] text-muted-foreground">{{ c.description }}</span>
          </span>
          <Kbd v-if="numberKeys && i < 9">{{ i + 1 }}</Kbd>
        </button>
        <pre v-if="c.preview && picked(c.label)" tabindex="0" :aria-label="`Preview of ${c.label}`"
          class="mt-1 mb-1 ml-8 max-h-60 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">{{ c.preview }}</pre>
      </div>
    </div>
  </div>
</template>
