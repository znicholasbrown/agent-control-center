<script setup lang="ts">
// The session panel's body. The main column leads with what the session needs
// (the ask, or how long the current turn has run), then the recent messages
// as a conversation: yours on the right, the agent's on the left, rendered as
// Markdown and folded when long. The side column holds the facts, grouped:
// where it runs, when, how much, and how to resume it.
// The messages come from the context file the session hook saves for
// summaries (/api/session/context); without one, the prompts and the agent's
// last reply stand in.
// A dispatched session (one the page started without a terminal) belongs to
// a chat: the panel links to it ("Open chat"), where you talk to it.
import { computed, ref, watch } from "vue"
import { Bell, Bot, ChevronDown, ChevronUp, Copy, FolderGit2, Hourglass, MessageSquare, Play, Trash2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import WorkTrack from "./WorkTrack.vue"
import WorkingRing from "./WorkingRing.vue"
import { END_REASON, SESSION, ago, plural, since, typed } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { isWaiting, sessionNeeds, sessionTitle } from "@/lib/sessions"
import { SESSION_ICON } from "@/lib/icons"
import { renderMarkdown } from "@/lib/markdown"
import { getJSON, goalById, worktreeById } from "@/lib/store"
import { continueInChat, copy, removeSessions } from "@/lib/actions"
import { canContinueInChat } from "@/lib/chat-search"
import BusyButton from "./BusyButton.vue"
import { chatTo, itemTo } from "@/lib/ui"
import { RouterLink } from "vue-router"
import type { Session } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const s = computed(() => props.session)
const waiting = computed(() => isWaiting(s.value))
const working = computed(() => s.value.state === "working")
const needs = computed(() => sessionNeeds(s.value))
const goal = computed(() => [...goalById.value.values()].find((t) => t.goal && t.sessions.includes(s.value.id)))
const wt = computed(() => (s.value.worktree_id ? worktreeById.value.get(s.value.worktree_id) : undefined))
const clock = useSecondClock()
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "")

interface Msg { who: "user" | "agent"; text: string }
const messages = ref<Msg[] | null>(null)
const savedAt = ref<string | null>(null)
const open = ref(new Set<string>())
const LONG = 600

const chatId = computed(() => s.value.dispatch?.chat_id ?? null)
const adoptable = computed(() => canContinueInChat(s.value))
const adopting = ref(false)
async function adopt() {
  adopting.value = true
  try { await continueInChat(s.value) } finally { adopting.value = false }
}

// Refetch when the session changes, or when it records something new.
watch(() => [s.value.id, s.value.last_activity], async ([id]) => {
  try {
    const r = await getJSON<{ messages: Msg[]; at: string }>(`/api/session/context?id=${encodeURIComponent(id as string)}`)
    messages.value = r.messages
    savedAt.value = r.at
  } catch {
    messages.value = null
    savedAt.value = null
  }
}, { immediate: true })
watch(() => s.value.id, () => { open.value = new Set() })

// Text the agent CLI adds to a user turn is not what you typed: drop a
// skill's instructions, and strip pasted-content tags and image file paths.
function clean(m: Msg): Msg | null {
  if (m.who === "agent") return m
  if (/^Base directory for this skill:/.test(m.text)) return null
  const text = m.text.replace(/<\/?pasted_content[^>]*>/g, "").replace(/^\[Image: source: [^\]]*\]$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
  return text ? { ...m, text } : null
}

// Without saved messages: the prompts and the last reply, in order.
const all = computed<Msg[]>(() => {
  if (messages.value?.length) return messages.value.map(clean).filter((m): m is Msg => !!m)
  const out: Msg[] = []
  const first = typed(s.value.first_prompt), last = typed(s.value.last_prompt)
  if (first) out.push({ who: "user", text: first })
  if (last && last !== first) out.push({ who: "user", text: last })
  if (s.value.last_message) out.push({ who: "agent", text: s.value.last_message })
  return out
})
type Entry = { key: string; who: "user" | "agent"; text: string }
const entries = computed<Entry[]>(() => all.value.map((m, i) => ({ key: `m:${i}`, ...m })))

// The latest exchange first in view: the last few messages, the rest folded above.
const RECENT = 4
const earlier = ref(false)
watch(() => s.value.id, () => { earlier.value = false })
const hidden = computed(() => Math.max(0, entries.value.length - RECENT))
const shown = computed(() => (earlier.value ? entries.value : entries.value.slice(hidden.value)))
const toggle = (i: string) => { const n = new Set(open.value); if (n.has(i)) n.delete(i); else n.add(i); open.value = n }
const html = (t: string) => renderMarkdown(t).html
const count = (n: number) => n.toLocaleString()
</script>

<template>
  <div class="@container px-6 pt-5 pb-10">
    <div class="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div class="flex min-w-0 flex-col gap-6">
        <!-- What the session needs, or what it is doing now. -->
        <section v-if="waiting" class="flex flex-col gap-3 rounded-lg border border-state-cleanup-foreground/30 bg-state-cleanup/5 p-5">
          <div class="flex items-start gap-3">
            <Bell class="mt-1 size-5 shrink-0 text-state-cleanup-foreground" aria-hidden="true" />
            <p class="text-lg leading-snug font-semibold">{{ needs ?? sessionTitle(s) }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 pl-8 text-xs text-muted-foreground">
            <IconTip :icon="Hourglass" :label="`Waiting for ${since(s.last_activity)}`" icon-class="size-3.5 text-state-cleanup-foreground">{{ ago(s.last_activity) }}</IconTip>
            <Button v-if="s.resume" size="sm" variant="outline" class="ml-auto" @click="copy(s.resume)"><Copy />Copy resume command</Button>
          </div>
        </section>
        <section v-else-if="working" class="relative flex flex-col gap-3 overflow-hidden rounded-lg border border-state-active-foreground/30 p-5">
          <span class="working-edge" aria-hidden="true" />
          <div class="flex items-center gap-3">
            <IconTip v-if="s.turn_started" :icon="WorkingRing" :label="`This turn has run for ${since(s.turn_started)}`" icon-class="size-5 mr-1.5"
              class="text-2xl font-semibold tabular-nums text-state-active-foreground">{{ elapsed(s.turn_started, clock) }}</IconTip>
            <IconTip v-else :icon="WorkingRing" :label="`Working, last update ${ago(s.last_activity)}`" icon-class="size-5 mr-1.5"
              class="text-sm font-semibold text-state-active-foreground">{{ ago(s.last_activity) }}</IconTip>
          </div>
          <p v-if="typed(s.last_prompt)" class="flex items-start gap-2 pl-8 leading-relaxed text-muted-foreground">
            <IconTip :icon="MessageSquare" label="Your last message" icon-class="size-3.5" class="mt-1 shrink-0" />
            <span class="line-clamp-3">{{ s.last_prompt }}</span>
          </p>
        </section>
        <section v-else class="flex items-center gap-3 rounded-lg border p-4 text-sm">
          <component :is="SESSION_ICON[s.state]" class="size-4 text-muted-foreground" aria-hidden="true" />
          <span class="font-medium">{{ SESSION[s.state].label }}</span>
          <span v-if="s.ended_at" class="text-muted-foreground">{{ ago(s.ended_at) }}<template v-if="END_REASON[s.end_reason ?? '']">, {{ END_REASON[s.end_reason ?? ''] }}</template></span>
          <span v-else class="text-muted-foreground">{{ ago(s.last_activity) }}</span>
        </section>

        <!-- A dispatched session: you talk to it in its chat. -->
        <section v-if="chatId" class="flex items-center gap-3 rounded-lg border p-4 text-sm">
          <MessageSquare class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{{ s.terminal ? "This chat session runs in a terminal now." : "This session runs in a chat." }}</span>
          <Button as-child size="sm" variant="outline" class="ml-auto"><RouterLink :to="chatTo(chatId)">Open chat</RouterLink></Button>
        </section>
        <!-- A terminal session: the chat continues it, with its earlier turns. -->
        <section v-else-if="adoptable" class="flex items-center gap-3 rounded-lg border p-4 text-sm">
          <MessageSquare class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>Continue this session in a chat. The chat shows its earlier turns.</span>
          <BusyButton size="sm" variant="outline" class="ml-auto" :busy="adopting" @click="adopt">Continue in chat</BusyButton>
        </section>

        <!-- The recent conversation. -->
        <section v-if="entries.length" aria-labelledby="session-messages-h" class="flex flex-col gap-3">
          <h3 id="session-messages-h" class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            Recent messages
            <span v-if="savedAt" class="font-normal" :title="when(savedAt)">{{ ago(savedAt) }}</span>
          </h3>
          <ol class="flex flex-col gap-3">
            <li v-if="hidden && !earlier">
              <button type="button" class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                @click="earlier = true"><ChevronUp class="size-3.5" aria-hidden="true" />Show {{ plural(hidden, "earlier message") }}</button>
            </li>
            <template v-for="m in shown" :key="m.key">
            <li class="flex gap-2.5" :class="m.who === 'user' && 'justify-end'">
              <IconTip v-if="m.who === 'agent'" :icon="Bot" label="Agent" icon-class="size-4" class="mt-2 shrink-0 self-start text-muted-foreground" />
              <div class="min-w-0" :class="m.who === 'user' ? 'max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5' : 'flex-1'">
                <div v-if="m.who === 'agent'" class="prose-goal text-sm [overflow-wrap:anywhere]" :class="m.text.length > LONG && !open.has(m.key) && 'line-clamp-[10]'" v-html="html(m.text)" />
                <p v-else class="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" :class="m.text.length > LONG && !open.has(m.key) && 'line-clamp-6'">{{ m.text }}</p>
                <button v-if="m.text.length > LONG" type="button" :aria-expanded="open.has(m.key)"
                  class="mt-1 inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  @click="toggle(m.key)">
                  <component :is="open.has(m.key) ? ChevronUp : ChevronDown" class="size-3.5" aria-hidden="true" />{{ open.has(m.key) ? "Show less" : "Show more" }}
                </button>
              </div>
            </li>
            </template>
          </ol>
        </section>
      </div>

      <!-- The facts. -->
      <aside class="flex min-w-0 flex-col gap-5 text-sm">
        <dl class="flex flex-col gap-4">
          <div v-if="s.project || goal || wt" class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">Where</dt>
            <dd v-if="s.project"><ProjectLink :slug="s.project" /></dd>
            <dd v-if="goal" class="flex min-w-0 flex-col gap-0.5">
              <RefBadge size="sm" class="self-start" :to="itemTo('goal', goal.id)">{{ goal.goal }}</RefBadge>
            </dd>
            <dd v-if="wt" class="flex min-w-0 items-center gap-2">
              <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <RefBadge size="sm" class="min-w-0" :to="itemTo('worktree', wt.id)">{{ wt.repo }}/{{ wt.name }}</RefBadge>
            </dd>
            <dd v-if="wt"><WorkTrack :worktree="wt" /></dd>
          </div>
          <div v-if="!wt" class="flex flex-col gap-1">
            <dt class="text-xs font-medium text-muted-foreground">Folder</dt>
            <dd class="font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">{{ s.cwd }}</dd>
          </div>
          <div class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">When</dt>
            <dd class="flex items-center gap-2"><Play class="size-3.5 text-muted-foreground" aria-hidden="true" /><span :title="when(s.started_at)">Started {{ ago(s.started_at) }}</span></dd>
            <dd class="flex items-center gap-2"><Hourglass class="size-3.5 text-muted-foreground" aria-hidden="true" /><span :title="when(s.last_activity)">Last activity {{ ago(s.last_activity) }}</span></dd>
          </div>
          <div class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">How much</dt>
            <dd>{{ plural(s.turns || 0, "turn") }}<template v-if="s.compactions">, {{ plural(s.compactions, "compaction") }}</template></dd>
          </div>
          <div v-if="s.dispatch" class="flex flex-col gap-1">
            <dt class="text-xs font-medium text-muted-foreground">Tokens</dt>
            <dd class="tabular-nums">{{ count(s.dispatch.tokens.input) }} input</dd>
            <dd class="tabular-nums">{{ count(s.dispatch.tokens.output) }} output</dd>
            <dd class="tabular-nums">{{ count(s.dispatch.tokens.cache_read) }} cache read</dd>
          </div>
          <div v-if="s.resume" class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">Resume</dt>
            <dd class="flex items-start gap-2">
              <code class="min-w-0 flex-1 rounded-md border bg-muted px-2 py-1.5 font-mono text-xs [overflow-wrap:anywhere]">{{ s.resume }}</code>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="outline" size="icon-sm" aria-label="Copy the resume command" @click="copy(s.resume)"><Copy /></Button>
                </TooltipTrigger>
                <TooltipContent>Copy the resume command</TooltipContent>
              </Tooltip>
            </dd>
            <dd class="flex items-center gap-2 text-xs text-muted-foreground">
              Session <RefBadge size="sm" class="min-w-0">{{ s.id }}</RefBadge>
            </dd>
          </div>
        </dl>
        <Button v-if="!working" variant="ghost" size="sm" class="self-start text-destructive hover:text-destructive" @click="removeSessions([s])"><Trash2 />Remove session</Button>
      </aside>
    </div>
  </div>
</template>
