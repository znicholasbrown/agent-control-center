<script setup lang="ts">
// The chat panel's Context tab: the attached tasks (each with its status and
// who attached it; Attach task adds one of the project's active tasks, the
// row menu detaches), the chat's own sessions (state, harness, tokens, and
// the notes switch), the other live sessions on those tasks or their
// worktrees, and the tasks' worktrees with their changed files.
import { computed, ref } from "vue"
import { RouterLink } from "vue-router"
import { Info, Unlink } from "@lucide/vue"
import { Switch } from "@/components/ui/switch"
import AttachTaskButton from "./AttachTaskButton.vue"
import IconTip from "./IconTip.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import { SESSION, plural } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { sessionTitle } from "@/lib/sessions"
import { sessions, taskById, worktreeById } from "@/lib/store"
import { itemTo, open } from "@/lib/ui"
import { agentLabel, findSession, relatedSessions, sessionTokens } from "@/lib/chat"
import { setIsolated } from "@/lib/dispatch"
import { attachTask, detachTask } from "@/lib/chats"
import type { ChatLog } from "@/lib/types"

const props = defineProps<{ log: ChatLog }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
const chatId = computed(() => props.log.chat.chat_id)

const attached = computed(() => props.log.tasks.map((a) => ({ ...a, row: taskById.value.get(a.task) })))
const slug = (task: string) => task.split("/").slice(1).join("/") || task
const by = (b: string) => (b === "user" ? "attached by you" : `attached by ${agentLabel(b)}`)

const busy = ref(false)
async function run(fn: () => Promise<void>) {
  busy.value = true
  try {
    await fn()
    emit("changed")
  } catch (e) {
    emit("error", (e as Error).message)
  } finally {
    busy.value = false
  }
}
const attach = (task: string) => run(() => attachTask(chatId.value, task))
const menu = (task: string): MenuItem[] => [
  ...(taskById.value.has(task) ? [{ label: "Open task", icon: ACTION_ICON.task, run: () => open("task", task) }] : []),
  { label: "Detach", icon: Unlink, danger: true, run: () => void run(() => detachTask(chatId.value, task)) },
]

// The chat's own sessions: each log with its session row, when the row is on the page.
const own = computed(() => props.log.sessions.map((x) => ({ log: x, row: findSession(sessions.value, x.meta.dispatch_id) })))
const stateOf = (o: (typeof own.value)[number]) =>
  o.log.running ? SESSION.working : o.row ? SESSION[o.row.state] : SESSION.idle
const count = (n: number) => n.toLocaleString()
const NOTES_TIP = "Each message to this session lists the turns that other sessions in this chat ran or ended since its last message."
const isolating = ref(new Set<string>())
async function setNotes(did: string, on: boolean) {
  isolating.value = new Set(isolating.value).add(did)
  try {
    await setIsolated(did, !on)
    emit("changed")
  } catch (e) {
    emit("error", (e as Error).message)
  } finally {
    const n = new Set(isolating.value)
    n.delete(did)
    isolating.value = n
  }
}

const worktrees = computed(() => attached.value
  .map((a) => (a.row?.worktree_id ? worktreeById.value.get(a.row.worktree_id) : undefined))
  .filter((w): w is NonNullable<typeof w> => !!w))
const related = computed(() => relatedSessions(
  sessions.value.filter((s) => s.state !== "ended"),
  props.log.tasks.map((a) => a.task),
  worktrees.value.map((w) => w.id),
  own.value.flatMap((o) => (o.row ? [o.row.id] : [])),
))
</script>

<template>
  <div class="flex flex-col gap-6 p-4 text-sm">
    <section aria-labelledby="ctx-tasks-h" class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <h3 id="ctx-tasks-h" class="text-xs font-medium text-muted-foreground">Tasks</h3>
        <span class="ml-auto"><AttachTaskButton :project="log.chat.project" :attached="log.tasks.map((a) => a.task)" :disabled="busy" @pick="attach" /></span>
      </div>
      <p v-if="!attached.length" class="text-muted-foreground">No tasks attached</p>
      <ul v-else class="flex flex-col gap-2">
        <li v-for="a in attached" :key="a.task" class="flex items-start gap-2 rounded-lg border p-3">
          <div class="min-w-0 flex-1">
            <RouterLink v-if="a.row" :to="itemTo('task', a.task)" class="block truncate -mx-1 rounded-sm px-1 font-mono text-xs outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ slug(a.task) }}</RouterLink>
            <p v-else class="truncate font-mono text-xs">{{ slug(a.task) }}</p>
            <p class="mt-1 text-xs text-muted-foreground">{{ a.row ? `${a.row.status_raw} · ` : "" }}{{ by(a.by) }}</p>
          </div>
          <RowMenu :items="menu(a.task)" :label="`More actions for ${slug(a.task)}`" />
        </li>
      </ul>
    </section>

    <section aria-labelledby="ctx-sessions-h" class="flex flex-col gap-2">
      <h3 id="ctx-sessions-h" class="text-xs font-medium text-muted-foreground">Sessions</h3>
      <p v-if="!own.length" class="text-muted-foreground">No sessions yet</p>
      <ul v-else class="flex flex-col gap-3">
        <li v-for="o in own" :key="o.log.meta.dispatch_id" class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2">
            <span class="size-2 shrink-0 rounded-full" :class="stateOf(o).mark" aria-hidden="true" />
            <RouterLink v-if="o.row" :to="itemTo('session', o.row.id)" class="-mx-1 rounded-sm px-1 font-medium outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ agentLabel(o.log.meta.agent) }}</RouterLink>
            <span v-else class="font-medium">{{ agentLabel(o.log.meta.agent) }}</span>
            <span class="text-muted-foreground">{{ stateOf(o).label }}</span>
          </div>
          <p class="pl-4 text-xs text-muted-foreground tabular-nums">
            {{ count(sessionTokens(o.log.items).input) }} input, {{ count(sessionTokens(o.log.items).output) }} output, {{ count(sessionTokens(o.log.items).cache_read) }} cache read tokens
          </p>
          <div class="flex items-center gap-2 pl-4">
            <Switch :id="`notes-${o.log.meta.dispatch_id}`" :model-value="!o.log.meta.isolated" :disabled="isolating.has(o.log.meta.dispatch_id)"
              @update:model-value="(v: boolean) => setNotes(o.log.meta.dispatch_id, v)" />
            <label :for="`notes-${o.log.meta.dispatch_id}`" class="text-xs">Notes about other sessions</label>
            <IconTip :icon="Info" :label="NOTES_TIP" icon-class="size-3.5 text-muted-foreground" />
          </div>
        </li>
      </ul>
      <template v-if="related.length">
        <h4 class="mt-2 text-xs font-medium text-muted-foreground">Related sessions</h4>
        <ul class="flex flex-col gap-1.5">
          <li v-for="s in related" :key="s.id" class="flex min-w-0 items-center gap-2">
            <span class="size-2 shrink-0 rounded-full" :class="SESSION[s.state].mark" aria-hidden="true" />
            <RouterLink :to="itemTo('session', s.id)" class="-mx-1 min-w-0 truncate rounded-sm px-1 outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ sessionTitle(s) }}</RouterLink>
            <span class="ml-auto shrink-0 text-xs text-muted-foreground">{{ SESSION[s.state].label }}</span>
          </li>
        </ul>
      </template>
    </section>

    <section v-if="worktrees.length" aria-labelledby="ctx-wt-h" class="flex flex-col gap-2">
      <h3 id="ctx-wt-h" class="text-xs font-medium text-muted-foreground">Worktrees</h3>
      <ul class="flex flex-col gap-2">
        <li v-for="w in worktrees" :key="w.id" class="min-w-0">
          <RouterLink :to="itemTo('worktree', w.id)" class="block truncate -mx-1 rounded-sm px-1 font-mono text-xs outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ w.repo }} / {{ w.name }}</RouterLink>
          <p v-if="w.dirty" class="text-xs text-state-cleanup-foreground">{{ plural(w.dirty, "changed file") }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
