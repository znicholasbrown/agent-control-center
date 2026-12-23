<script setup lang="ts">
// Sign in to one agent CLI. The server runs the CLI's own login command and
// this shows its steps: Claude opens the sign-in page in the browser and can
// take a code from it; Codex gives a one-time code to enter on its page. A
// login that already runs (another tab, a reload) shows its current step.
// The default slot holds actions next to Sign in, and gets `done`.
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { Copy, ExternalLink, Loader2, LogIn } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import CircleCheckSolid from "@/components/icons/CircleCheckSolid.vue"
import BusyButton from "./BusyButton.vue"
import { copy } from "@/lib/actions"
import { agentLabel } from "@/lib/chat"
import { safeUrl } from "@/lib/format"
import { cancelLogin, readLogin, sendLoginCode, startLogin, type LoginView } from "@/lib/login"

const props = withDefaults(defineProps<{
  agent: string
  /** Only a login that ended after this time counts: an earlier one did not prevent the failure. */
  since: string
  /** The CLI has a login: the button is then a second choice. */
  signedIn?: boolean
}>(), { signedIn: false })
const emit = defineEmits<{ "signed-in": [] }>()

const POLL_MS = 1000
const view = ref<LoginView | null>(null)
const error = ref<string | null>(null)
const busy = ref(false)
const code = ref("")
const recent = computed(() => !!view.value?.ended_at && Date.parse(view.value.ended_at) > Date.parse(props.since))
const running = computed(() => view.value?.state === "running")
const done = computed(() => view.value?.state === "done" && recent.value)
const failure = computed(() => error.value ?? (view.value?.state === "failed" && recent.value ? view.value.error : null))

let timer: number | undefined
let gone = false
function show(v: LoginView) {
  if (gone) return
  const was = running.value
  view.value = v
  window.clearTimeout(timer)
  if (v.state === "running") timer = window.setTimeout(() => void run(() => readLogin(props.agent)), POLL_MS)
  else if (was && done.value) emit("signed-in")
}
async function run(call: () => Promise<LoginView>) {
  try {
    const v = await call()
    error.value = null
    show(v)
  } catch (e) {
    error.value = (e as Error).message
    // The server can be back soon: keep reading a login that runs.
    if (running.value && !gone) {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void run(() => readLogin(props.agent)), POLL_MS)
    }
  }
}
async function act(call: () => Promise<LoginView>) {
  busy.value = true
  await run(call)
  busy.value = false
}
const start = () => { code.value = ""; return act(() => startLogin(props.agent)) }
const submit = () => act(() => sendLoginCode(props.agent, code.value.trim()))
onMounted(() => run(() => readLogin(props.agent)))
onBeforeUnmount(() => { gone = true; window.clearTimeout(timer) })
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="view?.credential_var" class="text-muted-foreground">
      The environment variable <code class="font-mono text-xs text-foreground">{{ view.credential_var }}</code> supplies this login.
      Change or remove it, then restart the status page from a new terminal.
    </p>
    <template v-else-if="running && view">
      <p v-if="!view.url" class="flex items-center gap-2 text-muted-foreground" role="status">
        <Loader2 class="size-4 animate-spin" aria-hidden="true" />Starting sign-in
      </p>
      <template v-else-if="view.takes_code">
        <p role="status">Sign in on the page that opened in your browser. If no page opened, open it here and enter the code it gives you.</p>
        <form class="flex flex-wrap items-center gap-2" @submit.prevent="submit">
          <Button as-child variant="outline" size="sm">
            <a :href="safeUrl(view.url) ?? undefined" target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open sign-in page</a>
          </Button>
          <Input v-model="code" class="h-8 w-40 font-mono text-xs" aria-label="Code from the sign-in page" placeholder="Code" autocomplete="off" spellcheck="false" />
          <BusyButton type="submit" size="sm" :busy="busy" :disabled="busy || !code.trim()">Submit code</BusyButton>
          <Button type="button" variant="ghost" size="sm" @click="act(() => cancelLogin(agent))">Cancel</Button>
        </form>
      </template>
      <template v-else>
        <p role="status">Enter this code on the sign-in page.</p>
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="view.code" class="flex items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2.5">
            <code class="font-mono text-sm font-medium">{{ view.code }}</code>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button variant="ghost" size="icon-xs" aria-label="Copy the code" @click="copy(view.code)"><Copy /></Button>
              </TooltipTrigger>
              <TooltipContent>Copy the code</TooltipContent>
            </Tooltip>
          </span>
          <Button as-child variant="outline" size="sm">
            <a :href="safeUrl(view.url) ?? undefined" target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open sign-in page</a>
          </Button>
          <Button variant="ghost" size="sm" @click="act(() => cancelLogin(agent))">Cancel</Button>
        </div>
      </template>
    </template>
    <p v-else-if="done" class="flex items-center gap-2" role="status"><CircleCheckSolid class="size-4 text-track-released" aria-hidden="true" />Signed in to {{ agentLabel(agent) }}</p>
    <p v-if="failure" class="text-destructive [overflow-wrap:anywhere]" role="alert">{{ failure }}</p>
    <div v-if="!running" class="flex flex-wrap items-center gap-2">
      <BusyButton v-if="view && !view.credential_var && !done" :variant="signedIn ? 'outline' : 'default'" size="sm" :busy="busy" @click="start"><LogIn v-if="!busy" aria-hidden="true" />{{ signedIn ? "Sign in again" : "Sign in" }}</BusyButton>
      <slot :done="done" />
    </div>
  </div>
</template>
