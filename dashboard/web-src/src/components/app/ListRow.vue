<script setup lang="ts">
// One list row. Clicking anywhere on it opens the details panel: the title is
// a link (?goal=<id> and so on) whose ::after covers the row, so keyboard and
// screen-reader users get one clear control, and ⌘-click opens a new tab.
// Links and controls inside the row sit above it.
// The row's buttons and ⋯ menu show only on hover, on keyboard focus inside
// the row, while the row is selected or busy, or while its menu is open; on a
// touch screen they always show. A write in progress dims the row, and a
// finished one flashes it (lib/feedback.ts).
// Every row keeps a checkbox column first (empty without a #select slot), so
// titles line up across groups and with the group headings. Rows carry no
// status color of their own: the group heading above them says the status,
// and only a row that needs you says so, in its #reasons line.
import { computed } from "vue"
import { RouterLink, type RouteLocationRaw } from "vue-router"
import { flashOf, isPending } from "@/lib/feedback"
import { itemTo, ui, type ItemKind } from "@/lib/ui"

const props = defineProps<{
  title: string
  kind?: "goal" | "worktree" | "session"
  id?: string
  /** Where the title links: by default the details panel of the row's kind and id. A session row gives its page. */
  to?: RouteLocationRaw
  checked?: boolean                // the row is in the selection (lib/selection.ts)
}>()
const selected = computed(() => !!props.kind && ui.selected?.kind === props.kind && ui.selected?.id === props.id)
const key = computed(() => (props.kind ? `${props.kind}:${props.id}` : ""))
const busy = computed(() => !!key.value && isPending(key.value))
const flashN = computed(() => (key.value ? flashOf(key.value) : 0))
</script>

<template>
  <div class="group/row relative grid items-center gap-x-4 border-t py-3.5 pl-4 transition-opacity first:border-t-0 hover:bg-muted/50"
    :class="['grid-cols-[1rem_minmax(0,1fr)] @3xl:grid-cols-[1rem_minmax(0,1fr)_auto]',
      $slots.fixed ? 'pr-22' : 'pr-4', checked ? 'bg-primary/5 hover:bg-primary/10' : selected && 'bg-muted', busy && 'opacity-60']" :aria-busy="busy || undefined">
    <span v-if="flashN" :key="flashN" class="changed-flash pointer-events-none absolute inset-0" aria-hidden="true" />
    <div class="relative z-10 flex"><slot name="select" /></div>
    <div class="min-w-0">
      <RouterLink v-if="kind" :to="to ?? itemTo(kind as ItemKind, id!)" data-row-open
        class="block max-w-full truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        :aria-current="selected ? 'true' : undefined">
        {{ title }}
      </RouterLink>
      <div v-else class="truncate text-sm font-medium">{{ title }}</div>
      <slot name="detail" />
      <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <slot name="meta" />
      </div>
      <slot name="reasons" />
    </div>
    <div v-if="$slots.side || $slots.action || ($slots.menu && !$slots.fixed)"
      class="col-start-2 mt-3 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 @3xl:col-start-3 @3xl:mt-0 @3xl:flex-nowrap">
      <slot name="side" />
      <div class="relative z-10 ml-auto flex shrink-0 items-center justify-end gap-1 transition-opacity"
        :class="!selected && !busy && 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100'">
        <slot name="action" />
        <slot v-if="!$slots.fixed" name="menu" />
      </div>
    </div>
    <!-- fixed: an action that always shows, at the right edge with the menu beside it. -->
    <div v-if="$slots.fixed" class="absolute top-2.5 right-3 z-10 flex items-center @3xl:top-1/2 @3xl:-translate-y-1/2">
      <div class="transition-opacity" :class="!selected && !busy && 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100'"><slot name="menu" /></div>
      <slot name="fixed" />
    </div>
  </div>
</template>
