<script setup lang="ts">
// The chat page's right panel: a row of tabs over the chat's context. TABS
// lists the tabs in order; add an entry and its TabsContent for a new tab.
import { ref } from "vue"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import ChatContext from "./ChatContext.vue"
import type { ChatLog } from "@/lib/types"

defineProps<{ log: ChatLog }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
const TABS = [{ value: "context", label: "Context" }]
const tab = ref("context")
</script>

<template>
  <aside aria-label="Chat details" class="flex w-80 shrink-0 flex-col border-l bg-background">
    <Tabs v-model="tab" class="flex min-h-0 flex-1 flex-col gap-0">
      <div class="border-b px-3 py-2">
        <TabsList>
          <TabsTrigger v-for="t in TABS" :key="t.value" :value="t.value">{{ t.label }}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="context" class="min-h-0 flex-1 overflow-y-auto">
        <ChatContext :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      </TabsContent>
    </Tabs>
  </aside>
</template>
