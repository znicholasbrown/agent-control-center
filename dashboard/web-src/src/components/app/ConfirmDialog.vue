<script setup lang="ts">
// The one confirm dialog. Requests come from lib/ui confirm(); checkbox
// groups let the user drop items before a bulk write.
import { computed, ref, watch } from "vue"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { confirmState } from "@/lib/ui"

const checked = ref(new Set<string>())
watch(confirmState, (req) => {
  checked.value = new Set(req?.groups?.flatMap((g) => g.items.map((i) => i.id)) ?? [])
})
const isOpen = computed({
  get: () => !!confirmState.value,
  set: (v: boolean) => { if (!v) finish(false) },
})
const count = computed(() => checked.value.size)
function toggle(id: string, on: boolean | "indeterminate") {
  const s = new Set(checked.value)
  if (on === true) s.add(id); else s.delete(id)
  checked.value = s
}
function finish(ok: boolean) {
  const req = confirmState.value
  if (!req) return
  confirmState.value = null
  req.resolve({ ok, checked: [...checked.value] })
}
</script>

<template>
  <AlertDialog v-model:open="isOpen">
    <AlertDialogContent v-if="confirmState" class="sm:max-w-xl">
      <AlertDialogHeader>
        <AlertDialogTitle>{{ confirmState.title }}</AlertDialogTitle>
        <AlertDialogDescription as="div" class="flex flex-col gap-2 text-left">
          <p v-for="(p, i) in confirmState.paragraphs" :key="i">{{ p }}</p>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div v-if="confirmState.list?.length" class="text-sm">
        <p v-if="confirmState.listTitle" class="mb-1 font-medium">{{ confirmState.listTitle }}</p>
        <ul class="max-h-60 list-disc overflow-y-auto pl-5 font-mono text-xs">
          <li v-for="item in confirmState.list" :key="item">{{ item }}</li>
        </ul>
      </div>
      <div v-if="confirmState.groups?.length" class="max-h-[46vh] overflow-y-auto rounded-md border">
        <fieldset v-for="g in confirmState.groups" :key="g.title" class="border-t px-3 py-2 first:border-t-0">
          <legend class="sr-only">{{ g.title }}</legend>
          <p class="text-sm font-medium" aria-hidden="true">{{ g.title }}</p>
          <p v-if="g.note" class="mb-1 text-xs text-muted-foreground">{{ g.note }}</p>
          <label v-for="item in g.items" :key="item.id" class="flex items-start gap-2 py-1 text-sm">
            <Checkbox :model-value="checked.has(item.id)" class="mt-0.5" @update:model-value="(v) => toggle(item.id, v)" />
            <span class="min-w-0">
              <span class="block truncate">{{ item.label }}</span>
              <span v-if="item.detail" class="block truncate font-mono text-xs text-muted-foreground">{{ item.detail }}</span>
            </span>
          </label>
        </fieldset>
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel @click="finish(false)">{{ confirmState.ok ? "Cancel" : "Close" }}</AlertDialogCancel>
        <AlertDialogAction v-if="confirmState.ok" :disabled="!!confirmState.groups?.length && !count"
          :class="confirmState.danger ? buttonVariants({ variant: 'destructive' }) : ''" @click="finish(true)">
          {{ confirmState.groups?.length && count !== confirmState.groups.flatMap((g) => g.items).length
            ? confirmState.ok.replace(/\d+/, String(count)) : confirmState.ok }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
