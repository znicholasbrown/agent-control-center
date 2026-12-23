<script setup lang="ts">
// The session panel's Context tab: the attached goals (each with its status and
// who attached it; Attach goal adds one of the project's active goals, the
// row menu detaches), where it runs (one entry per
// harness: its state, folder, turns, times, and tokens), the other open
// sessions on those goals or their worktrees, the session's turns (subagents,
// duration, date; selecting one scrolls the chat to it), and the goals'
// worktrees with their changed files.
import { computed, ref, toRef } from "vue"
import { RouterLink } from "vue-router"
import { ArrowDown, ArrowUp, Bot, DatabaseZap, Unlink, User } from "@lucide/vue"
import AttachGoalButton from "./AttachGoalButton.vue"
import IconTip from "./IconTip.vue"
import StateGlyph from "./StateGlyph.vue"
import RowMenu, { type MenuItem } from "./RowMenu.vue"
import { END_REASON, SESSION, ago, plural } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { isOpen } from "@/lib/sessions"
import { goalsOf } from "@/lib/goal-state"
import { glyphOf } from "@/lib/last-seen"
import { rowsOf } from "@/lib/session-rows"
import { SESSION_GLYPH } from "@/lib/session-state"
import { harnessSessions, sessions, goalById, now, worktreesOf } from "@/lib/store"
import { duration, shortDate, subagentGroups } from "@/lib/subagents"
import { useSubagents } from "@/lib/use-subagents"
import { turnLine, useTurns } from "@/lib/use-turns"
import { itemTo, open, sessionTo } from "@/lib/ui"
import { agentLabel, findSession, sessionTokens } from "@/lib/chat"
import { attachGoal, detachGoal } from "@/lib/session-api"
import type { SessionLogs } from "@/lib/types"

const props = defineProps<{ log: SessionLogs }>()
const emit = defineEmits<{ changed: []; error: [message: string]; "scroll-turn": [turn: string] }>()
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

// What each harness ran in this session: its log with its record, when the record is on the page.
const own = computed(() => props.log.sessions.map((x) => ({ log: x, row: findSession(harnessSessions.value, x.meta.dispatch_id) })))
const stateOf = (o: (typeof own.value)[number]) => {
  const st = o.log.running ? "working" : o.log.stale ? "lost" : o.row ? o.row.state : "idle"
  return { ...SESSION[st], glyph: SESSION_GLYPH[st] }
}
const count = (n: number) => n.toLocaleString()
// Each token count: its icon and the words for its tooltip.
const TOKENS = [
  { key: "input", icon: ArrowUp, label: "input tokens" },
  { key: "output", icon: ArrowDown, label: "output tokens" },
  { key: "cache_read", icon: DatabaseZap, label: "cache read tokens" },
] as const

const turns = useTurns(toRef(props, "log"))
const { records } = useSubagents(chatId)
const subagentsOf = computed(() => new Map(subagentGroups(records.value, turns.value.filter((t) => t.harness !== "codex")).map((g) => [g.turn, g.rows.length])))
// A turn that runs now lasts until now.
const turnRows = computed(() => turns.value.map((t) => ({
  key: t.key,
  line: turnLine(t),
  subagents: subagentsOf.value.get(t.key) ?? 0,
  took: duration(t.at, t.end === null && now.value ? Date.now() : t.until),
  date: shortDate(t.at),
})))

const worktrees = computed(() => attached.value.flatMap((a) => (a.row ? worktreesOf(a.row) : [])))
const related = computed(() => {
  const trees = new Set(worktrees.value.map((w) => w.id))
  const goals = new Set(props.log.goals.map((a) => a.goal))
  return sessions.value.filter((s) => s.id !== chatId.value && isOpen(s)
    && (goalsOf(s).some((g) => goals.has(g)) || rowsOf(s.id).some((r) => r.worktree_id !== null && trees.has(r.worktree_id))))
})
</script>

<template>
  <div class="flex flex-col gap-6 p-4 text-sm">
    <section aria-labelledby="ctx-goals-h" class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <h3 id="ctx-goals-h" class="text-xs font-medium text-muted-foreground">Goals</h3>
        <span class="ml-auto"><AttachGoalButton v-if="log.chat.project" :project="log.chat.project" :attached="log.goals.map((a) => a.goal)" :disabled="busy" @pick="attach" /></span>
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
      <h3 id="ctx-sessions-h" class="text-xs font-medium text-muted-foreground">Runs in</h3>
      <p v-if="!own.length" class="text-muted-foreground">Not started</p>
      <ul v-else class="flex flex-col gap-3">
        <li v-for="o in own" :key="o.log.meta.dispatch_id" class="flex flex-col gap-1.5">
          <div class="flex items-center gap-2">
            <StateGlyph :glyph="stateOf(o).glyph" :label="stateOf(o).label" />
            <span class="font-medium">{{ agentLabel(o.log.meta.agent) }}</span>
            <span class="text-muted-foreground">{{ stateOf(o).label }}</span>
          </div>
          <dl class="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 pl-5.5 text-xs [&_dt]:text-muted-foreground">
            <template v-if="o.row?.worktree_id">
              <dt>Worktree</dt>
              <dd class="truncate"><RouterLink :to="itemTo('worktree', o.row.worktree_id)" class="-mx-1 rounded-sm px-1 font-mono outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ o.row.worktree_id.split("/").slice(1).join("/") }}</RouterLink></dd>
            </template>
            <template v-else><dt>Folder</dt><dd class="font-mono [overflow-wrap:anywhere]">{{ o.row?.cwd ?? o.log.meta.cwd }}</dd></template>
            <template v-if="o.row">
              <dt>Turns</dt><dd>{{ o.row.turns }}<span v-if="o.row.compactions" class="text-muted-foreground">, {{ plural(o.row.compactions, "compaction") }}</span></dd>
              <dt>Started</dt><dd>{{ ago(o.row.started_at) }}</dd>
              <template v-if="o.row.ended_at"><dt>Ended</dt><dd>{{ ago(o.row.ended_at) }}<span v-if="END_REASON[o.row.end_reason ?? '']" class="text-muted-foreground">, {{ END_REASON[o.row.end_reason ?? ""] }}</span></dd></template>
            </template>
          </dl>
          <p v-if="TOKENS.some((t) => sessionTokens(o.log.items)[t.key])" class="flex flex-wrap gap-x-3 gap-y-1 pl-5.5 text-xs text-muted-foreground tabular-nums">
            <IconTip v-for="t in TOKENS" :key="t.key" :icon="t.icon" :label="`${count(sessionTokens(o.log.items)[t.key])} ${t.label}`">{{ count(sessionTokens(o.log.items)[t.key]) }}</IconTip>
          </p>
        </li>
      </ul>
      <template v-if="related.length">
        <h4 class="mt-2 text-xs font-medium text-muted-foreground">Related sessions</h4>
        <ul class="flex flex-col gap-1.5">
          <li v-for="s in related" :key="s.id" class="flex min-w-0 items-center gap-2">
            <StateGlyph :glyph="glyphOf(s)" />
            <RouterLink :to="sessionTo(s.id)" class="-mx-1 min-w-0 truncate rounded-sm px-1 outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">{{ s.title }}</RouterLink>
            <span class="ml-auto shrink-0 text-xs text-muted-foreground">{{ ago(s.last_at) }}</span>
          </li>
        </ul>
      </template>
    </section>

    <section v-if="turnRows.length" aria-labelledby="ctx-turns-h" class="flex flex-col gap-1">
      <h3 id="ctx-turns-h" class="text-xs font-medium text-muted-foreground">Turns</h3>
      <ol class="-mx-2 flex flex-col">
        <li v-for="t in turnRows" :key="t.key">
          <button type="button" class="flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            @click="emit('scroll-turn', t.key)">
            <IconTip :icon="User" label="You" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate">{{ t.line }}</span>
            <IconTip v-if="t.subagents" :icon="Bot" :label="plural(t.subagents, 'subagent')" :focusable="false" icon-class="size-3.5" class="shrink-0 text-xs tabular-nums">{{ t.subagents }}</IconTip>
            <span class="w-20 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">{{ t.took }}</span>
            <span class="w-11 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">{{ t.date }}</span>
          </button>
        </li>
      </ol>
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
