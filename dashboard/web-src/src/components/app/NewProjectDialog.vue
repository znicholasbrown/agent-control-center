<script setup lang="ts">
// New project: the /start-project steps from the page. The form asks for a
// name, an optional goal, the repos, and optional links; the server writes the
// project files, clones each repo, and pushes the docs
// (dashboard/server/new-project.ts). The steps show here while they run.
import { computed, reactive, ref, watch } from "vue"
import { toast } from "vue-sonner"
import { Check, CircleX, Loader2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import IconPicker from "./IconPicker.vue"
import RepoPicker from "./RepoPicker.vue"
import ProjectIcon from "./ProjectIcon.vue"
import { fetchState, getJSON, streamPost } from "@/lib/store"
import { newProjectOpen, openProject } from "@/lib/ui"

interface Info { color: string; repos: { name: string; remote: string; projects: string[] }[]; projects: { slug: string; name: string; repos: { name: string; remote: string }[] }[] }
interface Created { slug: string; cloned: string[]; failed: { repo: string; error: string }[]; pushed: boolean; push_error: string | null }
type StepState = "waiting" | "running" | "done" | "blocked"

const NONE = "none"
const info = ref<Info | null>(null)
const form = reactive({ name: "", slug: "", goal: "", repos: [] as string[], extends: NONE, tracker: "", icon: "folder", color: "blue" })
const slugEdited = ref(false)
const error = ref<string | null>(null)
const phase = ref<"form" | "running" | "done">("form")
const steps = ref<{ id: string; label: string; state: StepState; detail?: string[] }[]>([])
const created = ref<Created | null>(null)

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64)
const repoName = (remote: string) => remote.trim().replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") ?? ""
const remotes = computed(() => form.repos)

watch(() => form.name, (n) => { if (!slugEdited.value) form.slug = slugify(n) })
// Extending a project starts from its repos.
watch(() => form.extends, (slug) => {
  const p = info.value?.projects.find((x) => x.slug === slug)
  if (p && !remotes.value.length) form.repos = p.repos.map((r) => r.remote)
})

watch(newProjectOpen, async (o) => {
  if (!o || phase.value === "running") return
  Object.assign(form, { name: "", slug: "", goal: "", repos: [], extends: NONE, tracker: "", icon: "folder" })
  slugEdited.value = false
  error.value = null
  phase.value = "form"
  created.value = null
  try {
    info.value = await getJSON<Info>("/api/project/new")
    form.color = info.value.color
  } catch { /* suggestions are optional */ }
})

function setStep(id: string, state: StepState, detail?: string[]) {
  const s = steps.value.find((x) => x.id === id)
  if (s) Object.assign(s, { state, detail })
}

async function create() {
  error.value = null
  const body = {
    name: form.name, slug: form.slug, goal: form.goal, tracker: form.tracker, icon: form.icon, color: form.color,
    extends: form.extends === NONE ? null : form.extends,
    repos: remotes.value.map((remote) => ({ remote })),
  }
  steps.value = [
    { id: "write", label: "Write the project files", state: "waiting" },
    ...remotes.value.map((r) => ({ id: `clone:${repoName(r)}`, label: `Clone ${repoName(r)}`, state: "waiting" as StepState })),
    { id: "push", label: "Push the docs", state: "waiting" },
  ]
  let started = false
  try {
    const r = await streamPost<Created>("/api/project/create", body, (step, state, detail) => {
      if (!started) { started = true; phase.value = "running" }
      setStep(step, state, detail)
    })
    created.value = r
    phase.value = "done"
    await fetchState()
    if (!r.failed.length && r.pushed) toast.success(`Created ${form.name}.`)
  } catch (e) {
    // Before the first step, the form was refused: show why under the form.
    if (!started) error.value = (e as Error).message
    else { phase.value = "done"; toast.error((e as Error).message) }
  }
}

function openIt() {
  const slug = created.value?.slug
  newProjectOpen.value = false
  if (slug) openProject(slug)
}
</script>

<template>
  <Dialog v-model:open="newProjectOpen">
    <DialogContent class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription v-if="phase === 'form'">Creates the project folder and clones its repos.</DialogDescription>
        <DialogDescription v-else>{{ form.name }}</DialogDescription>
      </DialogHeader>

      <form v-if="phase === 'form'" id="new-project" class="flex flex-col gap-4 text-sm" @submit.prevent="create">
        <div class="flex flex-col gap-1.5">
          <label for="np-name" class="text-xs font-medium text-muted-foreground">Name</label>
          <div class="flex items-center gap-2">
            <IconPicker :project="{ slug: form.slug || 'new', icon: form.icon, color: form.color }"
              :save="(icon: string, color: string) => { form.icon = icon; form.color = color }">
              <button type="button" aria-label="Choose the icon and color"
                class="grid size-9 shrink-0 place-items-center rounded-lg border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <ProjectIcon :project="{ slug: form.slug || 'new', icon: form.icon, color: form.color }" />
              </button>
            </IconPicker>
            <Input id="np-name" v-model="form.name" autofocus autocomplete="off" placeholder="Billing page redesign" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="np-slug" class="text-xs font-medium text-muted-foreground">Folder name</label>
          <Input id="np-slug" v-model="form.slug" class="font-mono text-xs" spellcheck="false" autocomplete="off" @input="slugEdited = true" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="np-goal" class="text-xs font-medium text-muted-foreground">Goal (optional)</label>
          <Textarea id="np-goal" v-model="form.goal" rows="2" placeholder="What does done look like?" />
        </div>

        <div class="flex flex-col gap-1.5">
          <span id="np-repos" class="text-xs font-medium text-muted-foreground">Repos</span>
          <RepoPicker v-model="form.repos" :known="info?.repos ?? []" />
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label for="np-extends" class="text-xs font-medium text-muted-foreground">Extends (optional)</label>
            <Select v-model="form.extends">
              <SelectTrigger id="np-extends" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem :value="NONE">None</SelectItem>
                <SelectItem v-for="p in info?.projects ?? []" :key="p.slug" :value="p.slug">{{ p.name }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="flex flex-col gap-1.5">
            <label for="np-tracker" class="text-xs font-medium text-muted-foreground">Tracker link (optional)</label>
            <Input id="np-tracker" v-model="form.tracker" spellcheck="false" autocomplete="off" placeholder="Linear or GitHub URL" />
          </div>
        </div>
        <p v-if="error" class="text-destructive" role="alert">{{ error }}</p>
      </form>

      <ul v-else class="flex flex-col gap-2 text-sm" aria-live="polite">
        <li v-for="s in steps" :key="s.id" class="flex items-start gap-2">
          <Loader2 v-if="s.state === 'running'" class="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Running" />
          <Check v-else-if="s.state === 'done'" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="Done" />
          <CircleX v-else-if="s.state === 'blocked'" class="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Failed" />
          <span v-else class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div class="min-w-0">
            <p :class="s.state === 'waiting' && 'text-muted-foreground'">{{ s.label }}</p>
            <p v-for="d in s.detail ?? []" :key="d" class="[overflow-wrap:anywhere] font-mono text-xs text-muted-foreground">{{ d }}</p>
          </div>
        </li>
        <li v-if="created?.failed.length" class="mt-2 text-muted-foreground">
          The failed repos stay in PROJECT.md. The next /resume-project in this project clones them.
        </li>
        <li v-if="created && !created.pushed" class="text-muted-foreground">The docs are not pushed. The next agent session pushes them when it ends.</li>
      </ul>

      <DialogFooter>
        <template v-if="phase === 'form'">
          <Button type="button" variant="ghost" @click="newProjectOpen = false">Cancel</Button>
          <Button type="submit" form="new-project" :disabled="!form.name.trim() || !form.slug">Create project</Button>
        </template>
        <Button v-else :disabled="phase === 'running'" @click="openIt">Open project</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
