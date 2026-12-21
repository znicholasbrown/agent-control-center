<script setup lang="ts">
// The items of a chat's menu (board T9), for the tab menu and the chat
// header's More actions: Rename (in place, in the tab), Use automatic title
// (only after a rename, when there is an automatic title), Attach goal (a
// submenu of the project's goals; attaching replaces the chat's goal), Detach
// goal, Archive chat (or Unarchive chat), and Delete chat last. Put it inside
// a DropdownMenuContent whose close-auto-focus calls focusRename when
// renamingTab is set: the menu holds the focus until it closes.
import { computed } from "vue"
import {
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { archiveFromTab, chatWrite, deleteFromTab, renamingTab } from "@/lib/chat-tabs"
import { attachGroups } from "@/lib/chat"
import { archiveChat, attachGoal, detachGoal, revertToAutoTitle } from "@/lib/chats"
import { plain } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { goals } from "@/lib/store"
import { openNewGoal } from "@/lib/ui"
import type { ChatSummary } from "@/lib/types"

export type MenuChat = Pick<ChatSummary, "id" | "project" | "goals" | "title_source" | "auto_title" | "archived">

const props = defineProps<{ chat: MenuChat }>()
const id = computed(() => props.chat.id)
const groups = computed(() => attachGroups(goals.value, props.chat.project, props.chat.goals))
const attach = (goal: string) => chatWrite(() => attachGoal(id.value, goal))
const slug = (goal: string) => goal.slice(goal.indexOf("/") + 1)
function newGoal() {
  openNewGoal({ project: props.chat.project, fixed: true, onCreated: (goal) => void attach(goal) })
}
</script>

<template>
  <DropdownMenuItem class="px-2.5 py-2" @select="renamingTab = id"><component :is="ACTION_ICON.rename" aria-hidden="true" />Rename</DropdownMenuItem>
  <DropdownMenuItem v-if="chat.title_source === 'user' && chat.auto_title" class="px-2.5 py-2" @select="chatWrite(() => revertToAutoTitle(id))">
    <component :is="ACTION_ICON.autoTitle" aria-hidden="true" />Use automatic title
  </DropdownMenuItem>
  <DropdownMenuSub>
    <DropdownMenuSubTrigger class="px-2.5 py-2"><component :is="ACTION_ICON.attach" aria-hidden="true" />Attach goal</DropdownMenuSubTrigger>
    <DropdownMenuSubContent class="max-h-80 w-72 overflow-y-auto p-1.5">
      <template v-for="g in groups" :key="g.title">
        <DropdownMenuLabel class="text-xs font-medium text-muted-foreground">{{ g.title }}</DropdownMenuLabel>
        <DropdownMenuItem v-for="t in g.goals" :key="t.id" class="px-2.5 py-1.5" @select="attach(t.id)">
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ plain(t.title) }}</span>
            <span class="truncate font-mono text-xs text-muted-foreground">{{ t.goal }}</span>
          </span>
        </DropdownMenuItem>
      </template>
      <p v-if="!groups.length" class="px-2.5 py-1.5 text-sm text-muted-foreground">No goals to attach</p>
      <DropdownMenuSeparator />
      <DropdownMenuItem class="px-2.5 py-2" @select="newGoal"><component :is="ACTION_ICON.newGoal" aria-hidden="true" />New goal</DropdownMenuItem>
    </DropdownMenuSubContent>
  </DropdownMenuSub>
  <DropdownMenuItem v-for="g in chat.goals" :key="g" class="px-2.5 py-2" @select="chatWrite(() => detachGoal(id, g))">
    <component :is="ACTION_ICON.detach" aria-hidden="true" />{{ chat.goals.length > 1 ? `Detach ${slug(g)}` : "Detach goal" }}
  </DropdownMenuItem>
  <DropdownMenuSeparator />
  <DropdownMenuItem v-if="chat.archived" class="px-2.5 py-2" @select="chatWrite(() => archiveChat(id, false))">
    <component :is="ACTION_ICON.archive" aria-hidden="true" />Unarchive chat
  </DropdownMenuItem>
  <DropdownMenuItem v-else class="px-2.5 py-2" @select="archiveFromTab(id)"><component :is="ACTION_ICON.archive" aria-hidden="true" />Archive chat</DropdownMenuItem>
  <DropdownMenuSeparator />
  <DropdownMenuItem variant="destructive" class="px-2.5 py-2" @select="deleteFromTab(id)"><component :is="ACTION_ICON.remove" aria-hidden="true" />Delete chat</DropdownMenuItem>
</template>
