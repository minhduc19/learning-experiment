<script setup>
import ToolIcon from './ToolIcon.vue'

// The result and buttons that go with a handwriting pad, in the side bar and in the bubble.
defineProps({ mark: { type: Object, required: true }, label: String, correct: Boolean, engine: String })
defineEmits(['undo', 'clear', 'ocr', 'check'])
</script>

<template>
  <!-- Kept to one line so that results never move the pads. -->
  <p class="result" :class="{ right: correct, full: mark.revealed }" role="status">{{ label }}</p>
  <div class="ink-actions">
    <button title="Undo stroke" aria-label="Undo" :disabled="!mark.ink.length" @click="$emit('undo')"><ToolIcon name="undo"/></button>
    <button title="Clear writing" aria-label="Clear" :disabled="!mark.ink.length" @click="$emit('clear')"><ToolIcon name="clear"/></button>
    <button class="choices" :title="'Handwriting OCR: ' + engine" aria-label="Choose handwriting OCR" aria-haspopup="true" :disabled="mark.check?.busy" @click="$emit('ocr', $event)"><ToolIcon name="scan"/></button>
    <button v-if="mark.known" disabled>Correct</button>
    <button v-else-if="!mark.check || mark.check.busy" class="primary" :disabled="!mark.ink.length || !mark.capture.text || !!mark.check" @click="$emit('check')">{{ mark.check ? 'Checking…' : 'Check' }}</button>
    <button v-else-if="!mark.revealed" class="primary" @click="mark.revealed = true">Show answer</button>
    <button v-else class="primary" @click="mark.known = true">I got it right</button>
  </div>
</template>

<style scoped>
.result { margin: 0; min-height: 1.5em; font-size: .9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.result.full { white-space: pre-line; }
.result.right { color: var(--right, #6fd08c); }
.ink-actions { display: grid; grid-template-columns: repeat(3, 2.3rem) minmax(0, 1fr); gap: .3rem; }
.ink-actions button { display: grid; place-items: center; height: 2.6rem; padding: 0; white-space: nowrap; color: inherit; background: var(--button, #34343b); border: 1px solid var(--button-edge, #4a4a54); border-radius: .4rem; cursor: pointer; }
/* Safari ignores taps on disabled buttons; let what is behind take them. */
.ink-actions button:disabled { opacity: .4; pointer-events: none; }
.ink-actions .primary { padding: 0 .4rem; font-size: .85rem; line-height: 1.15; white-space: normal; background: #3d6fe0; border-color: #3d6fe0; color: white; }
/* A small corner mark shows that pressing opens a list. */
.choices { position: relative; }
.choices::after { content: ''; position: absolute; right: .3rem; bottom: .3rem; border: .2rem solid; border-color: transparent currentColor currentColor transparent; }
</style>
