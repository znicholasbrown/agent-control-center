<script setup lang="ts">
// The model of the next message: one choice from a searchable list. The list
// has the harness default, the models used in this chat, the harness's
// catalog (server models.ts), and the names you typed before. When the
// search names no listed model, "Use <name>" takes it as typed; such a name
// is kept in this browser for that harness, so it is offered next time.
// The value is "" for the harness default.
import { computed, ref, watch } from "vue"
import { ChevronDown, SearchIcon } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { ListboxFilter } from "reka-ui"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { agentLabel, modelChoices, modelLabel, type ModelChoice } from "@/lib/chat"
import { fetchModels } from "@/lib/chats"

const props = defineProps<{ agent: string; used: string[]; disabled?: boolean }>()
const model = defineModel<string>({ required: true })

const catalogs = ref<Record<string, ModelChoice[]>>({})
void fetchModels().then((m) => { catalogs.value = m })
const catalog = computed(() => catalogs.value[props.agent] ?? [])

const TYPED_KEY = (agent: string) => `acc.typedModels.${agent}`
function readTyped(agent: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(TYPED_KEY(agent)) ?? "[]")
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}
const typed = ref<string[]>(readTyped(props.agent))
watch(() => props.agent, (a) => { typed.value = readTyped(a) })

// This picker filters its own lists: the Command list filters only when the
// search changes, and hides a row added after that (the "Use" row is one).
const all = computed(() => modelChoices(catalog.value, props.used, typed.value))
const open = ref(false)
const search = ref("")
watch(open, (o) => { if (!o) search.value = "" })
const groups = computed(() => {
  const q = search.value.trim().toLowerCase()
  const hit = (m: ModelChoice) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
  return { used: all.value.used.filter(hit), catalog: all.value.catalog.filter(hit), typed: all.value.typed.filter(hit) }
})
// A typed name that no listed model has as its id. A model name cannot start with "-" (the server refuses it).
const custom = computed(() => {
  const s = search.value.trim()
  if (!s || s.startsWith("-") || /\s/.test(s)) return ""
  return [...all.value.used, ...all.value.catalog, ...all.value.typed].some((m) => m.id === s) ? "" : s
})
const showDefault = computed(() => !search.value.trim() || "default model".includes(search.value.trim().toLowerCase()))
const empty = computed(() => !custom.value && !showDefault.value && !groups.value.used.length && !groups.value.catalog.length && !groups.value.typed.length)

function pick(id: string) {
  model.value = id
  open.value = false
}
function useTyped() {
  const id = custom.value
  if (!id) return
  typed.value = [id, ...typed.value.filter((x) => x !== id)].slice(0, 10)
  localStorage.setItem(TYPED_KEY(props.agent), JSON.stringify(typed.value))
  pick(id)
}
const label = computed(() => (model.value ? modelLabel(catalog.value, model.value) : "Default model"))
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" variant="ghost" size="sm" aria-label="Model" :disabled="disabled"
        class="max-w-44 font-normal text-muted-foreground aria-expanded:text-foreground">
        <span class="truncate" :class="model && 'text-foreground'">{{ label }}</span>
        <ChevronDown class="opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-80 p-0" align="end">
      <!-- The Command marks the item whose value is the chosen model. -->
      <Command :model-value="model">
        <div class="p-2 pb-1">
          <InputGroup class="h-10! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
            <ListboxFilter v-model="search" auto-focus placeholder="Search or type a model" aria-label="Search or type a model"
              class="w-full text-sm outline-hidden" />
            <InputGroupAddon><SearchIcon class="size-4 shrink-0 opacity-50" /></InputGroupAddon>
          </InputGroup>
        </div>
        <CommandList class="max-h-72">
          <p v-if="empty" class="py-6 text-center text-sm text-muted-foreground">No models</p>
          <CommandGroup v-if="custom">
            <CommandItem :value="`use:${custom}`" @select="useTyped">Use <span class="font-mono text-xs">{{ custom }}</span></CommandItem>
          </CommandGroup>
          <CommandGroup v-if="showDefault">
            <CommandItem value="" @select="pick('')">
              Default model
            </CommandItem>
          </CommandGroup>
          <CommandGroup v-if="groups.used.length" heading="Used in this chat">
            <CommandItem v-for="m in groups.used" :key="m.id" :value="m.id" @select="pick(m.id)">
              <span class="truncate">{{ m.name }}</span>
            </CommandItem>
          </CommandGroup>
          <CommandGroup v-if="groups.catalog.length" :heading="`${agentLabel(agent)} models`">
            <CommandItem v-for="m in groups.catalog" :key="m.id" :value="m.id" @select="pick(m.id)">
              <span class="min-w-0 flex-1 truncate">{{ m.name }}</span>
              <span v-if="m.name !== m.id" class="max-w-36 truncate font-mono text-xs text-muted-foreground">{{ m.id }}</span>
            </CommandItem>
          </CommandGroup>
          <CommandGroup v-if="groups.typed.length" heading="Typed before">
            <CommandItem v-for="m in groups.typed" :key="m.id" :value="m.id" @select="pick(m.id)">
              <span class="truncate font-mono text-xs">{{ m.id }}</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</template>
