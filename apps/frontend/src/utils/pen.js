import { readonly, ref } from 'vue'

// Shared by every surface that takes ink. While `writing` is true nothing on
// screen should scroll or move.
const active = ref(false)
export const writing = readonly(active)
const seen = ref(false)
export const penSeen = readonly(seen)
let timer

// Once a stylus is used, touches are treated as a resting palm.
export function isPalm(event) {
  if (event.pointerType === 'pen') seen.value = true
  return seen.value && event.pointerType === 'touch'
}
export function startWriting() {
  clearTimeout(timer)
  active.value = true
}
// Stay still between strokes, while the hand is probably still resting on the screen.
export function stopWriting(event) {
  clearTimeout(timer)
  timer = setTimeout(() => { active.value = false }, event?.pointerType === 'mouse' ? 0 : 1500)
}
