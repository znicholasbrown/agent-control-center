<script setup lang="ts">
// The snooze choices, anchored to the slot's element. It opens with the last
// choice focused; Up and Down move; Enter confirms.
import { computed, ref, watch } from "vue"
import { Check } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { SNOOZE_RULES, snoozeTime, type SnoozeRule } from "@/lib/queue"

const open = defineModel<boolean>("open", { required: true })
const props = defineProps<{ last: SnoozeRule }>()
const emit = defineEmits<{ pick: [rule: SnoozeRule] }>()

/** A date as the datetime-local input writes it, in local time. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
const at = ref("")
watch(open, (v) => {
  if (v) at.value = typeof props.last === "string" ? "" : local(new Date(props.last.at))
}, { immediate: true })
const valid = computed(() => !!at.value && snoozeTime({ at: at.value }, new Date()) !== null)

function pick(rule: SnoozeRule) {
  open.value = false
  emit("pick", rule)
}
function pickDate() {
  if (at.value && snoozeTime({ at: at.value }, new Date())) pick({ at: new Date(at.value).toISOString() })
}

const list = ref<HTMLElement | null>(null)
const items = () => [...(list.value?.querySelectorAll<HTMLElement>("[data-choice]") ?? [])]
function onOpenFocus(e: Event) {
  e.preventDefault()
  list.value?.querySelector<HTMLElement>("[data-selected]")?.focus()
}
function move(e: KeyboardEvent, step: number) {
  e.preventDefault()
  const all = items()
  const i = all.indexOf(document.activeElement as HTMLElement)
  all[Math.max(0, Math.min(all.length - 1, i + step))]?.focus()
}
const row = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
</script>

<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child><slot /></PopoverAnchor>
    <PopoverContent side="right" align="center" class="w-64 p-1.5" @open-auto-focus="onOpenFocus" @close-auto-focus="(e: Event) => e.preventDefault()">
      <div ref="list" class="flex flex-col" @keydown.down="move($event, 1)" @keydown.up="move($event, -1)">
        <button v-for="c in SNOOZE_RULES" :key="c.label" type="button" data-choice :data-selected="c.rule === last || undefined" :class="row" @click="pick(c.rule)">
          {{ c.label }}<Check v-if="c.rule === last" class="ml-auto size-4" aria-hidden="true" />
        </button>
        <div class="mt-1 flex flex-col gap-1 border-t px-2 pt-2 pb-1">
          <label for="snooze-until" class="flex items-center text-sm">Snooze until<Check v-if="typeof last !== 'string'" class="ml-auto size-4" aria-hidden="true" /></label>
          <div class="flex items-center gap-1">
            <input id="snooze-until" v-model="at" type="datetime-local" data-choice :data-selected="typeof last !== 'string' || undefined"
              :aria-invalid="!!at && !valid" class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive"
              @keydown.enter.prevent="pickDate" />
            <Tooltip>
              <TooltipTrigger as-child>
                <Button type="button" variant="outline" size="icon-sm" aria-label="Snooze" :disabled="!valid" @click="pickDate"><Check /></Button>
              </TooltipTrigger>
              <TooltipContent>Snooze</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
