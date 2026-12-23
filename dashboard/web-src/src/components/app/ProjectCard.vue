<script setup lang="ts">
// A project's card: icon (click to change), name, status, goal counts, and
// its code locations (clones). The Projects page shows one per project; the
// project page shows its own beside the goals. With `limit`, the list of
// code locations shows that many and a button for the rest.
import { flashOf, isPending } from "@/lib/feedback"
import BusyButton from "./BusyButton.vue"
import { computed, ref } from "vue"
import { RouterLink } from "vue-router"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import RowMenu from "./RowMenu.vue"
import IconTip from "./IconTip.vue"
import { HardDrive } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconPicker from "./IconPicker.vue"
import ProjectIcon from "./ProjectIcon.vue"
import RepoLink from "./RepoLink.vue"
import { ago, fmtSize, plain, plural } from "@/lib/format"
import { projectTo } from "@/lib/ui"
import { removeClone } from "@/lib/actions"
import { projectMenu } from "@/lib/projectMenu"
import { BUCKET_ICON, STATUS_ICON } from "@/lib/icons"
import type { Clone, Project } from "@/lib/types"

const props = defineProps<{ project: Project; onPage?: boolean; limit?: number; showGoal?: boolean }>()
const p = computed(() => props.project)
const STATUS_LABEL: Record<string, string> = { active: "Active", paused: "Paused", done: "Finished" }
const allShown = ref(false)
const clones = computed(() => (props.limit && !allShown.value ? p.value.clones.slice(0, props.limit) : p.value.clones))
const hidden = computed(() => p.value.clones.length - clones.value.length)

function cloneMeta(c: Clone) {
  const parts = []
  if (c.worktrees) parts.push(plural(c.worktrees, "worktree"))
  if (c.open_goals) parts.push(plural(c.open_goals, "open goal"))
  if (c.last_activity) parts.push(`last activity ${ago(c.last_activity)}`)
  return parts.join(", ")
}
// Goal counts as icon badges, most urgent first; zero counts are left out.
// The size on disk shows only on the project's own page.
const counts = computed(() => {
  const t = p.value.goals
  return ([
    ["dangling", t.dangling, t.dangling === 1 ? "needs cleanup" : "need cleanup"],
    ["inflight", t.inflight, "active"],
    ["paused", t.paused, "paused"],
    ["archived", t.archived, "finished"],
  ] as const).filter(([, n]) => n > 0).map(([bucket, n, what]) => ({ bucket, n, label: `${n} ${what}` }))
})
</script>

<template>
  <Card class="relative gap-4 py-5 transition-opacity" :class="isPending(`project:${p.slug}`) && 'opacity-60'" :aria-busy="isPending(`project:${p.slug}`) || undefined">
    <span v-if="flashOf(`project:${p.slug}`)" :key="flashOf(`project:${p.slug}`)" class="changed-flash pointer-events-none absolute inset-0 rounded-[inherit]" aria-hidden="true" />
    <CardHeader class="px-5">
      <CardTitle class="flex items-center gap-2.5 text-base">
        <IconPicker :project="p">
          <button type="button" :aria-label="`Change the icon and color of ${p.name}`"
            class="grid size-8 place-items-center rounded-lg border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <ProjectIcon :project="p" />
          </button>
        </IconPicker>
        <span v-if="onPage" class="truncate">{{ p.name }}</span>
        <RouterLink v-else :to="projectTo(p.slug)" class="truncate rounded-sm underline-offset-4 outline-none hover:underline focus-visible:underline">{{ p.name }}</RouterLink>
        <Tooltip v-if="p.status !== 'active'">
          <TooltipTrigger as-child>
            <Badge variant="outline" tabindex="0"><component :is="STATUS_ICON[p.status]" v-if="STATUS_ICON[p.status]" aria-hidden="true" />{{ STATUS_LABEL[p.status] ?? p.status }}</Badge>
          </TooltipTrigger>
          <TooltipContent>Project status, set in PROJECT.md</TooltipContent>
        </Tooltip>
      </CardTitle>
      <!-- Both indented to line up with the project name, not its icon. The project page shows the summary under its title. -->
      <p v-if="!onPage && p.summary" class="line-clamp-2 pl-[2.625rem] text-sm break-words text-muted-foreground">{{ p.summary.text }}</p>
      <CardDescription class="flex flex-wrap items-center gap-x-3 gap-y-1 pl-[2.625rem] text-xs">
        <IconTip v-for="c in counts" :key="c.bucket" :icon="BUCKET_ICON[c.bucket]" :label="c.label" class="tabular"
          >{{ c.n }}</IconTip>
        <span v-if="!counts.length">No goals</span>
        <IconTip v-if="onPage && p.size_kb != null && p.clones.length" :icon="HardDrive" label="On disk" class="tabular">{{ fmtSize(p.size_kb) }}</IconTip>
      </CardDescription>
      <CardAction><RowMenu :items="projectMenu(p, onPage)" :label="`Actions for ${p.name}`" :heading="p.name" /></CardAction>
    </CardHeader>
    <CardContent class="flex flex-col gap-3 px-5">
      <p v-if="showGoal" class="text-sm" :class="p.goal ? '' : 'text-muted-foreground'">{{ p.goal ? plain(p.goal) : "No goal in PROJECT.md" }}</p>
      <ul v-if="p.flags.length" class="flex flex-col gap-0.5 text-xs text-muted-foreground">
        <li v-for="f in p.flags" :key="f.code">{{ f.text }}</li>
      </ul>
      <div v-if="p.clones.length">
        <h3 v-if="onPage" class="mb-2 text-xs font-medium text-muted-foreground">Code locations ({{ p.clones.length }})</h3>
        <ul class="divide-y rounded-md border">
          <li v-for="c in clones" :key="c.repo" class="flex flex-col gap-0.5 px-4 py-3">
            <span class="flex items-baseline gap-3">
              <RepoLink :project="p.slug" :name="c.repo" class="min-w-0 break-all text-sm font-medium" />
              <span class="ml-auto shrink-0 text-xs text-muted-foreground tabular">{{ fmtSize(c.size_kb) }}</span>
            </span>
            <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span class="min-w-0">
                <span v-if="c.flags.length" class="font-medium text-state-paused-foreground" :title="c.flags[0].text">Unused</span><template v-if="c.flags.length && cloneMeta(c)">, </template>{{ cloneMeta(c) }}
              </span>
              <BusyButton v-if="c.flags.length && !c.worktrees" variant="ghost" size="xs" class="-my-1 ml-auto text-muted-foreground hover:text-destructive"
                :busy="isPending(`clone:${p.slug}/${c.repo}`)" @click="removeClone(p.slug, c.repo)">Remove clone</BusyButton>
            </span>
          </li>
        </ul>
        <Button v-if="limit && p.clones.length > limit" variant="ghost" size="sm" class="mt-1" :aria-expanded="allShown" @click="allShown = !allShown">
          {{ allShown ? "Show fewer" : `Show ${hidden} more` }}
        </Button>
      </div>
      <p v-else class="text-xs text-muted-foreground">No code on disk</p>
    </CardContent>
  </Card>
</template>
