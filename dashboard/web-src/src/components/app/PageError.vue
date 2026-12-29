<script setup lang="ts">
// The last action that failed (lib/page-error.ts), as an alert in the page.
import { TriangleAlert, X } from "@lucide/vue"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { pageError } from "@/lib/page-error"
</script>

<template>
  <Alert v-if="pageError" variant="destructive" class="w-auto shrink-0">
    <TriangleAlert aria-hidden="true" />
    <AlertDescription class="[overflow-wrap:anywhere]">{{ pageError }}</AlertDescription>
    <AlertAction><Button variant="ghost" size="sm" @click="pageError = null"><X aria-hidden="true" />Dismiss</Button></AlertAction>
  </Alert>
</template>
