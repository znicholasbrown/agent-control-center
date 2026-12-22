<script setup lang="ts">
// The New session screen (/sessions/new): the message box, the project, the goals
// to attach, and the harness and model of the first message. Start creates
// the session with the first message and opens it. ?goal=<project/goal> chooses
// that goal's project and attaches the goal. Under the box, the project's
// active goals attach with one click.
// While the box has a draft, the project and attached goals are kept with
// it (lib/drafts.ts "new-setup"), so the New session screen brings all of it
// back. A ?goal= in the URL wins over the kept ones.
// When the session was created but its first message failed, the session opens
// anyway with the error under its message box, so you can send again.
import { computed, ref, watch } from "vue"
import { FolderClosed, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SidebarTrigger } from "@/components/ui/sidebar"
import TabBar from "@/components/app/TabBar.vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AttachGoalButton from "@/components/app/AttachGoalButton.vue"
import ChatComposer from "@/components/app/ChatComposer.vue"
import ProjectIcon from "@/components/app/ProjectIcon.vue"
import { ApiError, activeGoals, sessions, projectName, projects, goalById } from "@/lib/store"
import { pendingGoalStep } from "@/lib/chat"
import { newSession, type Attachments } from "@/lib/session-api"
import { drafts, readDraft, writeDraft, type NewSessionSetup } from "@/lib/drafts"
import { sessionTo, newSessionGoal, router } from "@/lib/ui"

const openProjects = computed(() => projects.value.filter((p) => p.status !== "done").sort((a, b) => a.name.localeCompare(b.name)))
const project = ref<string>("")
const attached = ref<string[]>([])
// The project and goals the URL asks for; else the ones kept with the draft;
// else the project of the newest session, else the first project.
// A ?goal= that the snapshot does not have yet stays pending: it applies once the
// goal arrives, unless you picked another project first.
const pending = ref<string | null>(null)
let autoProject = ""
const choose = (p: string) => { project.value = p; autoProject = p }
function fromUrl() {
  const t = newSessionGoal.value
  const row = t ? goalById.value.get(t) : undefined
  if (row?.goal) {
    pending.value = null
    choose(row.project)
    attached.value = [row.id]
    return
  }
  pending.value = t || null
  const kept = readDraft("new-setup") as Partial<NewSessionSetup> | null
  if (!t && drafts.value.new && typeof kept?.project === "string" && kept.project) {
    choose(kept.project)
    attached.value = Array.isArray(kept.goals) ? kept.goals.filter((x) => typeof x === "string" && x.startsWith(`${kept.project}/`)) : []
    return
  }
  attached.value = []
  choose(sessions.value[0]?.project ?? openProjects.value[0]?.slug ?? "")
}
watch(newSessionGoal, fromUrl, { immediate: true })
// The snapshot can arrive after the page: choose then.
watch(() => projects.value.length + goalById.value.size + sessions.value.length, () => {
  if (!pending.value) {
    if (!project.value) fromUrl()
    return
  }
  const step = pendingGoalStep(!!goalById.value.get(pending.value)?.goal, project.value, autoProject)
  if (step === "drop") pending.value = null
  else if (step === "apply") fromUrl()
  else if (!project.value) choose(sessions.value[0]?.project ?? openProjects.value[0]?.slug ?? "")
})
// Every attached goal belongs to the session's project.
watch(project, (p) => { attached.value = attached.value.filter((t) => t.startsWith(`${p}/`)) })
// Keep the project and goals while the box has a draft; a Start that the server took clears the draft, and so these.
watch([project, attached, () => !!drafts.value.new], ([p, a, has]) => {
  writeDraft("new-setup", has && p ? { project: p, goals: a } satisfies NewSessionSetup : null)
})

const slug = (goal: string) => goal.split("/").slice(1).join("/") || goal
const suggestions = computed(() => (project.value ? activeGoals(project.value).filter((t) => !attached.value.includes(t.id)) : []))
const attach = (t: string) => { if (!attached.value.includes(t)) attached.value = [...attached.value, t] }
const detach = (t: string) => { attached.value = attached.value.filter((x) => x !== t) }

const error = ref<string | null>(null)
const chosen = computed(() => openProjects.value.find((p) => p.slug === project.value) ?? null)
async function start(b: { agent: string; model?: string; message: string } & Attachments) {
  try {
    const id = await newSession({ project: project.value, goals: attached.value, agent: b.agent, model: b.model, message: b.message, images: b.images, files: b.files })
    void router.push(sessionTo(id))
  } catch (e) {
    if (e instanceof ApiError && e.id) {
      void router.push({ ...sessionTo(e.id), state: { sendError: e.message } })
      return
    }
    throw e
  }
}
</script>

<template>
  <div class="flex min-h-svh flex-col">
    <TabBar />
    <div class="px-5 pt-4 md:px-6"><SidebarTrigger class="-ml-1" /></div>
    <div class="mx-auto flex w-full max-w-[780px] flex-col gap-6 px-5 pt-20 pb-16">
      <h1 class="text-2xl font-semibold tracking-tight">New session</h1>
      <ChatComposer v-model:error="error" draft-key="new" :send="start" submit-label="Start" :disabled="!project" autofocus>
        <template #chips>
          <ul v-if="attached.length" class="flex flex-wrap gap-1.5 px-1" aria-label="Attached goals">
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
  </div>
</template>
