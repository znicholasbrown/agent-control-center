<script setup lang="ts">
// Session search (boards T5 and T11): the filter field with the page's filter
// language over every session, archived ones too, newest activity first. A
// row: the state glyph, the title, "Open as a tab" when the session has a tab,
// the text around the first word you typed, the goal or project, the harness,
// and the time. Opened from the goal list's Search and the command palette. Enter in the field opens the first result.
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
import { sessionSearchFilter, sessionSearchOpen, searchResults, searchWords, type SearchResult } from "@/lib/session-find"
import { markWords } from "@/lib/session-search"
import { openTabs } from "@/lib/session-tabs"
import { ago } from "@/lib/format"
import { goalsOf } from "@/lib/goal-state"
import { glyphOf } from "@/lib/last-seen"
import { colorVar, projectColor } from "@/lib/projectLook"
import { projectName, projects } from "@/lib/store"
import { sessionTo, router } from "@/lib/ui"
import type { Glyph } from "@/lib/session-state"

const LIMIT = 50
const shown = computed(() => searchResults.value.slice(0, LIMIT))
const tabbed = computed(() => new Set(openTabs.value))

const glyph = (r: SearchResult): Glyph => (r.session.archived ? "archived" : glyphOf(r.session))
/** The goal's name in its project (the part after "project/"). */
const goal = (r: SearchResult) => goalsOf(r.session)[0]?.split("/")[1] ?? null
const linkTo = (r: SearchResult) => sessionTo(r.session.id)
const colorOf = (slug: string) => colorVar(projectColor(projects.value.find((p) => p.slug === slug) ?? { slug, color: null }))

function close() { sessionSearchOpen.value = false }
function openFirst() {
  const r = shown.value[0]
  if (!r) return
  close()
  void router.push(linkTo(r))
}
// Focus the field on open, not the first result.
function onOpen(e: Event) {
  e.preventDefault()
  document.getElementById("session-search")?.focus()
}
</script>

<template>
  <Dialog v-model:open="sessionSearchOpen">
    <DialogContent class="top-[10vh] max-h-[80vh] translate-y-0 grid-rows-[auto_1fr] gap-0 p-0 sm:max-w-2xl" :show-close-button="false" @open-auto-focus="onOpen">
      <DialogTitle class="sr-only">Search sessions</DialogTitle>
      <DialogDescription class="sr-only">Chats, archived chats, and sessions. Type words, or a filter such as project:, is:, or has:goal.</DialogDescription>
      <div class="border-b p-3">
        <QueryInput id="session-search" :filter="sessionSearchFilter" fill in-dialog placeholder="Search sessions, or type project: or is:" @submit="openFirst" />
      </div>
      <div class="min-h-0 overflow-y-auto rounded-b-xl">
        <ul v-if="shown.length" aria-label="Sessions">
          <li v-for="r in shown" :key="r.session.id" class="border-b last:border-b-0">
            <RouterLink :to="linkTo(r)" class="flex min-w-0 items-start gap-3 px-4 py-3 outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" @click="close">
              <span class="mt-[3px] flex"><StateGlyph :glyph="glyph(r)" :focusable="false" /></span>
              <span class="min-w-0 flex-1">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-sm" :class="glyph(r) === 'unread' ? 'font-semibold' : 'font-medium'">{{ r.session.title }}</span>
                  <IconTip v-if="tabbed.has(r.session.id)" :icon="MessagesSquare" label="Open as a tab" :focusable="false" icon-class="size-3.5" class="shrink-0 text-muted-foreground" />
                </span>
                <span v-if="r.excerpt" class="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                  <template v-for="(p, i) in markWords(r.excerpt, searchWords)" :key="i"><mark v-if="p.hit" class="rounded-[2px] bg-yellow-200 px-px text-foreground dark:bg-yellow-500/40">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template>
                </span>
                <span class="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <template v-if="r.session.project">
                    <span class="size-2 shrink-0 rounded-[2px]" :style="{ backgroundColor: colorOf(r.session.project) }" aria-hidden="true" />
                    <span v-if="goal(r)" class="min-w-0 truncate font-mono">{{ goal(r) }}</span>
                    <span v-else class="min-w-0 truncate">{{ projectName(r.session.project) }}</span>
                  </template>
                  <Tooltip v-if="r.session.agents[0]">
                    <TooltipTrigger as-child><span class="flex"><HarnessLogo :agent="r.session.agents[0]" /></span></TooltipTrigger>
                    <TooltipContent>{{ agentLabel(r.session.agents[0]) }}</TooltipContent>
                  </Tooltip>
                  <span class="ml-auto shrink-0 whitespace-nowrap tabular">{{ ago(r.session.last_at) }}</span>
                </span>
              </span>
            </RouterLink>
          </li>
        </ul>
        <p v-else class="px-4 py-6 text-center text-sm text-muted-foreground">No matching sessions</p>
        <p v-if="searchResults.length > LIMIT" class="border-t px-4 py-2 text-xs text-muted-foreground">
          Showing the newest {{ LIMIT }} of {{ searchResults.length.toLocaleString() }}. Add words or a filter to find fewer.
        </p>
      </div>
    </DialogContent>
  </Dialog>
</template>
