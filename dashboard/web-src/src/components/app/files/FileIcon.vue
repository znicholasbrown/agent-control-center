<script setup lang="ts">
// A file's icon by kind: document, image, code, or other.
import { computed } from "vue"
import { File, FileCode, FileImage, FileText } from "@lucide/vue"
import { fileKind } from "@/lib/files"

const props = defineProps<{ path: string }>()
const icon = computed(() => ({ doc: FileText, image: FileImage, code: FileCode, other: File })[fileKind(props.path)])
</script>

<template>
  <component :is="icon" aria-hidden="true" />
</template>
