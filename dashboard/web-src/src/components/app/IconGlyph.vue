<script setup lang="ts">
// Draws one icon. A one-color custom icon is a mask filled with the color, so
// it follows the project color like a Lucide icon; a multi-color one (a brand
// logo) is an image and keeps its own colors.
import type { Glyph } from "@/lib/projectLook"
defineProps<{ glyph: Glyph; color: string }>()
</script>

<template>
  <component :is="glyph.component" v-if="glyph.kind === 'lucide'" :style="{ color }" aria-hidden="true" />
  <span v-else-if="glyph.kind === 'mask'" aria-hidden="true" class="inline-block"
    :style="{ background: color, maskImage: `url(${glyph.url})`, maskSize: 'contain', maskRepeat: 'no-repeat', maskPosition: 'center' }" />
  <img v-else :src="glyph.url" alt="" loading="lazy" decoding="async" class="object-contain" />
</template>
