<script setup lang="ts">
// A project's icon and name, as a link to its page (or plain text with
// :link="false", inside another control). Use it wherever a project is named,
// so the icon makes the project easy to recognize.
import { computed } from "vue"
import AppLink from "./AppLink.vue"
import ProjectIcon from "./ProjectIcon.vue"
import { projectName, projects } from "@/lib/store"
import { projectTo } from "@/lib/ui"

const props = withDefaults(defineProps<{ slug: string; link?: boolean; size?: "sm" | "md" }>(), { link: true, size: "sm" })
const project = computed(() => projects.value.find((p) => p.slug === props.slug) ?? { slug: props.slug, icon: null, color: null })
</script>

<template>
  <AppLink v-if="link" :to="projectTo(slug)" class="inline-flex min-w-0 items-center gap-1.5 align-middle">
    <ProjectIcon :project="project" :size="size" /><span class="truncate">{{ projectName(slug) }}</span>
  </AppLink>
  <span v-else class="inline-flex min-w-0 items-center gap-1.5 align-middle">
    <ProjectIcon :project="project" :size="size" /><span class="truncate">{{ projectName(slug) }}</span>
  </span>
</template>
