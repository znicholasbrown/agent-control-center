<script setup lang="ts">
// The chat page's right panel: a row of tabs (Context, Files, then one tab
// per open file, at most 5) over the chat's context. The open files and the
// active tab live in lib/open-files.ts, per chat, so a file chip in the
// conversation can open a file here. A file tab with unsaved edits shows a
// dot, and closing it asks first. The panel is wider while a file shows, so
// Markdown is readable. FileView loads on first use, with the Markdown
// renderer, so the page does not grow. Below 1024px the chat page shows
// the panel in a sheet (overlay): it then fills the sheet, and its tab row
// leaves room for the sheet's close button. The tab row never scrolls: file
// tabs share the width left after Context and Files, and their names truncate.
import { computed, defineAsyncComponent } from "vue"
import { X } from "@lucide/vue"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ChatContext from "./ChatContext.vue"
import ChatFiles from "./ChatFiles.vue"
import { fileName } from "@/lib/files"
import { closeFile, isEdited, openFile, panelFiles, type OpenFile } from "@/lib/open-files"
import { confirm } from "@/lib/ui"
import type { ChatLog } from "@/lib/types"

const FileView = defineAsyncComponent(() => import("./FileView.vue"))

const props = defineProps<{ log: ChatLog; overlay?: boolean }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
const chatId = computed(() => props.log.chat.chat_id)
const panel = computed(() => panelFiles(chatId.value))
const fileOpen = computed(() => panel.value.files.some((f) => f.path === panel.value.active))

async function close(f: OpenFile) {
  if (isEdited(f)) {
    const r = await confirm({ title: "Close without saving?", paragraphs: [`Your edits to ${fileName(f.path)} are not saved.`], ok: "Close", danger: true })
    if (!r.ok) return
  }
  closeFile(chatId.value, f.path)
}
</script>

<template>
  <aside aria-label="Chat details" class="flex flex-col bg-background"
    :class="overlay ? 'h-full min-h-0 w-full' : ['shrink-0 border-l', fileOpen ? 'w-[480px]' : 'w-80']">
    <Tabs v-model="panel.active" class="flex min-h-0 flex-1 flex-col gap-0">
      <div class="border-b px-3 py-2" :class="overlay && 'pr-12'">
        <TabsList class="max-w-full justify-start overflow-hidden">
          <TabsTrigger value="context" class="flex-none">Context</TabsTrigger>
          <TabsTrigger value="files" class="flex-none">Files</TabsTrigger>
          <div v-for="f in panel.files" :key="f.path" class="flex h-full max-w-40 min-w-14 flex-1 basis-24 items-center">
            <TabsTrigger :value="f.path" class="min-w-0 justify-start pr-1 font-mono text-xs" :title="f.path">
              <span class="truncate">{{ fileName(f.path) }}</span>
              <span v-if="isEdited(f)" class="size-1.5 shrink-0 rounded-full bg-foreground/70" aria-hidden="true" />
              <span v-if="isEdited(f)" class="sr-only">(edited)</span>
            </TabsTrigger>
            <Tooltip>
              <TooltipTrigger as-child>
                <button type="button" :aria-label="`Close ${fileName(f.path)}`"
                  class="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  @click="close(f)"><X class="size-3.5" aria-hidden="true" /></button>
              </TooltipTrigger>
              <TooltipContent>Close</TooltipContent>
            </Tooltip>
          </div>
        </TabsList>
      </div>
      <TabsContent value="context" class="min-h-0 flex-1 overflow-y-auto">
        <ChatContext :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      </TabsContent>
      <TabsContent value="files" class="min-h-0 flex-1 overflow-y-auto">
        <ChatFiles :log="log" @open="(p) => openFile(chatId, p)" />
      </TabsContent>
      <TabsContent v-for="f in panel.files" :key="f.path" :value="f.path" class="min-h-0 flex-1">
        <FileView :chat="chatId" :project="log.chat.project" :file="f" />
      </TabsContent>
    </Tabs>
  </aside>
</template>
