<script setup lang="ts">
// The form of a new session: the message box with the project, the attached
// goals, and the harness and model; under it, the project's active goals. The
// New session screen and the Queue's new session dialog use it. `follows` is the
// session that this one follows up on: it shows with the goals, and can go.
import { computed } from "vue"
import { CornerDownRight, FolderClosed, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AttachGoalButton from "./AttachGoalButton.vue"
import ChatComposer from "./ChatComposer.vue"
import ProjectIcon from "./ProjectIcon.vue"
import { activeGoals, projectName, projects, sessions } from "@/lib/store"
import type { Attachments } from "@/lib/session-api"

defineProps<{
  draftKey: string
  send: (b: { agent: string; model?: string; message: string } & Attachments) => Promise<void>
}>()
const project = defineModel<string>("project", { required: true })
const attached = defineModel<string[]>("attached", { required: true })
const follows = defineModel<string | null>("follows", { default: null })
const error = defineModel<string | null>("error", { default: null })

const openProjects = computed(() => projects.value.filter((p) => p.status !== "done").sort((a, b) => a.name.localeCompare(b.name)))
const chosen = computed(() => openProjects.value.find((p) => p.slug === project.value) ?? null)
const followed = computed(() => sessions.value.find((s) => s.id === follows.value) ?? null)
const slug = (goal: string) => goal.split("/").slice(1).join("/") || goal
const suggestions = computed(() => (project.value ? activeGoals(project.value).filter((t) => !attached.value.includes(t.id)) : []))
const attach = (t: string) => { if (!attached.value.includes(t)) attached.value = [...attached.value, t] }
const detach = (t: string) => { attached.value = attached.value.filter((x) => x !== t) }
</script>

<template>
  <div class="flex min-w-0 flex-col gap-6">
    <ChatComposer v-model:error="error" :draft-key="draftKey" :send="send" submit-label="Start" :disabled="!project" autofocus>
      <template #chips>
        <ul v-if="attached.length || followed" class="flex flex-wrap gap-1.5 px-1" aria-label="Attached">
          <li v-if="followed" class="inline-flex min-w-0 items-center gap-1 rounded-md border bg-muted/50 py-0.5 pr-0.5 pl-2 text-xs">
            <Tooltip>
              <TooltipTrigger as-child>
                <span tabindex="0" class="inline-flex min-w-0 items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <CornerDownRight class="size-3.5 shrink-0" aria-hidden="true" /><span class="max-w-80 truncate">{{ followed.title }}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>Follows up on this session. The agent gets its logs.</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button type="button" variant="ghost" size="icon-xs" :aria-label="`Remove ${followed.title}`" @click="follows = null"><X /></Button>
              </TooltipTrigger>
              <TooltipContent>Remove</TooltipContent>
            </Tooltip>
          </li>
          <li v-for="t in attached" :key="t" class="inline-flex items-center gap-1 rounded-md border bg-muted/50 py-0.5 pr-0.5 pl-2 font-mono text-xs">
            {{ slug(t) }}
            <Tooltip>
              <TooltipTrigger as-child>
                <Button type="button" variant="ghost" size="icon-xs" :aria-label="`Remove ${slug(t)}`" @click="detach(t)"><X /></Button>
              </TooltipTrigger>
              <TooltipContent>Remove</TooltipContent>
            </Tooltip>
          </li>
        </ul>
      </template>
      <template #start>
        <Select v-model="project">
          <SelectTrigger variant="ghost" size="sm" class="max-w-56" aria-label="Project">
            <SelectValue placeholder="Project">
              <span class="flex min-w-0 items-center gap-1.5">
                <ProjectIcon v-if="chosen" :project="chosen" />
                <FolderClosed v-else aria-hidden="true" />
                <span class="truncate">{{ chosen?.name ?? "Project" }}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="start" class="max-h-80">
            <SelectItem v-for="p in openProjects" :key="p.slug" :value="p.slug">
              <ProjectIcon :project="p" />{{ p.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <AttachGoalButton variant="ghost" :project="project || null" :attached="attached" @pick="attach" />
      </template>
    </ChatComposer>
    <section v-if="project && suggestions.length" aria-labelledby="new-session-active-h" class="flex flex-col gap-2">
      <h2 id="new-session-active-h" class="text-xs font-medium text-muted-foreground">Active goals in {{ projectName(project) }}</h2>
      <div class="flex flex-wrap gap-2">
        <Button v-for="t in suggestions" :key="t.id" type="button" variant="outline" size="sm" class="font-mono text-xs" @click="attach(t.id)">{{ t.goal }}</Button>
      </div>
    </section>
  </div>
</template>
