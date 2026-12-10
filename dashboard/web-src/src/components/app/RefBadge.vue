<script setup lang="ts">
// A git name (branch, worktree, repo, tag, commit, path) in a small tinted
// badge, the way GitHub shows branch names. Use it for every monospace name
// so they all look the same. With `to` it is an in-app link; with `href`, a
// link that leaves the app; with neither, plain text.
import { computed } from "vue"
import { RouterLink, type RouteLocationRaw } from "vue-router"
import { safeUrl } from "@/lib/format"

const props = defineProps<{ to?: RouteLocationRaw; href?: string | null; size?: "sm" | "lg"; wrap?: boolean }>()
const url = computed(() => safeUrl(props.href))
const tag = computed(() => (props.to ? RouterLink : url.value ? "a" : "span"))
const attrs = computed(() => (props.to ? { to: props.to } : url.value ? { href: url.value, target: "_blank", rel: "noopener" } : {}))
const linked = computed(() => !!(props.to || url.value))
</script>

<template>
  <component :is="tag" v-bind="attrs"
    class="inline-flex max-w-full min-w-0 items-center rounded-md bg-ref font-mono text-ref-foreground align-middle"
    :class="[
      size === 'lg' ? 'px-2 py-0.5 text-base' : size === 'sm' ? 'px-1 text-[0.7rem] leading-[1.125rem]' : 'px-1.5 text-xs leading-5',
      linked && 'relative z-10 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
    ]"><span :class="wrap ? '[overflow-wrap:anywhere]' : 'truncate'"><slot /></span></component>
</template>
