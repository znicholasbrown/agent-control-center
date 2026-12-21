<script setup lang="ts">
// Chat search (boards T5 and T11): the filter field with the page's filter
// language over chats (open and archived) and the sessions that no chat
// stands for, in one list, newest activity first. A row: the state glyph,
// the title, "Open as a tab" when the chat has a tab, the text around the
// first word you typed (from the messages, for a chat), the goal or project,
// the harness, and the time. Opened from the goal list's Search and the
// command palette. Enter in the field opens the first result.
import { computed } from "vue"
import { RouterLink } from "vue-router"
import { MessagesSquare } from "@lucide/vue"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import HarnessLogo from "./HarnessLogo.vue"
import IconTip from "./IconTip.vue"
import QueryInput from "./QueryInput.vue"
import StateGlyph from "./StateGlyph.vue"
import { agentLabel } from "@/lib/chat"
import { chatSearchFilter, chatSearchOpen, searchResults, searchWords, type SearchResult } from "@/lib/chat-find"
import { markWords } from "@/lib/chat-search"
import { openTabs } from "@/lib/chat-tabs"
import { ago } from "@/lib/format"
import { sessionGlyph } from "@/lib/goal-list"
import { glyphOf } from "@/lib/last-seen"
import { colorVar, projectColor } from "@/lib/projectLook"
import { sessionTitle } from "@/lib/sessions"
import { projectName, projects } from "@/lib/store"
import { chatTo, itemTo, router } from "@/lib/ui"
import type { Glyph } from "@/lib/chat-state"

const LIMIT = 50
const shown = computed(() => searchResults.value.slice(0, LIMIT))
const tabbed = computed(() => new Set(openTabs.value))

function glyph(r: SearchResult): Glyph {
  if (r.chat) return r.chat.archived ? "archived" : glyphOf(r.chat)
  return sessionGlyph(r.session!) ?? "idle"
}
const title = (r: SearchResult) => (r.chat ? r.chat.title : sessionTitle(r.session!))
const project = (r: SearchResult) => (r.chat ? r.chat.project : r.session!.project)
/** The goal's name in its project (the part after "project/"). */
const goal = (r: SearchResult) => (r.chat ? r.chat.goals[0] : r.session!.goal)?.split("/")[1] ?? null
const agent = (r: SearchResult) => (r.chat ? r.chat.agents[0] : r.session!.agent) ?? null
const linkTo = (r: SearchResult) => (r.chat ? chatTo(r.chat.id) : itemTo("session", r.session!.id))
const colorOf = (slug: string) => colorVar(projectColor(projects.value.find((p) => p.slug === slug) ?? { slug, color: null }))

function close() { chatSearchOpen.value = false }
function openFirst() {
  const r = shown.value[0]
  if (!r) return
  close()
  void router.push(linkTo(r))
}
// Focus the field on open, not the first result.
function onOpen(e: Event) {
  e.preventDefault()
  document.getElementById("chat-search")?.focus()
}
</script>

<template>
  <Dialog v-model:open="chatSearchOpen">
    <DialogContent class="top-[10vh] max-h-[80vh] translate-y-0 grid-rows-[auto_1fr] gap-0 p-0 sm:max-w-2xl" :show-close-button="false" @open-auto-focus="onOpen">
      <DialogTitle class="sr-only">Search chats</DialogTitle>
      <DialogDescription class="sr-only">Chats, archived chats, and sessions. Type words, or a filter such as project:, is:, or has:goal.</DialogDescription>
      <div class="border-b p-3">
        <QueryInput id="chat-search" :filter="chatSearchFilter" fill in-dialog placeholder="Search chats, or type project: or is:" @submit="openFirst" />
      </div>
      <div class="min-h-0 overflow-y-auto rounded-b-xl">
        <ul v-if="shown.length" aria-label="Chats and sessions">
          <li v-for="r in shown" :key="r.key" class="border-b last:border-b-0">
            <RouterLink :to="linkTo(r)" class="flex min-w-0 items-start gap-3 px-4 py-3 outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" @click="close">
              <span class="mt-[3px] flex"><StateGlyph :glyph="glyph(r)" :focusable="false" /></span>
              <span class="min-w-0 flex-1">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-sm" :class="glyph(r) === 'unread' ? 'font-semibold' : 'font-medium'">{{ title(r) }}</span>
                  <IconTip v-if="r.chat && tabbed.has(r.chat.id)" :icon="MessagesSquare" label="Open as a tab" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
                </span>
                <span v-if="r.excerpt" class="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                  <template v-for="(p, i) in markWords(r.excerpt, searchWords)" :key="i"><mark v-if="p.hit" class="rounded-[2px] bg-yellow-200 px-px text-foreground dark:bg-yellow-500/40">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template>
                </span>
                <span class="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <template v-if="project(r)">
                    <span class="size-2 shrink-0 rounded-[2px]" :style="{ backgroundColor: colorOf(project(r)!) }" aria-hidden="true" />
                    <span v-if="goal(r)" class="min-w-0 truncate font-mono">{{ goal(r) }}</span>
                    <span v-else class="min-w-0 truncate">{{ projectName(project(r)!) }}</span>
                  </template>
                  <Tooltip v-if="agent(r)">
                    <TooltipTrigger as-child><span class="flex"><HarnessLogo :agent="agent(r)!" /></span></TooltipTrigger>
                    <TooltipContent>{{ agentLabel(agent(r)!) }}</TooltipContent>
                  </Tooltip>
                  <span v-if="r.at" class="ml-auto shrink-0 whitespace-nowrap tabular">{{ ago(r.at) }}</span>
                </span>
              </span>
            </RouterLink>
          </li>
        </ul>
        <p v-else class="px-4 py-6 text-center text-sm text-muted-foreground">No matching chats or sessions</p>
        <p v-if="searchResults.length > LIMIT" class="border-t px-4 py-2 text-xs text-muted-foreground">
          Showing the newest {{ LIMIT }} of {{ searchResults.length.toLocaleString() }}. Add words or a filter to find fewer.
        </p>
      </div>
    </DialogContent>
  </Dialog>
</template>
