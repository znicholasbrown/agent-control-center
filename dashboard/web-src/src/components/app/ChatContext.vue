<script setup lang="ts">
// The chat panel's Context tab: the attached goals (each with its status and
// who attached it; Attach goal adds one of the project's active goals, the
// row menu detaches), the chat's own sessions (state, harness, tokens, and
// the notes switch), the other live sessions on those goals or their
// worktrees, and the goals' worktrees with their changed files.
import { computed, ref } from "vue"
import { RouterLink } from "vue-router"
import { Info, Unlink } from "@lucide/vue"
import { Switch } from "@/components/ui/switch"
import AttachGoalButton from "./AttachGoalButton.vue"
import IconTip from "./IconTip.vue"
import StateGlyph from "./StateGlyph.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import { SESSION, plural } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { sessionTitle } from "@/lib/sessions"
import { SESSION_GLYPH } from "@/lib/chat-state"
import { sessions, goalById, worktreeById } from "@/lib/store"
import { itemTo, open } from "@/lib/ui"
import { agentLabel, findSession, relatedSessions, sessionTokens } from "@/lib/chat"
import { setIsolated } from "@/lib/dispatch"
import { attachGoal, detachGoal } from "@/lib/chats"
import type { ChatLog } from "@/lib/types"

const props = defineProps<{ log: ChatLog }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
const chatId = computed(() => props.log.chat.chat_id)

const attached = computed(() => props.log.goals.map((a) => ({ ...a, row: goalById.value.get(a.goal) })))
const slug = (goal: string) => goal.split("/").slice(1).join("/") || goal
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
const attach = (goal: string) => run(() => attachGoal(chatId.value, goal))
const menu = (goal: string): MenuItem[] => [
  ...(goalById.value.has(goal) ? [{ label: "Open goal", icon: ACTION_ICON.goal, run: () => open("goal", goal) }] : []),
  { label: "Detach", icon: Unlink, danger: true, run: () => void run(() => detachGoal(chatId.value, goal)) },
]

// The chat's own sessions: each log with its session row, when the row is on the page.
const own = computed(() => props.log.sessions.map((x) => ({ log: x, row: findSession(sessions.value, x.meta.dispatch_id) })))
const stateOf = (o: (typeof own.value)[number]) => {
  const st = o.log.running ? "working" : o.log.stale ? "lost" : o.row ? o.row.state : "idle"
  return { ...SESSION[st], glyph: SESSION_GLYPH[st] }
}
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
  props.log.goals.map((a) => a.goal),
  worktrees.value.map((w) => w.id),
  own.value.flatMap((o) => (o.row ? [o.row.id] : [])),
))
</script>

<template>
  <div class="flex flex-col gap-6 p-4 text-sm">
    <section aria-labelledby="ctx-goals-h" class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <h3 id="ctx-goals-h" class="text-xs font-medium text-muted-foreground">Goals</h3>
        <span class="ml-auto"><AttachGoalButton :project="log.chat.project" :attached="log.goals.map((a) => a.goal)" :disabled="busy" @pick="attach" /></span>
      </div>
      <p v-if="!attached.length" class="text-muted-foreground">No goals attached</p>
      <ul v-else class="flex flex-col gap-2">
        <li v-for="a in attached" :key="a.goal" class="flex items-start gap-2 rounded-lg border p-3">
          <div class="min-w-0 flex-1">
            <RouterLink v-if="a.row" :to="itemTo('goal', a.goal)" class="block truncate -mx-1 rounded-sm px-1 font-mono text-xs outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ slug(a.goal) }}</RouterLink>
            <p v-else class="truncate font-mono text-xs">{{ slug(a.goal) }}</p>
            <p class="mt-1 text-xs text-muted-foreground">{{ a.row ? `${a.row.status_raw} · ` : "" }}{{ by(a.by) }}</p>
          </div>
          <RowMenu :items="menu(a.goal)" :label="`More actions for ${slug(a.goal)}`" />
        </li>
      </ul>
    </section>

    <section aria-labelledby="ctx-sessions-h" class="flex flex-col gap-2">
      <h3 id="ctx-sessions-h" class="text-xs font-medium text-muted-foreground">Sessions</h3>
      <p v-if="!own.length" class="text-muted-foreground">No sessions yet</p>
      <ul v-else class="flex flex-col gap-3">
        <li v-for="o in own" :key="o.log.meta.dispatch_id" class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2">
            <StateGlyph :glyph="stateOf(o).glyph" :label="stateOf(o).label" />
            <RouterLink v-if="o.row" :to="itemTo('session', o.row.id)" class="-mx-1 rounded-sm px-1 font-medium outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ agentLabel(o.log.meta.agent) }}</RouterLink>
            <span v-else class="font-medium">{{ agentLabel(o.log.meta.agent) }}</span>
            <span class="text-muted-foreground">{{ stateOf(o).label }}</span>
          </div>
          <p class="pl-5.5 text-xs text-muted-foreground tabular-nums">
            {{ count(sessionTokens(o.log.items).input) }} input, {{ count(sessionTokens(o.log.items).output) }} output, {{ count(sessionTokens(o.log.items).cache_read) }} cache read tokens
          </p>
          <div class="flex items-center gap-2 pl-5.5">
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
            <StateGlyph :glyph="SESSION_GLYPH[s.state]" :label="SESSION[s.state].label" />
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
