<script setup lang="ts">
// New goal: the form asks for a project, a name, a file name, an optional description,
// and an optional ticket. The server runs bin/goal-new and pushes the docs
// (dashboard/server/new-goal.ts); the steps show here while they run, as in
// New project. Opened from a session's Attach goal list (lib/ui.ts openNewGoal),
// the project is fixed and the new goal is attached when it exists.
import { computed, reactive, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { toast } from "vue-sonner"
import { Check, CircleX, Loader2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { fetchState, projects, streamPost } from "@/lib/store"
import { newGoal, goalTo, ui } from "@/lib/ui"

interface Created { id: string; pushed: boolean; push_error: string | null }
type StepState = "waiting" | "running" | "done" | "blocked"

const router = useRouter()
const form = reactive({ project: "", name: "", slug: "", description: "", ticket: "" })
const slugEdited = ref(false)
const error = ref<string | null>(null)
const phase = ref<"form" | "running" | "done">("form")
const steps = ref<{ id: string; label: string; state: StepState; detail?: string[] }[]>([])
const created = ref<Created | null>(null)

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64)
// Projects that take new work, and the fixed one even when it does not.
const choices = computed(() => projects.value.filter((p) => p.status === "active" || p.status === "paused" || p.slug === form.project))

watch(() => form.name, (n) => { if (!slugEdited.value) form.slug = slugify(n) })

watch(() => newGoal.open, (o) => {
  if (!o || phase.value === "running") return
  Object.assign(form, { project: newGoal.project ?? ui.scope ?? "", name: newGoal.name, slug: slugify(newGoal.name), description: "", ticket: "" })
  slugEdited.value = false
  error.value = null
  phase.value = "form"
  created.value = null
})

function setStep(id: string, state: StepState, detail?: string[]) {
  const s = steps.value.find((x) => x.id === id)
  if (s) Object.assign(s, { state, detail })
}

async function create() {
  // Keep the opener's choices: the dialog may close, and open again from
  // somewhere else, while this run's push still goes on.
  const onCreated = newGoal.onCreated
  const name = form.name
  error.value = null
  steps.value = [
    { id: "write", label: "Write the goal file", state: "waiting" },
    { id: "push", label: "Push the docs", state: "waiting" },
  ]
  let started = false
  try {
    const r = await streamPost<Created>("/api/goal/create", { ...form }, (step, state, detail) => {
      if (!started) { started = true; phase.value = "running" }
      setStep(step, state, detail)
    })
    created.value = r
    phase.value = "done"
    await fetchState()
    if (onCreated) {
      // From a session: attach the goal and close; the session shows it.
      newGoal.open = false
      onCreated(r.id)
      toast.success(`Created ${name}.`)
    } else if (r.pushed) {
      toast.success(`Created ${name}.`)
    }
  } catch (e) {
    // Before the first step, the form was refused: show why under the form.
    if (!started) error.value = (e as Error).message
    else { phase.value = "done"; toast.error((e as Error).message) }
  }
}

function openIt() {
  const r = created.value
  newGoal.open = false
  if (r) void router.push(goalTo({ id: r.id, project: r.id.split("/")[0] }))
}
</script>

<template>
  <Dialog v-model:open="newGoal.open">
    <DialogContent class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>New goal</DialogTitle>
        <DialogDescription v-if="phase === 'form'">Creates the goal file. A worktree comes later, when work on code starts.</DialogDescription>
        <DialogDescription v-else>{{ form.name }}</DialogDescription>
      </DialogHeader>

      <form v-if="phase === 'form'" id="new-goal" class="flex flex-col gap-4 text-sm" @submit.prevent="create">
        <div class="flex flex-col gap-1.5">
          <label for="nt-project" class="text-xs font-medium text-muted-foreground">Project</label>
          <Select v-model="form.project" :disabled="newGoal.fixed">
            <SelectTrigger id="nt-project" class="w-full"><SelectValue placeholder="Choose a project" /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="p in choices" :key="p.slug" :value="p.slug">{{ p.name }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="nt-name" class="text-xs font-medium text-muted-foreground">Name</label>
          <Input id="nt-name" v-model="form.name" autofocus autocomplete="off" placeholder="Fix the login redirect" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="nt-slug" class="text-xs font-medium text-muted-foreground">File name</label>
          <Input id="nt-slug" v-model="form.slug" class="font-mono text-xs" spellcheck="false" autocomplete="off" @input="slugEdited = true" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="nt-description" class="text-xs font-medium text-muted-foreground">Description (optional)</label>
          <Textarea id="nt-description" v-model="form.description" rows="2" placeholder="What does done look like?" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="nt-ticket" class="text-xs font-medium text-muted-foreground">Ticket (optional)</label>
          <Input id="nt-ticket" v-model="form.ticket" spellcheck="false" autocomplete="off" placeholder="Linear or GitHub reference or URL" />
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
        <li v-if="created && !created.pushed" class="text-muted-foreground">The docs are not pushed. The next agent session pushes them when it ends.</li>
      </ul>

      <DialogFooter>
        <template v-if="phase === 'form'">
          <Button type="button" variant="ghost" @click="newGoal.open = false">Cancel</Button>
          <Button type="submit" form="new-goal" :disabled="!form.project || !form.name.trim() || !form.slug">Create goal</Button>
        </template>
        <Button v-else :disabled="phase === 'running' || !created" @click="openIt">Open goal</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
