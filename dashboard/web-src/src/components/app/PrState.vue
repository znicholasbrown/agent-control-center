<script setup lang="ts">
// A pull request's state as an icon (merged, open, draft, closed), with the
// state and review decision in the tooltip.
import { computed } from "vue"
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "@lucide/vue"
import IconTip from "./IconTip.vue"
import { reviewWords } from "@/lib/format"
import type { PullRequest } from "@/lib/types"

const props = defineProps<{ pr: PullRequest }>()
const look = computed(() => {
  const review = props.pr.reviewDecision ? `, ${reviewWords(props.pr.reviewDecision)}` : ""
  if (props.pr.state === "MERGED") return { icon: GitMerge, label: "Merged", cls: "text-track-merged-foreground" }
  if (props.pr.state === "CLOSED") return { icon: GitPullRequestClosed, label: "Closed without merging", cls: "text-state-cleanup-foreground" }
  if (props.pr.isDraft) return { icon: GitPullRequestDraft, label: `Draft${review}`, cls: "text-muted-foreground" }
  return { icon: GitPullRequest, label: `Open${review}`, cls: "text-track-pr" }
})
</script>

<template>
  <IconTip :icon="look.icon" :label="look.label" :class="look.cls" icon-class="size-4" />
</template>
