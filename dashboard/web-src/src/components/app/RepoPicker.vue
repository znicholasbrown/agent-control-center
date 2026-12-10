<script setup lang="ts">
// Repos for a new project: the chosen ones as a list, then a combobox that
// searches the repos of every project and takes any other remote URL that
// you type or paste ("Add <url>").
import { computed, ref } from "vue"
import { ChevronsUpDown, Plus, Search, X } from "@lucide/vue"
import { ListboxFilter } from "reka-ui"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface KnownRepo { name: string; remote: string; projects: string[] }

const props = defineProps<{ known: KnownRepo[] }>()
const model = defineModel<string[]>({ required: true })
const open = ref(false)
const query = ref("")

const repoName = (remote: string) => remote.trim().replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") ?? ""
const nameOf = (remote: string) => props.known.find((k) => k.remote === remote)?.name ?? repoName(remote)
// The picker filters its own list: the shared Command hides a group that
// appears after a search starts, and the "Add" group does exactly that.
const choices = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.known.filter((k) => !model.value.includes(k.remote) && (!q || `${k.name} ${k.remote}`.toLowerCase().includes(q)))
})
// A typed remote that is not in the list yet: a URL or host:path, so a plain
// search word is not offered as a repo.
const typed = computed(() => {
  const q = query.value.trim()
  return q && /[:/]/.test(q) && !/\s/.test(q) && !props.known.some((k) => k.remote === q) && !model.value.includes(q) ? q : null
})

function add(remote: string) {
  if (!model.value.includes(remote)) model.value = [...model.value, remote]
  query.value = ""
  open.value = false
}
function onOpen(o: boolean) {
  open.value = o
  if (!o) query.value = ""
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <ul v-if="model.length" class="flex flex-col divide-y rounded-lg border">
      <li v-for="r in model" :key="r" class="flex items-center gap-3 py-2 pr-1.5 pl-3">
        <div class="min-w-0 flex-1">
          <p class="truncate font-medium">{{ nameOf(r) }}</p>
          <p class="truncate font-mono text-xs text-muted-foreground">{{ r }}</p>
        </div>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button type="button" variant="ghost" size="icon-sm" :aria-label="`Remove ${nameOf(r)}`" @click="model = model.filter((x) => x !== r)"><X /></Button>
          </TooltipTrigger>
          <TooltipContent>Remove this repo</TooltipContent>
        </Tooltip>
      </li>
    </ul>

    <Popover :open="open" @update:open="onOpen">
      <PopoverTrigger as-child>
        <Button type="button" variant="outline" role="combobox" aria-label="Add a repo" :aria-expanded="open" class="w-full justify-between font-normal text-muted-foreground">
          <span class="flex items-center gap-2"><Plus />Add a repo</span><ChevronsUpDown class="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent class="w-(--reka-popover-trigger-width) p-0" align="start">
        <Command>
          <div class="p-2 pb-1">
            <InputGroup class="bg-input/30 border-input/30 h-10! rounded-lg! shadow-none! *:data-[slot=input-group-addon]:pl-2!">
              <ListboxFilter v-model="query" auto-focus aria-label="Search repos, or paste a remote URL"
                placeholder="Search, or paste a remote URL" class="w-full text-sm outline-hidden" />
              <InputGroupAddon><Search class="size-4 shrink-0 opacity-50" /></InputGroupAddon>
            </InputGroup>
          </div>
          <CommandList class="max-h-72">
            <p v-if="!typed && !choices.length" class="px-3 py-6 text-center text-sm text-muted-foreground">No repos match. Paste a remote URL to add one.</p>
            <CommandGroup v-if="typed" heading="New">
              <CommandItem :value="typed" @select="add(typed!)">
                <Plus />
                <span class="flex min-w-0 flex-col">
                  <span class="truncate">Add {{ repoName(typed) || typed }}</span>
                  <span class="truncate font-mono text-xs text-muted-foreground">{{ typed }}</span>
                </span>
              </CommandItem>
            </CommandGroup>
            <CommandGroup v-if="choices.length" heading="Repos in your projects">
              <CommandItem v-for="k in choices" :key="k.remote" :value="`${k.name} ${k.remote}`" @select="add(k.remote)">
                <span class="flex min-w-0 flex-col">
                  <span class="truncate">{{ k.name }}</span>
                  <span class="truncate font-mono text-xs text-muted-foreground">{{ k.remote }}</span>
                </span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  </div>
</template>
