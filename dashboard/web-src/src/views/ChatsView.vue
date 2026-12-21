<script setup lang="ts">
// Every chat, newest activity first: the open chats, then the archived ones.
// Open chats also show in the tab bar and the goal list. Each row has its
// state glyph, project, goal, harnesses, and last activity; its button
// archives the chat or brings it back (the message after an archive has
// Undo). A message sent to an archived chat brings it back too.
// The header filter works here: is:archived, is:working, project:, and text.
import { computed } from "vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AppLink from "@/components/app/AppLink.vue"
import EmptyState from "@/components/app/EmptyState.vue"
import HarnessLogo from "@/components/app/HarnessLogo.vue"
import ListRow from "@/components/app/ListRow.vue"
import ProjectLink from "@/components/app/ProjectLink.vue"
import RowGroup from "@/components/app/RowGroup.vue"
import StateGlyph from "@/components/app/StateGlyph.vue"
import { agentLabel } from "@/lib/chat"
import { archiveChat } from "@/lib/chats"
import { archiveFromTab, chatWrite } from "@/lib/chat-tabs"
import { keepChat } from "@/lib/filters"
import { ago } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { glyphOf } from "@/lib/last-seen"
import { chats } from "@/lib/store"
import { chatTo, itemTo } from "@/lib/ui"

const list = computed(() => chats.value.filter(keepChat))
const groups = computed(() => [
  { title: "Chats", archived: false, rows: list.value.filter((c) => !c.archived) },
  { title: "Archived", archived: true, rows: list.value.filter((c) => c.archived) },
].filter((g) => g.rows.length))
const toggleArchived = (c: { id: string; archived: boolean }) =>
  c.archived ? void chatWrite(() => archiveChat(c.id, false)) : void archiveFromTab(c.id)
</script>

<template>
  <RowGroup v-for="g in groups" :key="g.title" :title="g.title" :icon="g.archived ? ACTION_ICON.archive : undefined">
    <ListRow v-for="c in g.rows" :key="c.id" kind="chat" :id="c.id" :to="chatTo(c.id)" :title="c.title">
      <template #meta>
        <StateGlyph :glyph="c.archived ? 'archived' : glyphOf(c)" :focusable="false" />
        <ProjectLink :slug="c.project" />
        <AppLink v-for="t in c.goals" :key="t" :to="itemTo('goal', t)">Goal {{ t.split("/")[1] }}</AppLink>
        <span v-if="c.agents.length" class="inline-flex items-center gap-1">
          <span v-for="a in c.agents" :key="a" class="inline-flex size-3.5 [&>svg]:size-full" :title="agentLabel(a)">
            <HarnessLogo :agent="a" />
          </span>
          <span class="sr-only">{{ c.agents.map(agentLabel).join(", ") }}</span>
        </span>
        <span class="tabular">{{ ago(c.last_at) }}</span>
      </template>
      <template #action>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button variant="ghost" size="icon-sm" :aria-label="`${c.archived ? 'Unarchive' : 'Archive'} ${c.title}`"
              @click="toggleArchived(c)">
              <component :is="c.archived ? ACTION_ICON.unarchive : ACTION_ICON.archive" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{{ c.archived ? "Unarchive" : "Archive" }}</TooltipContent>
        </Tooltip>
      </template>
    </ListRow>
  </RowGroup>
  <EmptyState v-if="!groups.length" what="chats" title="No chats yet" description="Start one with New chat in the tab bar." />
</template>
