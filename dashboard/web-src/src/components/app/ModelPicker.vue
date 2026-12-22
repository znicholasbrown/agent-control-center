<script setup lang="ts">
// The harness and model of the next message, in one menu. The trigger shows
// the harness logo and name, then the model. The list starts with Recent:
// the harness and model pairs that turns ran with most recently, across both
// harnesses and all sessions (lib/recent-models.ts), so a session can go on with
// the other harness in one click. Then one group per harness: its default model, the models used in this session, its catalog
// (server models.ts), and the names you typed before; each row shows the
// model's name and its id. Picking a row sets the harness and the model
// together, so a model never goes to the wrong harness. When the search
// names no listed model, "Use <name>" takes it as typed for the current
// harness; such a name is kept in this browser for that harness, so it is
// offered next time. The model is "" for the harness default.
import { computed, ref, watch } from "vue"
import { ChevronDown, SearchIcon } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { ListboxFilter } from "reka-ui"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import HarnessLogo from "./HarnessLogo.vue"
import { AGENTS, agentLabel, modelChoices, modelLabel, type ModelChoice } from "@/lib/chat"
import { fetchModels } from "@/lib/session-api"

const props = defineProps<{ used: Record<string, string[]>; recent?: { agent: string; model: string }[]; disabled?: boolean }>()
const agent = defineModel<string>("agent", { required: true })
const model = defineModel<string>("model", { required: true })

const catalogs = ref<Record<string, ModelChoice[]>>({})
void fetchModels().then((m) => { catalogs.value = m })

const TYPED_KEY = (a: string) => `acc.typedModels.${a}`
function readTyped(a: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(TYPED_KEY(a)) ?? "[]")
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}
const typed = ref<Record<string, string[]>>(Object.fromEntries(AGENTS.map((a) => [a, readTyped(a)])))

// This picker filters its own lists: the Command list filters only when the
// search changes, and hides a row added after that (the "Use" row is one).
const open = ref(false)
const search = ref("")
watch(open, (o) => { if (!o) search.value = "" })
const q = computed(() => search.value.trim().toLowerCase())
const hit = (m: ModelChoice) => !q.value || m.id.toLowerCase().includes(q.value) || m.name.toLowerCase().includes(q.value)
// The current harness first, so its models are at the top.
const order = computed(() => [agent.value, ...AGENTS.filter((a) => a !== agent.value)])
const groups = computed(() => order.value.map((a) => {
  const c = modelChoices(catalogs.value[a] ?? [], props.used[a] ?? [], typed.value[a] ?? [])
  const all = [...c.used, ...c.catalog, ...c.typed]
  const showDefault = !q.value || "default model".includes(q.value) || agentLabel(a).toLowerCase().includes(q.value)
  return { agent: a, all, rows: all.filter(hit), showDefault }
}))
// A typed name that no listed model of the current harness has as its id. A model name cannot start with "-" (the server refuses it).
const custom = computed(() => {
  const s = search.value.trim()
  if (!s || s.startsWith("-") || /\s/.test(s)) return ""
  return groups.value[0].all.some((m) => m.id === s) ? "" : s
})
const recentRows = computed(() => (props.recent ?? [])
  .map((r) => ({ ...r, name: modelLabel(catalogs.value[r.agent] ?? [], r.model) }))
  .filter((r) => !q.value || hit({ id: r.model, name: r.name }) || agentLabel(r.agent).toLowerCase().includes(q.value)))
const empty = computed(() => !custom.value && !recentRows.value.length && groups.value.every((g) => !g.showDefault && !g.rows.length))

function pick(a: string, id: string) {
  agent.value = a
  model.value = id
  open.value = false
}
function useTyped() {
  const id = custom.value
  if (!id) return
  const a = agent.value
  typed.value = { ...typed.value, [a]: [id, ...(typed.value[a] ?? []).filter((x) => x !== id)].slice(0, 10) }
  localStorage.setItem(TYPED_KEY(a), JSON.stringify(typed.value[a]))
  pick(a, id)
}
const label = computed(() => (model.value ? modelLabel(catalogs.value[agent.value] ?? [], model.value) : "Default model"))
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" variant="ghost" size="sm" aria-label="Harness and model" :disabled="disabled"
        class="max-w-64 gap-1.5 font-normal aria-expanded:bg-muted">
        <HarnessLogo :agent="agent" />
        <span class="shrink-0 font-medium">{{ agentLabel(agent) }}</span>
        <span class="truncate text-muted-foreground" :class="model && 'text-foreground'">{{ label }}</span>
        <ChevronDown class="opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent class="w-96 p-0" align="start">
      <!-- The Command marks the row whose value is the chosen harness and model. -->
      <Command :model-value="`${agent}:${model}`">
        <div class="p-2 pb-1">
          <InputGroup class="h-10! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
            <ListboxFilter v-model="search" auto-focus placeholder="Search or type a model" aria-label="Search or type a model"
              class="w-full text-sm outline-hidden" />
            <InputGroupAddon><SearchIcon class="size-4 shrink-0 opacity-50" /></InputGroupAddon>
          </InputGroup>
        </div>
        <CommandList class="max-h-80">
          <p v-if="empty" class="py-6 text-center text-sm text-muted-foreground">No models</p>
          <CommandGroup v-if="custom">
            <CommandItem :value="`use:${custom}`" @select="useTyped">
              <HarnessLogo :agent="agent" />Use <span class="font-mono text-xs">{{ custom }}</span>
            </CommandItem>
          </CommandGroup>
          <CommandGroup v-if="recentRows.length">
            <div class="px-2 py-1.5 text-xs font-medium text-muted-foreground">Recent</div>
            <CommandItem v-for="r in recentRows" :key="`${r.agent}:${r.model}`" :value="`recent:${r.agent}:${r.model}`" @select="pick(r.agent, r.model)">
              <HarnessLogo :agent="r.agent" />
              <span class="min-w-0 flex-1 truncate">{{ r.name }}</span>
              <span class="shrink-0 text-xs text-muted-foreground">{{ agentLabel(r.agent) }}</span>
            </CommandItem>
          </CommandGroup>
          <template v-for="g in groups" :key="g.agent">
            <CommandGroup v-if="g.showDefault || g.rows.length">
              <div class="flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                <HarnessLogo :agent="g.agent" />{{ agentLabel(g.agent) }} models
              </div>
              <CommandItem v-if="g.showDefault" :value="`${g.agent}:`" @select="pick(g.agent, '')">Default model</CommandItem>
              <CommandItem v-for="m in g.rows" :key="m.id" :value="`${g.agent}:${m.id}`" @select="pick(g.agent, m.id)">
                <span class="min-w-0 flex-1 truncate">{{ m.name }}</span>
                <span v-if="m.name !== m.id" class="max-w-44 truncate font-mono text-xs text-muted-foreground">{{ m.id }}</span>
              </CommandItem>
            </CommandGroup>
          </template>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</template>
