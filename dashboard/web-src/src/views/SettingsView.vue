<script setup lang="ts">
// Settings for this machine: desktop notifications (kept in this browser), session summaries, sign-in to each agent CLI, and how to run the status
// page server. The server stores the settings in .state/settings.json
// (dashboard/server/summarizer.ts). Two columns, packed like masonry.
import { computed, onMounted, ref, watch } from "vue"
import { toast } from "vue-sonner"
import { BellRing, Check, Copy, FlaskConical, Server } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import AgentSignIn from "@/components/app/AgentSignIn.vue"
import HarnessMark from "@/components/app/HarnessMark.vue"
import RefBadge from "@/components/app/RefBadge.vue"
import { copy } from "@/lib/actions"
import { getJSON, post } from "@/lib/store"
import { agentLabel } from "@/lib/chat"
import { ago } from "@/lib/format"
import { loginStatuses, type LoginStatus } from "@/lib/login"
import { SETTINGS_ICON } from "@/lib/icons"
import { canInstall, inApp, install } from "@/lib/app-install"
import { canNotify, noticeOptions, notificationsBlocked, notificationsOn, sendTest, setNotifications } from "@/lib/notifications"

interface Known { name: string; bin: string; command: string; auto: boolean; found: boolean }
interface Settings {
  summarizer: {
    enabled: boolean
    source: "settings" | "default" | "off" | "none"
    command: string | null
    known: Known[]
    last: { at: string; session: string; ok: boolean; ms: number; error: string | null } | null
  }
  server: { root: string; port: number; pid: number; started_at: string; url: string; commands: { label: string; command: string }[] }
}
interface TestResult { ok: boolean; ms: number; doing: string | null; needs_you: string | null; output: string; error: string | null; command: string }

const NOTICE_KINDS = [
  { kind: "finished", label: "Finishes a turn" },
  { kind: "question", label: "Asks a question" },
  { kind: "failed", label: "Fails" },
  { kind: "blocked", label: "Waits for a permission" },
] as const
const NOTICE_OPTIONS = [
  { key: "terminal", label: "Include sessions in a terminal" },
  { key: "text", label: "Show the reply, question, or error" },
  { key: "sound", label: "Play a sound" },
] as const

const CLI_KEY = "acc.summaries.cli"
const OTHER = "other"

const settings = ref<Settings | null>(null)
const loadError = ref<string | null>(null)
const cli = ref(localStorage.getItem(CLI_KEY) ?? "claude")
const draft = ref("")
const saving = ref(false)
const testing = ref(false)
const result = ref<TestResult | null>(null)

const sum = computed(() => settings.value?.summarizer)
const picked = computed(() => sum.value?.known.find((k) => k.bin === cli.value) ?? null)
const changed = computed(() => draft.value.trim() !== (sum.value?.command ?? ""))

function show(s: Settings) {
  settings.value = s
  draft.value = s.summarizer.command ?? picked.value?.command ?? ""
}

async function load() {
  try {
    show(await getJSON<Settings>("/api/settings"))
    loadError.value = null
  } catch (e) {
    loadError.value = (e as Error).message
  }
}
onMounted(load)

// The CLIs report what they have stored; an expired login can still show as signed in.
const logins = ref<LoginStatus[] | null>(null)
const loginsError = ref<string | null>(null)
// Logins that ended before this time are not news: the rows then show Sign in again, not the result.
const loginsAt = ref(new Date().toISOString())
async function loadLogins() {
  try {
    logins.value = await loginStatuses()
    loginsError.value = null
  } catch (e) {
    loginsError.value = (e as Error).message
  }
}
onMounted(loadLogins)
async function onSignedIn(agent: string) {
  toast.success(`Signed in to ${agentLabel(agent)}`)
  loginsAt.value = new Date().toISOString()
  await loadLogins()
}
const loginText = (l: LoginStatus) => (!l.installed ? "Not installed" : l.signed_in ? "Signed in" : "Not signed in")

// Picking a CLI fills in its command. The choice is kept in this browser.
watch(cli, (v) => {
  localStorage.setItem(CLI_KEY, v)
  if (picked.value) draft.value = picked.value.command
  result.value = null
})

async function change(body: { command?: string; enabled?: boolean }, done: string) {
  saving.value = true
  try {
    const r = await post<{ ok: boolean; settings: Settings }>("/api/settings/summarizer", body)
    show(r.settings)
    toast.success(done)
  } catch (e) {
    toast.error(`Could not save: ${(e as Error).message}`)
  } finally {
    saving.value = false
  }
}

const toggle = (on: boolean) => change({ enabled: on }, on ? "Session summaries are on" : "Session summaries are off")

async function test() {
  testing.value = true
  result.value = null
  try {
    result.value = await post<TestResult>("/api/settings/summarizer/test", { command: draft.value.trim() })
  } catch (e) {
    result.value = { ok: false, ms: 0, doing: null, needs_you: null, output: "", error: (e as Error).message, command: draft.value }
  } finally {
    testing.value = false
  }
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
// Commands show relative to the control center; the copy button copies the full path.
const short = (cmd: string) => (settings.value ? cmd.split(settings.value.server.root + "/").join("") : cmd)
</script>

<template>
  <p v-if="loadError" class="mt-6 text-sm text-destructive">Could not load the settings: {{ loadError }}</p>
  <div v-if="settings && sum" class="mx-auto mt-6 max-w-6xl columns-1 gap-6 @4xl:columns-2">
    <section class="mb-6 break-inside-avoid rounded-xl border bg-card text-sm" aria-labelledby="notifications-h">
      <header class="flex items-start gap-3 p-5">
        <component :is="SETTINGS_ICON.notifications" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <h2 id="notifications-h" class="font-semibold">Desktop notifications</h2>
          <p class="mt-1 text-muted-foreground">Tell you when an agent finishes or needs you, while this page is open in a tab.</p>
        </div>
        <label class="flex shrink-0 items-center gap-2 text-xs font-medium">
          {{ notificationsOn ? "On" : "Off" }}
          <Switch :model-value="notificationsOn" :disabled="!canNotify || notificationsBlocked" aria-labelledby="notifications-h" @update:model-value="setNotifications" />
        </label>
      </header>
      <p v-if="!canNotify" class="border-t px-5 py-4 text-muted-foreground">This browser has no notifications.</p>
      <p v-else-if="notificationsBlocked" class="border-t px-5 py-4 text-muted-foreground">The browser blocks notifications from this page. Allow them in its site settings, then load the page again.</p>
      <div v-else-if="notificationsOn" class="flex flex-col gap-4 border-t p-5">
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-xs font-medium text-muted-foreground">Notify when an agent</legend>
          <label v-for="k in NOTICE_KINDS" :key="k.kind" class="flex w-fit items-center gap-2">
            <Checkbox v-model="noticeOptions.kinds[k.kind]" />{{ k.label }}
          </label>
        </fieldset>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-xs font-medium text-muted-foreground">Options</legend>
          <label v-for="o in NOTICE_OPTIONS" :key="o.key" class="flex w-fit items-center gap-2">
            <Checkbox v-model="noticeOptions[o.key]" />{{ o.label }}
          </label>
        </fieldset>
        <Button variant="outline" size="sm" class="w-fit" @click="sendTest"><BellRing />Send a test notification</Button>
      </div>
    </section>

    <section v-if="canInstall && !inApp" class="mb-6 break-inside-avoid rounded-xl border bg-card text-sm" aria-labelledby="app-h">
      <header class="flex items-start gap-3 p-5">
        <component :is="SETTINGS_ICON.app" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <h2 id="app-h" class="font-semibold">App</h2>
          <p class="mt-1 text-muted-foreground">Open this page in its own window. While the app is open, notifications show its name and icon.</p>
        </div>
        <Button variant="outline" size="sm" class="shrink-0" @click="install">Install</Button>
      </header>
    </section>

    <section class="mb-6 break-inside-avoid rounded-xl border bg-card text-sm" aria-labelledby="summaries-h">
      <header class="flex items-start gap-3 p-5">
        <component :is="SETTINGS_ICON.summaries" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <h2 id="summaries-h" class="font-semibold">Session summaries</h2>
          <p class="mt-1 text-muted-foreground">Show what each waiting session is doing and what it needs from you.</p>
        </div>
        <label class="flex shrink-0 items-center gap-2 text-xs font-medium">
          {{ sum.enabled ? "On" : "Off" }}
          <Switch :model-value="sum.enabled" :disabled="saving" aria-labelledby="summaries-h" @update:model-value="toggle" />
        </label>
      </header>

      <p v-if="!sum.enabled" class="border-t px-5 py-4 text-muted-foreground">Rows show the agent's last reply instead.</p>
      <div v-else class="flex flex-col gap-4 border-t p-5">
        <div class="flex flex-col gap-1.5">
          <label for="summary-cli" class="text-xs font-medium text-muted-foreground">Agent CLI</label>
          <Select v-model="cli">
            <SelectTrigger id="summary-cli" class="w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="k in sum.known" :key="k.bin" :value="k.bin">{{ k.name }}</SelectItem>
              <SelectItem :value="OTHER">Other</SelectItem>
            </SelectContent>
          </Select>
          <p v-if="picked && !picked.found" class="text-xs text-muted-foreground">Not installed on this machine.</p>
        </div>

        <form class="flex flex-col gap-1.5" @submit.prevent="change({ command: draft.trim() }, 'Saved the command')">
          <label for="summary-command" class="text-xs font-medium text-muted-foreground">Command</label>
          <Input id="summary-command" v-model="draft" class="font-mono text-xs" spellcheck="false" autocomplete="off"
            placeholder="Reads the prompt on standard input" />
          <div class="mt-1 flex items-center gap-2">
            <Button type="submit" size="sm" :disabled="saving || !changed || !draft.trim()"><Check />Save</Button>
            <Button type="button" variant="outline" size="sm" :disabled="testing || !draft.trim()" :aria-busy="testing" @click="test">
              <FlaskConical />{{ testing ? "Testing" : "Test" }}
            </Button>
          </div>
        </form>

        <div v-if="result" class="rounded-lg border p-3" :class="result.ok ? 'bg-muted/40' : 'border-destructive/40 bg-destructive/5'" role="status">
          <p class="font-medium">{{ result.ok ? `It works (${seconds(result.ms)})` : "The test failed" }}</p>
          <dl v-if="result.doing || result.needs_you" class="mt-2 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt class="text-muted-foreground">Doing</dt><dd>{{ result.doing ?? "None" }}</dd>
            <dt class="text-muted-foreground">Needs you</dt><dd>{{ result.needs_you ?? "None" }}</dd>
          </dl>
          <p v-if="result.error" class="mt-2 [overflow-wrap:anywhere] font-mono text-xs">{{ result.error }}</p>
          <details v-if="result.output && !result.ok" class="mt-2">
            <summary class="cursor-pointer text-xs text-muted-foreground">Show the output</summary>
            <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-xs">{{ result.output }}</pre>
          </details>
        </div>

        <p v-if="sum.last" class="text-xs text-muted-foreground">
          <template v-if="sum.last.ok">Last summary {{ ago(sum.last.at) }}, in {{ seconds(sum.last.ms) }}.</template>
          <template v-else>Last summary failed {{ ago(sum.last.at) }}: <span class="font-mono">{{ sum.last.error }}</span></template>
        </p>
      </div>
    </section>

    <section class="mb-6 break-inside-avoid rounded-xl border bg-card text-sm" aria-labelledby="sign-in-h">
      <header class="flex items-start gap-3 p-5">
        <component :is="SETTINGS_ICON.signIn" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <h2 id="sign-in-h" class="font-semibold">Agent sign-in</h2>
          <p class="mt-1 text-muted-foreground">The login that each agent CLI has on this machine.</p>
        </div>
      </header>
      <p v-if="loginsError" class="border-t px-5 py-4 text-destructive">Could not read the logins: {{ loginsError }}</p>
      <p v-else-if="!logins" class="border-t px-5 py-4 text-muted-foreground">Loading…</p>
      <ul v-else class="flex flex-col divide-y border-t">
        <li v-for="l in logins" :key="l.agent" class="flex flex-col gap-3 px-5 py-4">
          <p class="flex items-center gap-2"><HarnessMark :agent="l.agent" /><span class="font-medium">{{ agentLabel(l.agent) }}</span>
            <span class="ml-auto text-muted-foreground">{{ loginText(l) }}</span></p>
          <AgentSignIn v-if="l.installed" :agent="l.agent" :since="loginsAt" :signed-in="l.signed_in" @signed-in="onSignedIn(l.agent)" />
        </li>
      </ul>
    </section>

    <section class="mb-6 break-inside-avoid rounded-xl border bg-card text-sm" aria-labelledby="server-h">
      <header class="flex items-start gap-3 p-5">
        <Server class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <h2 id="server-h" class="font-semibold">Status page server</h2>
          <p class="mt-1 text-muted-foreground">
            Runs at <a :href="settings.server.url" class="text-foreground underline-offset-2 hover:underline">{{ settings.server.url }}</a>
            since {{ ago(settings.server.started_at) }}, as process {{ settings.server.pid }}.
          </p>
        </div>
      </header>
      <ul class="flex flex-col divide-y border-t">
        <li v-for="c in settings.server.commands" :key="c.command" class="flex items-center gap-3 px-5 py-2.5">
          <div class="min-w-0 flex-1">
            <p>{{ c.label }}</p>
            <code class="mt-0.5 block break-all font-mono text-xs text-muted-foreground">{{ short(c.command) }}</code>
          </div>
          <Tooltip>
            <TooltipTrigger as-child>
              <Button variant="ghost" size="icon-sm" :aria-label="`Copy the command: ${c.label}`" @click="copy(c.command)"><Copy /></Button>
            </TooltipTrigger>
            <TooltipContent>Copy the command</TooltipContent>
          </Tooltip>
        </li>
      </ul>
      <p class="border-t px-5 py-3 text-xs text-muted-foreground">Control center folder: <RefBadge size="sm" wrap>{{ settings.server.root }}</RefBadge></p>
    </section>
  </div>
</template>
