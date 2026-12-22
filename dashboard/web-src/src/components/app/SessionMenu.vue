<script setup lang="ts">
// The items of a session's menu (board T9), for the tab menu and the session
// header's More actions: Rename (in place, in the tab), Use automatic title
// (only after a rename, when there is an automatic title), Attach goal (a
// submenu of the project's goals; attaching replaces the session's goal), Detach
// goal, Archive session (or Unarchive session), and Delete session last. Put it inside
// a DropdownMenuContent whose close-auto-focus calls focusRename when
// renamingTab is set: the menu holds the focus until it closes.
import { computed } from "vue"
import {
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { archive, removeSessions, renamingTab, sessionWrite, unarchive } from "@/lib/session-tabs"
import { attachGroups } from "@/lib/chat"
import { attachGoal, detachGoal, revertToAutoTitle } from "@/lib/session-api"
import { plain } from "@/lib/format"
import { ACTION_ICON } from "@/lib/icons"
import { goals } from "@/lib/store"
import { openNewGoal } from "@/lib/ui"
import type { Session } from "@/lib/types"

export type MenuSession = Pick<Session, "id" | "project" | "goals" | "title_source" | "auto_title" | "archived">

const props = defineProps<{ session: MenuSession }>()
const id = computed(() => props.session.id)
const groups = computed(() => props.session.project ? attachGroups(goals.value, props.session.project, props.session.goals) : [])
const attach = (goal: string) => sessionWrite(() => attachGoal(id.value, goal))
const slug = (goal: string) => goal.slice(goal.indexOf("/") + 1)
function newGoal() {
  openNewGoal({ project: props.session.project, fixed: true, onCreated: (goal) => void attach(goal) })
}
</script>

<template>
  <DropdownMenuItem class="px-2.5 py-2" @select="renamingTab = id"><component :is="ACTION_ICON.rename" aria-hidden="true" />Rename</DropdownMenuItem>
  <DropdownMenuItem v-if="session.title_source === 'user' && session.auto_title" class="px-2.5 py-2" @select="sessionWrite(() => revertToAutoTitle(id))">
    <component :is="ACTION_ICON.autoTitle" aria-hidden="true" />Use automatic title
  </DropdownMenuItem>
  <!-- A session outside every project has no goals to attach. -->
  <DropdownMenuSub v-if="session.project">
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
  <DropdownMenuItem v-for="g in session.goals" :key="g" class="px-2.5 py-2" @select="sessionWrite(() => detachGoal(id, g))">
    <component :is="ACTION_ICON.detach" aria-hidden="true" />{{ session.goals.length > 1 ? `Detach ${slug(g)}` : "Detach goal" }}
  </DropdownMenuItem>
  <DropdownMenuSeparator />
  <DropdownMenuItem v-if="session.archived" class="px-2.5 py-2" @select="unarchive([id])">
    <component :is="ACTION_ICON.unarchive" aria-hidden="true" />Unarchive session
  </DropdownMenuItem>
  <DropdownMenuItem v-else class="px-2.5 py-2" @select="archive([id])"><component :is="ACTION_ICON.archive" aria-hidden="true" />Archive session</DropdownMenuItem>
  <DropdownMenuSeparator />
  <DropdownMenuItem variant="destructive" class="px-2.5 py-2" @select="removeSessions([id])"><component :is="ACTION_ICON.remove" aria-hidden="true" />Delete session</DropdownMenuItem>
</template>
