<script setup lang="ts">
// A project's icon in its color. Falls back to a folder until the icon sets
// have loaded, or when PROJECT.md names no icon or an unknown one.
import { computed, onMounted } from "vue"
import { Folder } from "@lucide/vue"
import IconGlyph from "./IconGlyph.vue"
import { colorVar, glyphFor, loadCustomIcons, loadIcons, projectColor } from "@/lib/projectLook"
import type { Project } from "@/lib/types"

const props = withDefaults(defineProps<{ project: Pick<Project, "slug" | "icon" | "color">; size?: "sm" | "md" | "lg" }>(), { size: "sm" })
onMounted(() => (props.project.icon?.includes("/") ? loadCustomIcons() : loadIcons()))
const glyph = computed(() => glyphFor(props.project.icon) ?? { kind: "lucide" as const, component: Folder })
const color = computed(() => colorVar(projectColor(props.project)))
const box = { sm: "size-4", md: "size-5", lg: "size-6" }
</script>

<template>
  <IconGlyph :glyph="glyph" :color="color" :class="box[size]" class="shrink-0" />
</template>
