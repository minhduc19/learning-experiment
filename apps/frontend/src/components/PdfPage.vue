<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

// Draws one page while it is on the screen. `lazy` waits until it is scrolled into view.
const props = defineProps({ pdf: Object, number: Number, longest: Number, lazy: Boolean })
const canvas = ref(null), failed = ref(false)
let observer, task, gone = false

async function draw() {
  try {
    const pdfPage = await props.pdf.getPage(props.number)
    if (gone) return
    const view = pdfPage.getViewport({ scale: 1 })
    const viewport = pdfPage.getViewport({ scale: Math.min(3, props.longest / Math.max(view.width, view.height)) })
    canvas.value.width = Math.ceil(viewport.width)
    canvas.value.height = Math.ceil(viewport.height)
    task = pdfPage.render({ canvas: canvas.value, viewport })
    await task.promise
  } catch { failed.value = !gone }
}
onMounted(() => {
  if (!props.lazy) return draw()
  observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    observer.disconnect()
    draw()
  }, { rootMargin: '200px' })
  observer.observe(canvas.value)
})
onBeforeUnmount(() => {
  gone = true
  observer?.disconnect()
  task?.cancel()
  // Safari keeps canvas memory until the canvas is emptied.
  canvas.value.width = canvas.value.height = 0
})
</script>

<template>
  <canvas ref="canvas" aria-label="PDF page preview"></canvas>
  <p v-if="failed" class="failed" role="alert">This page could not be displayed.</p>
</template>

<style scoped>
canvas { display: block; width: 100%; height: 100%; }
.failed { position: absolute; inset: 0; margin: 0; padding: 1rem; }
</style>
