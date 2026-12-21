<script setup lang="ts">
// A chat's conversation: a note on how it runs, then each turn (your message
// with the harness it went to and its notes about other sessions folded, the
// agent's work folded (its texts and tool calls before the reply, in order;
// while the turn runs, the latest tool call shows under the fold), the reply
// with its harness in full, and an error line for a failed turn), with a line for each goal that you or an agent attached or
// detached, all in time order. Under it, a working line for each session
// that runs a turn (Stop is the message box's button). A message's attached
// files show as chips: a project file opens in the panel, an upload downloads. Under a turn that edited files, a chip for each
// file in the project; a click asks the page to open it (open-file). `show`
// filters the turns by harness ("all", or one harness); attach lines always show.
// A message's pasted images show as thumbnails under it; a click opens one.
import { computed, ref, watch } from "vue"
import { Bot, ChevronDown, ChevronRight, CircleX, FileText, Info, Link2, Square, Terminal, Unlink } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import WorkingRing from "./WorkingRing.vue"
import { plural } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { renderMarkdown } from "@/lib/markdown"
import { agentLabel, chatEntries, projectPathOf, splitAttachments, splitWork, type SentFile, type SessionLog, type WorkItem } from "@/lib/chat"
import { imageUrl, uploadUrl } from "@/lib/chats"
import FileIcon from "./files/FileIcon.vue"
import { centerPath, fileName } from "@/lib/files"
import type { ChatEvent } from "@/lib/types"

const props = defineProps<{
  chatId: string
  /** The chat's project: edited files outside it get no chip. */
  project: string
  sessions: SessionLog[]
  events: ChatEvent[]
  show: string
  /** Dispatch ids whose session row says a turn runs: the row can come before the refetched log. */
  runningIds: string[]
}>()
const emit = defineEmits<{ changed: []; error: [message: string]; "open-file": [path: string] }>()
const clock = useSecondClock()

// key: stable while the chat grows (a turn's key and its part of the turn),
// so an open fold stays on its entry when a running turn above it gains items.
type Entry = { key: string } & (
  | { kind: "msg"; who: "user" | "agent"; text: string; harness: string; note?: string | null; images?: { n: number; name: string }[]; files?: SentFile[]; terminal?: boolean }
  | { kind: "event"; event: ChatEvent }
  | { kind: "work"; items: WorkItem[]; running: boolean }
  | { kind: "files"; paths: string[] }
  | { kind: "failed"; error: string | null; harness: string }
  | { kind: "stopped" })
const NOTE = "This chat runs without a terminal. Each message you send starts one turn."
const NOTE_TIP = "The agent runs in auto mode. If auto mode refuses an action, the agent ends its turn and asks you here. Your reply continues the session."
const entries = computed<Entry[]>(() => {
  const out: Entry[] = []
  for (const e of chatEntries(props.sessions, props.events)) {
    if (e.kind === "event") {
      // Events are only appended, so the index is a stable key.
      out.push({ key: `ev:${props.events.indexOf(e.event)}`, kind: "event", event: e.event })
      continue
    }
    const t = e.turn
    if (props.show !== "all" && t.harness !== props.show) continue
    if (t.user) {
      // Attachments show as thumbnails and file chips, not as the file lines the agent got.
      const u = splitAttachments(t.user)
      out.push({ key: `${t.key}:user`, kind: "msg", who: "user", text: u.text, harness: t.harness, note: t.note, images: u.images, files: u.files, terminal: t.terminal })
    }
    // The reply (the last text) stays open; the texts and tools before it fold.
    const { work, reply } = splitWork(t.work)
    if (work.length) out.push({ key: `${t.key}:steps`, kind: "work", items: work, running: t.end === null })
    if (reply !== null) out.push({ key: `${t.key}:agent`, kind: "msg", who: "agent", text: reply, harness: t.harness })
    const paths = [...new Set(t.edits.flatMap((p) => centerPath(p, t.cwd, props.project) ?? []))]
    if (paths.length) out.push({ key: `${t.key}:files`, kind: "files", paths })
    if (t.end === "stopped") out.push({ key: `${t.key}:end`, kind: "stopped" })
    else if (t.end && !t.end.ok) out.push({ key: `${t.key}:end`, kind: "failed", error: t.end.error, harness: t.harness })
  }
  return out
})
const who = (by: string) => (by === "user" ? "You" : agentLabel(by))
const goalSlug = (goal: string) => goal.split("/").slice(1).join("/") || goal

const open = ref(new Set<string>())
const notesOpen = ref(new Set<string>())
watch(() => props.chatId, () => { open.value = new Set(); notesOpen.value = new Set() })
const flipped = (set: Set<string>, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n }
const html = (t: string) => renderMarkdown(t).html
// The fold's label: what the agent did before its reply.
function workLabel(items: WorkItem[]): string {
  const tools = items.filter((w) => w.kind === "tool").length
  const notes = items.length - tools
  if (!tools) return plural(notes, "update")
  return notes ? `${plural(tools, "step")} and ${plural(notes, "update")}` : plural(tools, "step")
}
const lastTool = (items: WorkItem[]) => [...items].reverse().find((w): w is Extract<WorkItem, { kind: "tool" }> => w.kind === "tool")

// The sessions that run a turn now, each with when its turn started.
const running = computed(() => props.sessions
  .filter((x) => x.running || props.runningIds.includes(x.meta.dispatch_id))
  .map((x) => ({
    id: x.meta.dispatch_id,
    harness: x.meta.agent,
    since: [...x.items].reverse().find((i) => i.type === "user")?.at ?? null,
  })))
</script>

<template>
  <div class="flex flex-col gap-3">
    <ol class="flex flex-col gap-3">
      <li class="flex items-start gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-sm text-muted-foreground">
        <IconTip :icon="Info" :label="NOTE_TIP" icon-class="size-4" class="mt-0.5 shrink-0" />
        <span>{{ NOTE }}</span>
      </li>
      <template v-for="m in entries" :key="m.key">
        <li v-if="m.kind === 'event'" class="flex items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground">
          <component :is="m.event.type === 'attach' ? Link2 : Unlink" class="size-3.5 shrink-0" aria-hidden="true" />
          <span class="min-w-0 truncate">{{ who(m.event.by) }} {{ m.event.type === "attach" ? "attached" : "detached" }} <span class="font-mono">{{ goalSlug(m.event.goal) }}</span></span>
        </li>
        <li v-else-if="m.kind === 'work'">
          <button type="button" :aria-expanded="open.has(m.key)"
            class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            @click="open = flipped(open, m.key)">
            <component :is="open.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />{{ workLabel(m.items) }}
          </button>
          <p v-if="m.running && !open.has(m.key) && lastTool(m.items)" class="mt-1 truncate border-l pl-3 font-mono text-xs text-muted-foreground">
            <span class="text-foreground">{{ lastTool(m.items)!.name }}</span> {{ lastTool(m.items)!.summary }}
          </p>
          <ol v-if="open.has(m.key)" class="mt-1.5 flex flex-col gap-1.5 border-l pl-3 text-xs text-muted-foreground">
            <li v-for="(w, k) in m.items" :key="k" class="[overflow-wrap:anywhere]">
              <div v-if="w.kind === 'text'" class="prose-goal py-0.5 text-[15px] text-muted-foreground" v-html="html(w.text)" />
              <p v-else class="font-mono"><span class="text-foreground">{{ w.name }}</span> {{ w.summary }}</p>
            </li>
          </ol>
        </li>
        <li v-else-if="m.kind === 'files'">
          <ul aria-label="Edited files" class="flex flex-wrap gap-1.5">
            <li v-for="p in m.paths" :key="p">
              <Tooltip>
                <TooltipTrigger as-child>
                  <button type="button" class="inline-flex max-w-60 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[13px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    @click="emit('open-file', p)"><FileText class="size-3 shrink-0" aria-hidden="true" /><span class="truncate">{{ fileName(p) }}</span></button>
                </TooltipTrigger>
                <TooltipContent>{{ p }}</TooltipContent>
              </Tooltip>
            </li>
          </ul>
        </li>
        <li v-else-if="m.kind === 'failed'" class="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-sm">
          <p class="flex items-center gap-2 font-medium text-destructive"><CircleX class="size-4 shrink-0" aria-hidden="true" />The turn failed
            <span class="ml-auto text-xs font-medium text-muted-foreground">{{ agentLabel(m.harness) }}</span></p>
          <pre v-if="m.error" class="max-h-60 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.error }}</pre>
        </li>
        <li v-else-if="m.kind === 'stopped'" class="flex items-center gap-2 text-xs text-muted-foreground">
          <Square class="size-3.5" aria-hidden="true" />You stopped this turn
        </li>
        <li v-else class="flex gap-2.5" :class="m.who === 'user' && 'justify-end'">
          <IconTip v-if="m.who === 'agent'" :icon="Bot" label="Agent" icon-class="size-4" class="mt-2 shrink-0 self-start text-muted-foreground" />
          <div class="min-w-0" :class="m.who === 'user' ? 'max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5' : 'flex-1'">
            <p class="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground" :class="m.who === 'agent' && 'mt-1.5'">
              <IconTip v-if="m.terminal" :icon="Terminal" label="Sent in the terminal" icon-class="size-3.5" />
              {{ m.who === "user" ? `To ${agentLabel(m.harness)}` : agentLabel(m.harness) }}
            </p>
            <div v-if="m.who === 'agent'" class="prose-goal text-sm [overflow-wrap:anywhere]" v-html="html(m.text)" />
            <p v-else class="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.text }}</p>
            <ul v-if="m.images?.length" class="mt-2 flex flex-wrap gap-2" aria-label="Pasted images">
              <li v-for="i in m.images" :key="i.n" class="relative">
                <a :href="imageUrl(i.name)" target="_blank" rel="noopener" class="block size-16 overflow-hidden rounded-md border bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <img :src="imageUrl(i.name)" :alt="`Image #${i.n}`" class="size-full object-cover" loading="lazy" />
                </a>
                <span class="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 font-mono text-[12px] leading-4">#{{ i.n }}</span>
              </li>
            </ul>
            <ul v-if="m.files?.length" class="mt-2 flex flex-wrap gap-2" aria-label="Attached files">
              <li v-for="f in m.files" :key="f.n">
                <component :is="f.upload ? 'a' : 'button'" v-bind="f.upload ? { href: uploadUrl(f.upload), download: fileName(f.path) } : { type: 'button' }"
                  :title="f.path" :disabled="!f.upload && !projectPathOf(f.path, project)"
                  class="flex h-9 max-w-60 items-center gap-2 rounded-md border bg-background px-2 text-left text-xs outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                  @click="!f.upload && projectPathOf(f.path, project) && emit('open-file', projectPathOf(f.path, project)!)">
                  <FileIcon :path="f.path" class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="truncate font-medium">{{ fileName(f.path) }}</span>
                  <span class="shrink-0 font-mono text-[12px] text-muted-foreground">#{{ f.n }}</span>
                </component>
              </li>
            </ul>
            <template v-if="m.note">
              <button type="button" :aria-expanded="notesOpen.has(m.key)"
                class="mt-1.5 flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                @click="notesOpen = flipped(notesOpen, m.key)">
                <component :is="notesOpen.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />Notes about other sessions
              </button>
              <pre v-if="notesOpen.has(m.key)" class="mt-1.5 border-l pl-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{{ m.note }}</pre>
            </template>
          </div>
        </li>
      </template>
    </ol>
    <!-- A working line for each session that runs a turn. -->
    <div v-for="r in running" :key="r.id" class="flex items-center gap-3 rounded-lg border border-state-active-foreground/30 px-3.5 py-2.5 text-sm">
      <WorkingRing class="size-4" />
      <!-- The live region holds only the labels: the timer changes every second. -->
      <span aria-live="polite" class="flex items-center gap-3">
        <span class="sr-only">{{ agentLabel(r.harness) }}: Working</span>
        <span class="font-medium text-state-active-foreground" aria-hidden="true">Working</span>
        <span class="text-xs font-medium text-muted-foreground" aria-hidden="true">{{ agentLabel(r.harness) }}</span>
      </span>
      <span v-if="r.since" class="tabular-nums text-muted-foreground" aria-hidden="true">{{ elapsed(r.since, clock) }}</span>
    </div>
  </div>
</template>
