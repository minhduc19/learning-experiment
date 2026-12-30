<script setup>
import ToolIcon from './ToolIcon.vue'

// Moves between the selections, in the order of the list. `at` is counted from 1; 0 means none yet.
defineProps({ at: Number, count: Number })
defineEmits(['step'])
</script>

<template>
  <div class="steps" role="group" aria-label="Move between selections">
    <button title="Previous selection" aria-label="Previous selection" :disabled="at <= 1" @click="$emit('step', -1)"><ToolIcon name="previous"/></button>
    <span>{{ at || '–' }} / {{ count }}</span>
    <button title="Next selection" aria-label="Next selection" :disabled="at >= count" @click="$emit('step', 1)"><ToolIcon name="next"/></button>
  </div>
</template>

<style scoped>
.steps { display: flex; align-items: center; font-size: .85rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
button { display: grid; place-items: center; width: 2.4rem; height: 2.2rem; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
button:disabled { opacity: .3; cursor: default; }
</style>
