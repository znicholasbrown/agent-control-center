<script setup lang="ts">
// "Attach task": a searchable list of the project's active tasks that are not
// attached yet. Picking one emits its id ("project/task").
import { computed, ref } from "vue"
import { Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { plain } from "@/lib/format"
import { activeTasks } from "@/lib/store"

const props = withDefaults(defineProps<{ project: string | null; attached: string[]; disabled?: boolean; variant?: "outline" | "ghost" }>(), { variant: "outline" })
const emit = defineEmits<{ pick: [task: string] }>()
const open = ref(false)
const choices = computed(() => (props.project ? activeTasks(props.project).filter((t) => !props.attached.includes(t.id)) : []))
function pick(id: string) {
  open.value = false
  emit("pick", id)
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" :variant="variant" size="sm" :class="variant === 'ghost' && 'text-muted-foreground'" :disabled="disabled || !project"><Plus />Attach task</Button>
    </PopoverTrigger>
    <PopoverContent class="w-80 p-0" align="start">
      <Command>
        <CommandInput placeholder="Search tasks" />
        <CommandList class="max-h-72">
          <CommandEmpty>No active tasks to attach</CommandEmpty>
          <CommandGroup>
            <CommandItem v-for="t in choices" :key="t.id" :value="`${t.id} ${plain(t.title)}`" @select="pick(t.id)">
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{{ plain(t.title) }}</span>
                <span class="truncate font-mono text-xs text-muted-foreground">{{ t.task }}</span>
              </span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</template>
