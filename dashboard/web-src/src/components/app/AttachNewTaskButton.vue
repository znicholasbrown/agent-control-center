<script setup lang="ts">
// The "New task" button under the Attach task list. It sits outside the list,
// so it stays in view however long the list is and whatever the search is. It
// passes the search text on, so the dialog can start with it as the task's name.
import { Plus } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { useCommand } from "@/components/ui/command"

const emit = defineEmits<{ create: [name: string] }>()
const { filterState } = useCommand()
</script>

<template>
  <div class="border-t p-1">
    <Button type="button" variant="ghost" size="sm" class="w-full justify-start" @click="emit('create', filterState.search.trim())">
      <Plus />New task
    </Button>
  </div>
</template>
