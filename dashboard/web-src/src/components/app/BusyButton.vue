<script setup lang="ts">
// A button that starts a write. While busy it shows a spinner in place of its
// icon and stays disabled, so a second click cannot send the write twice.
import { Loader2 } from "@lucide/vue"
import { Button, type ButtonVariants } from "@/components/ui/button"

defineProps<{ busy?: boolean; variant?: ButtonVariants["variant"]; size?: ButtonVariants["size"] }>()
</script>

<template>
  <Button :variant="variant" :size="size" :disabled="busy" :aria-busy="busy || undefined">
    <Loader2 v-if="busy" class="animate-spin" aria-hidden="true" />
    <slot />
  </Button>
</template>
