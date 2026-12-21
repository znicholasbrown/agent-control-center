<script setup lang="ts">
// "Attach goal": a searchable list of the project's goals that are not attached
// yet, in groups: Active, Paused, Needs cleanup (lib/chat.ts attachGroups).
// Picking one emits its id ("project/goal"); attaching a paused goal makes it
// active. "New goal" opens the New goal dialog with this project fixed, and the
// new goal is picked when it exists.
import { computed, ref } from "vue"
import { Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import AttachNewGoalButton from "./AttachNewGoalButton.vue"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { plain } from "@/lib/format"
import { attachGroups } from "@/lib/chat"
import { goals } from "@/lib/store"
import { openNewGoal } from "@/lib/ui"

const props = withDefaults(defineProps<{ project: string | null; attached: string[]; disabled?: boolean; variant?: "outline" | "ghost" }>(), { variant: "outline" })
const emit = defineEmits<{ pick: [goal: string] }>()
const open = ref(false)
const groups = computed(() => (props.project ? attachGroups(goals.value, props.project, props.attached) : []))
function pick(id: string) {
  open.value = false
  emit("pick", id)
}
function create(name: string) {
  open.value = false
  openNewGoal({ project: props.project, fixed: true, name, onCreated: (id) => emit("pick", id) })
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" :variant="variant" size="sm" :class="variant === 'ghost' && 'text-muted-foreground'" :disabled="disabled || !project"><Plus />Attach goal</Button>
    </PopoverTrigger>
    <PopoverContent class="w-80 p-0" align="start">
      <Command>
        <CommandInput placeholder="Search goals" />
        <CommandList class="max-h-72">
          <CommandEmpty>No goals to attach</CommandEmpty>
          <CommandGroup v-for="g in groups" :key="g.title" :heading="g.title">
            <CommandItem v-for="t in g.goals" :key="t.id" :value="`${t.id} ${plain(t.title)}`" @select="pick(t.id)">
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{{ plain(t.title) }}</span>
                <span class="truncate font-mono text-xs text-muted-foreground">{{ t.goal }}</span>
              </span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
        <AttachNewGoalButton @create="create" />
      </Command>
    </PopoverContent>
  </Popover>
</template>
