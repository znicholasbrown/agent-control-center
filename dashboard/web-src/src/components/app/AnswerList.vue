<script setup lang="ts">
// Your answers to an agent's questions, as they show in your message: a check
// mark for each pick, then your own text. More than one question: each has its
// name (its short name, else its text) above.
import { Check } from "@lucide/vue"
import type { Answer } from "@/lib/questions"
import type { Question } from "@/lib/types"

defineProps<{ questions: Question[]; answers: Answer[] }>()
</script>

<template>
  <ul class="flex flex-col gap-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
    <li v-for="(q, i) in questions" :key="i">
      <p v-if="questions.length > 1" class="truncate text-xs text-muted-foreground" :title="q.question">{{ q.header || q.question }}</p>
      <p v-for="p in answers[i].picks" :key="p" class="flex items-start gap-1.5"><Check class="mt-1 size-3.5 shrink-0" aria-hidden="true" /><span class="min-w-0">{{ p }}</span></p>
      <p v-if="answers[i].other" class="whitespace-pre-wrap">{{ answers[i].other }}</p>
      <p v-else-if="!answers[i].picks.length" class="text-muted-foreground">No answer</p>
    </li>
  </ul>
</template>
