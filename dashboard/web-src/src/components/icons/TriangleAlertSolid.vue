<script setup lang="ts">
// Lucide's triangle-alert, inverted: a filled triangle with the exclamation
// point cut out, the same way as CircleCheckSolid.
import { useId } from "vue"
const id = `ta-${useId()}`
</script>

<template>
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" class="lucide">
    <mask :id="id">
      <rect width="24" height="24" fill="white" />
      <path d="M12 9v4M12 17h.01" fill="none" stroke="black" stroke-width="2.25" stroke-linecap="round" />
    </mask>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" :mask="`url(#${id})`" />
  </svg>
</template>
