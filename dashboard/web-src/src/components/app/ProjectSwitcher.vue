<script setup lang="ts">
// The project filter at the left of the tab row: All projects, or one active
// project. It filters the session cards of the New session screen, never the
// tabs. Narrow windows show the icon only; the tooltip has the name.
import { computed, ref, watch } from "vue"
import { Folders } from "@lucide/vue"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ProjectIcon from "./ProjectIcon.vue"
import { activeProjects, focusProject } from "@/lib/session-tabs"

const ALL_LABEL = "All projects"
// A select item cannot have an empty value, and no project slug starts with "*".
const ALL = "*all"
const value = computed({
  get: () => focusProject.value ?? ALL,
  set: (v: string) => { focusProject.value = v === ALL ? null : v },
})
const chosen = computed(() => activeProjects.value.find((p) => p.slug === focusProject.value))
const open = ref(false)
// The tooltip closes when the list opens: it would cover the first items.
const tip = ref(false)
watch(open, () => { tip.value = false })
</script>

<template>
  <Tooltip :open="tip && !open" @update:open="tip = $event">
    <!-- The tooltip anchors to this box: around the trigger itself it would take the list's anchor. -->
    <TooltipTrigger as-child>
      <div class="flex shrink-0 items-center border-r px-1">
        <Select v-model="value" v-model:open="open">
          <SelectTrigger variant="ghost" size="sm" class="max-w-44 text-[12.5px]" :aria-label="chosen?.name ?? ALL_LABEL">
            <SelectValue>
              <span class="flex min-w-0 items-center gap-1.5">
                <ProjectIcon v-if="chosen" :project="chosen" />
                <Folders v-else aria-hidden="true" />
                <span class="truncate max-md:hidden">{{ chosen?.name ?? ALL_LABEL }}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="start" class="max-h-80">
            <SelectItem :value="ALL"><Folders aria-hidden="true" />{{ ALL_LABEL }}</SelectItem>
            <SelectItem v-for="p in activeProjects" :key="p.slug" :value="p.slug">
              <ProjectIcon :project="p" />{{ p.name }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    </TooltipTrigger>
    <TooltipContent>{{ chosen?.name ?? ALL_LABEL }}</TooltipContent>
  </Tooltip>
</template>
