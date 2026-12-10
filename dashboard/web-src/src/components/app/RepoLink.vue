<script setup lang="ts">
// A repo name: links to its row on Releases when it has releases, else to GitHub.
import { computed } from "vue"
import AppLink from "./AppLink.vue"
import ExtLink from "./ExtLink.vue"
import { releaseTo } from "@/lib/ui"
import { repoOf, repoUrl } from "@/lib/links"

const props = defineProps<{ project: string; name: string }>()
const repo = computed(() => repoOf(props.project, props.name))
</script>

<template>
  <AppLink v-if="repo?.release.tag" :to="releaseTo(repo.key)">{{ name }}</AppLink>
  <ExtLink v-else :href="repoUrl(repo)">{{ name }}</ExtLink>
</template>
