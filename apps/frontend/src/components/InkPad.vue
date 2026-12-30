<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { isPalm, startWriting, stopWriting, writing } from '../utils/pen'

// Pads given the same strokes and size show the same ink, whatever their size on screen.
const props = defineProps({ strokes: { type: Array, required: true }, width: Number, height: Number,
  // On a pad not in use yet, a tap only selects it, so it leaves no dot.
  idle: Boolean })
const emit = defineEmits(['start', 'change', 'tap'])
const svg = ref(null)
// The position is fixed when a stroke starts, so layout changes cannot bend it.
let pointer = null, toPad = null
// Where a possible tap began; `drawn` is set once a stroke counts as writing.
let press = null, drawn = false
const isTap = event => press && event.timeStamp - press.time < 400 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 8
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
  if (pointer !== null || event.button !== 0) return
  press = { id: event.pointerId, time: event.timeStamp, x: event.clientX, y: event.clientY, palm: isPalm(event), quiet: !writing.value }
  if (press.palm) return
  startWriting()
  svg.value.setPointerCapture(event.pointerId)
  pointer = event.pointerId
  toPad = svg.value.getScreenCTM().inverse()
  drawn = !props.idle
  emit('start')
  const start = point(event)
  props.strokes.push([start, start])
  if (drawn) emit('change')
}
function move(event) {
  if (pointer !== event.pointerId) return
  const events = event.getCoalescedEvents?.() ?? []
  props.strokes.at(-1)?.push(...(events.length ? events : [event]).map(point))
  if (!drawn && !isTap(event)) { drawn = true; emit('change') }
}
function finish(event) {
  // Fingers do not draw once a pen is used, but a tap still selects. A palm resting mid-writing does not.
  if (press?.palm && press.id === event.pointerId && event.type === 'pointerup' && press.quiet && !writing.value && isTap(event)) emit('tap')
  if (pointer !== event.pointerId) return
  pointer = null
  stopWriting(event)
  if (drawn) return
  if (event.type === 'pointerup' && isTap(event)) { props.strokes.pop(); emit('tap') }
  else emit('change')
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
