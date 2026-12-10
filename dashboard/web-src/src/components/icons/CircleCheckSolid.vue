<script setup lang="ts">
// Lucide's circle-check, inverted: a filled circle with the check cut out.
// The mask makes the check transparent, so it shows whatever is behind the
// icon (a menu, a card, dark mode). Sized like a Lucide icon (24 by 24).
import { useId } from "vue"
const id = `cc-${useId()}`
</script>

<template>
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" class="lucide">
    <mask :id="id">
      <rect width="24" height="24" fill="white" />
      <path d="m8.5 12 2.5 2.5 4.5-5" fill="none" stroke="black" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" />
    </mask>
    <circle cx="12" cy="12" r="11" fill="currentColor" :mask="`url(#${id})`" />
  </svg>
</template>
