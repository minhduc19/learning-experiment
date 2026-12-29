<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { isPalm, startWriting, stopWriting } from '../utils/pen'

// Pads given the same strokes and size show the same ink, whatever their size on screen.
const props = defineProps({ strokes: { type: Array, required: true }, width: Number, height: Number })
const emit = defineEmits(['start', 'change'])
const svg = ref(null)
// The position is fixed when a stroke starts, so layout changes cannot bend it.
let pointer = null, toPad = null
// Leave writing room when the covered area is very narrow or very flat.
const space = computed(() => {
  const width = Math.max(props.width, props.height * 2.5)
  return { width, height: Math.max(props.height, width / 5) }
})

function point(event) {
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(toPad)
  const { width, height } = space.value
  return [Math.max(0, Math.min(width, x)), Math.max(0, Math.min(height, y))]
}
function begin(event) {
  if (isPalm(event) || pointer !== null || event.button !== 0) return
  startWriting()
  svg.value.setPointerCapture(event.pointerId)
  pointer = event.pointerId
  toPad = svg.value.getScreenCTM().inverse()
  emit('start')
  const start = point(event)
  props.strokes.push([start, start])
  emit('change')
}
function move(event) {
  if (pointer !== event.pointerId) return
  const events = event.getCoalescedEvents?.() ?? []
  props.strokes.at(-1)?.push(...(events.length ? events : [event]).map(point))
}
function finish(event) {
  if (pointer !== event.pointerId) return
  pointer = null
  stopWriting(event)
}
onBeforeUnmount(() => { if (pointer !== null) stopWriting() })
</script>

<template>
  <!-- Cancelling touches stops scrolling, and stops Scribble taking Apple Pencil strokes. -->
  <svg ref="svg" class="ink" role="img" :viewBox="`0 0 ${space.width} ${space.height}`"
    @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="finish" @touchstart.prevent @touchmove.prevent>
    <polyline v-for="(stroke, i) in strokes" :key="i" :points="stroke.map(p => p.join(',')).join(' ')"
      fill="none" stroke="#1f408c" :stroke-width="space.height * .05" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
</template>

<style scoped>
.ink { display: block; width: 100%; touch-action: none; cursor: crosshair; user-select: none; -webkit-user-select: none; }
</style>
