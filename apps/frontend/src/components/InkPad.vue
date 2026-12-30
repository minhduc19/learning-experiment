<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { padWidth } from '../utils/inkRows'
import { isPalm, startWriting, stopWriting, writing } from '../utils/pen'

// Pads given the same strokes and size show the same ink, whatever their size on screen.
// `shape` sets the height as a share of the width, however flat the covered area is.
const props = defineProps({ strokes: { type: Array, required: true }, width: Number, height: Number,
  // On a pad not in use yet, a tap only selects it, so it leaves no dot.
  idle: Boolean, shape: Number })
const emit = defineEmits(['start', 'change', 'end', 'tap'])
const svg = ref(null)
// The position is fixed when a stroke starts, so layout changes cannot bend it.
let pointer = null, toPad = null
// Where a possible tap began; `drawn` is set once a stroke counts as writing.
let press = null, drawn = false
const isTap = event => press && event.timeStamp - press.time < 400 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 8
// Leave writing room when the covered area is very narrow or very flat.
const space = computed(() => {
  const width = padWidth(props)
  if (props.shape) return { top: 0, width, height: width * props.shape }
  const height = Math.max(props.height, width / 5)
  // Ink from the list can be taller than this one; show just enough more to fit it.
  let first = Infinity, last = 0
  for (const stroke of props.strokes) for (const [, y] of stroke) { first = Math.min(first, y); last = Math.max(last, y) }
  if (last <= height) return { top: 0, width, height }
  const top = Math.min(first, last - height)
  return { top, width, height: last - top }
})

function point(event) {
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(toPad)
  const { top, width, height } = space.value
  return [Math.max(0, Math.min(width, x)), Math.max(top, Math.min(top + height, y))]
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
  if (!drawn && event.type === 'pointerup' && isTap(event)) { props.strokes.pop(); return emit('tap') }
  if (!drawn) emit('change')
  emit('end')
}
onBeforeUnmount(() => { if (pointer !== null) stopWriting() })
</script>

<template>
  <!-- Cancelling touches stops scrolling, and stops Scribble taking Apple Pencil strokes. -->
  <svg ref="svg" class="ink" role="img" :viewBox="`0 ${space.top} ${space.width} ${space.height}`"
    @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="finish" @touchstart.prevent @touchmove.prevent>
    <polyline v-for="(stroke, i) in strokes" :key="i" :points="stroke.map(p => p.join(',')).join(' ')"
      fill="none" stroke="#1f408c" :stroke-width="Math.min(space.height * .05, space.width * .02)" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
</template>

<style scoped>
.ink { display: block; width: 100%; touch-action: none; cursor: crosshair; user-select: none; -webkit-user-select: none; }
</style>
