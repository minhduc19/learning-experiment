<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument, rgb } from 'pdf-lib'
import { embeddedText, screenshot } from '../utils/pdfRegion'

GlobalWorkerOptions.workerSrc = workerUrl
const input = ref(null), canvas = ref(null), viewport = shallowRef(null)
const name = ref(''), page = ref(1), count = ref(0), mode = ref('Highlight')
const colours = [['Red', '#d92d20'], ['Orange', '#e8730c'], ['Green', '#12803c'], ['Blue', '#1f5fd1'], ['Black', '#111111']]
const colour = ref(colours[0][1])
const marks = ref([]), redoStack = ref([]), stroke = ref(null)
const busy = ref(false), error = ref('')
let bytes, documentTask, disposed = false, pointer = null
const captures = computed(() => marks.value.filter(m => m.capture))
const panelOpen = ref(false), active = ref(null), sheet = ref(null)
const imageUrls = []
const visible = computed(() => [...marks.value, stroke.value].filter(m => m?.page === page.value))

async function render(doc, number) {
  const pdfPage = await doc.getPage(number)
  const view = pdfPage.getViewport({ scale: 1 })
  const scaled = pdfPage.getViewport({ scale: Math.min(2, 1800 / Math.max(view.width, view.height)) })
  const buffer = document.createElement('canvas')
  buffer.width = Math.ceil(scaled.width)
  buffer.height = Math.ceil(scaled.height)
  await pdfPage.render({ canvas: buffer, viewport: scaled }).promise
  if (disposed) return
  canvas.value.width = buffer.width
  canvas.value.height = buffer.height
  canvas.value.getContext('2d').drawImage(buffer, 0, 0)
  viewport.value = view
  page.value = number
}

async function openFile(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || busy.value) return
  if (marks.value.length && !confirm('Replace this PDF and discard the current marks?')) return
  busy.value = true
  error.value = ''
  let next
  try {
    const data = new Uint8Array(await file.arrayBuffer())
    next = getDocument({ data: data.slice(), isEvalSupported: false, useSystemFonts: true })
    next.onPassword = () => { error.value = 'Open an unprotected copy of this PDF.'; next.destroy() }
    const doc = await next.promise
    await render(doc, 1)
    if (disposed) { await next.destroy(); return }
    documentTask?.destroy()
    documentTask = next
    bytes = data
    count.value = doc.numPages
    name.value = file.name
    marks.value = []
    active.value = null
    panelOpen.value = false
    releaseImages()
    redoStack.value = []
  } catch {
    next?.destroy()
    error.value ||= 'This PDF could not be opened.'
  } finally { busy.value = false }
}

async function navigate(number) {
  busy.value = true
  error.value = ''
  try { await render(await documentTask.promise, number) }
  catch { error.value = 'This page could not be displayed.' }
  finally { busy.value = false }
}

function point(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const { width, height } = viewport.value
  return [
    Math.max(0, Math.min(width, (event.clientX - rect.left) * width / rect.width)),
    Math.max(0, Math.min(height, (event.clientY - rect.top) * height / rect.height)),
  ]
}
function begin(event) {
  if (busy.value || pointer !== null || event.button !== 0) return
  event.currentTarget.setPointerCapture(event.pointerId)
  pointer = event.pointerId
  const start = point(event)
  stroke.value = { page: page.value, mode: mode.value, points: [start, start], colour: colour.value }
}
function move(event) {
  if (pointer !== event.pointerId) return
  if (stroke.value.mode !== 'Pen') stroke.value.points[1] = point(event)
  else stroke.value.points.push(point(event))
}
function finish(event) {
  if (pointer !== event.pointerId) return
  if (event.type === 'pointerup') {
    move(event)
    const mark = stroke.value
    const [x, y] = mark.points[0]
    if (mark.points.some(([a,b]) => a !== x || b !== y)) {
      marks.value.push(mark)
      redoStack.value = []
      if (mark.mode === 'Rectangle') capture(marks.value.at(-1))
    }
  }
  pointer = null
  stroke.value = null
}
function pdfColour(hex) {
  return rgb(...[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255))
}
function box([[x,y],[a,b]]) {
  return { x: Math.min(x,a), y: Math.min(y,b), width: Math.abs(x-a), height: Math.abs(y-b) }
}

// Screenshot the page under a rectangle and read the text it covers.
async function capture(mark) {
  const area = box(mark.points), task = documentTask
  if (area.width < 4 || area.height < 4) return
  mark.capture = { image: '', text: '', status: 'Reading text…', copied: false }
  active.value = mark
  panelOpen.value = true
  const result = mark.capture
  try {
    const pdfPage = await (await task.promise).getPage(mark.page)
    const [picture, text] = await Promise.all([screenshot(pdfPage, area), embeddedText(pdfPage, area)])
    const blob = await new Promise(resolve => picture.toBlob(resolve))
    if (disposed || task !== documentTask) return
    result.image = URL.createObjectURL(blob)
    imageUrls.push(result.image)
    result.text = text
    if (!text) {
      result.status = 'No text in the PDF here. Reading the image…'
      const { recognise } = await import('../utils/ocr')
      result.text = await recognise(picture)
    }
    result.status = text ? '' : result.text ? 'Read from the image. Check it for mistakes.' : 'No text found in this area.'
  } catch { result.status = 'This area could not be read.' }
}
async function showSelection(mark) {
  active.value = mark
  if (mark.page !== page.value) await navigate(mark.page)
  if (mark.page !== page.value) return
  await nextTick()
  sheet.value.querySelector('.active-rectangle')?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
}
function releaseImages() { imageUrls.splice(0).forEach(url => URL.revokeObjectURL(url)) }
function copyText(event, result) {
  // The Clipboard API is unavailable on plain HTTP, so copy the selected field.
  event.currentTarget.closest('li').querySelector('textarea').select()
  result.copied = document.execCommand('copy')
}

async function download() {
  busy.value = true
  error.value = ''
  try {
    const output = await PDFDocument.load(bytes)
    const source = await documentTask.promise
    const views = new Map()
    for (const mark of marks.value) {
      if (!views.has(mark.page)) views.set(mark.page, (await source.getPage(mark.page)).getViewport({ scale: 1 }))
      const view = views.get(mark.page)
      const target = output.getPage(mark.page - 1)
      const points = mark.points.map(([x,y]) => view.convertToPdfPoint(x,y))
      if (mark.mode === 'Highlight') {
        target.drawRectangle({ ...box(points), color: rgb(1,.82,0), opacity: .35 })
      } else if (mark.mode === 'Rectangle') {
        target.drawRectangle({ ...box(points), borderColor: pdfColour(mark.colour), borderWidth: 2 / view.userUnit })
      } else {
        for (let i = 1; i < points.length; i++) {
          const [x,y] = points[i-1], [a,b] = points[i]
          target.drawLine({ start: {x,y}, end: {x:a,y:b}, thickness: 2 / view.userUnit, color: rgb(.12,.25,.55) })
        }
      }
    }
    const url = URL.createObjectURL(new Blob([await output.save()], { type: 'application/pdf' }))
    const link = document.createElement('a')
    link.href = url
    link.download = name.value.replace(/\.pdf$/i, '') + '-annotated.pdf'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch { error.value = 'Could not export this PDF. Your marks are still here.' }
  finally { busy.value = false }
}
onBeforeUnmount(() => { disposed = true; releaseImages(); documentTask?.destroy() })
</script>

<template>
  <main class="page annotator">
    <RouterLink to="/private-booking-management">← Booking management</RouterLink>
    <h1>PDF annotator</h1>
    <p>Open a PDF, mark the page, and download your annotated copy. Your file stays in this browser tab.</p>
    <input ref="input" hidden type="file" accept=".pdf,application/pdf" @change="openFile">
    <div class="tools">
      <button :disabled="busy" @click="input.click()">Open PDF</button>
      <strong>{{ name }}</strong>
    </div>
    <p v-if="busy" role="status">Processing PDF…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="count" :disabled="busy" class="tools">
      <legend>Page tools</legend>
      <button :disabled="page === 1" @click="navigate(page-1)">Previous</button>
      <span>Page {{ page }} of {{ count }}</span>
      <button :disabled="page === count" @click="navigate(page+1)">Next</button>
      <button v-for="tool in ['Highlight','Pen','Rectangle']" :key="tool" :aria-pressed="mode === tool" @click="mode = tool">{{ tool }}</button>
      <div v-if="mode === 'Rectangle'" class="colours" role="group" aria-label="Rectangle colour">
        <button v-for="[label, hex] in colours" :key="hex" class="swatch" :style="{ background: hex }" :aria-label="label" :title="label" :aria-pressed="colour === hex" @click="colour = hex"></button>
        <label>Custom <input v-model="colour" type="color"></label>
      </div>
      <button :disabled="!marks.length" @click="redoStack.push(marks.pop())">Undo</button>
      <button :disabled="!redoStack.length" @click="marks.push(redoStack.pop())">Redo</button>
      <button v-if="captures.length" :aria-expanded="panelOpen" aria-controls="selections" @click="panelOpen = !panelOpen">{{ panelOpen ? 'Hide' : 'Show' }} selections ({{ captures.length }})</button>
      <button :disabled="!marks.length" @click="download">Download annotated PDF</button>
    </fieldset>
    <div v-show="count" class="workspace" :class="{ 'with-selections': panelOpen && captures.length }">
    <section v-if="panelOpen && captures.length" id="selections" class="captures" aria-label="Selections">
      <h2>Selections</h2>
      <ol>
        <li v-for="(mark, i) in captures" :key="i" :class="{ active: mark === active }" :style="{ borderLeftColor: mark.colour }">
          <button class="selection" :disabled="busy" :aria-current="mark === active" title="Go to this rectangle" @click="showSelection(mark)">
            <small>{{ i + 1 }} · Page {{ mark.page }}</small>
            <span>{{ mark.capture.text || mark.capture.status || 'No text' }}</span>
          </button>
          <div v-if="mark === active" class="selection-details">
            <img v-if="mark.capture.image" :src="mark.capture.image" :alt="'Screenshot of selection ' + (i + 1)">
            <p v-if="mark.capture.text && mark.capture.status" role="status">{{ mark.capture.status }}</p>
            <textarea v-if="mark.capture.text" v-model="mark.capture.text" :aria-label="'Text in selection ' + (i + 1)" rows="4" @input="mark.capture.copied = false"></textarea>
            <div class="capture-actions">
              <button v-if="mark.capture.text" @click="copyText($event, mark.capture)">{{ mark.capture.copied ? 'Copied' : 'Copy text' }}</button>
              <a v-if="mark.capture.image" :href="mark.capture.image" :download="name.replace(/\.pdf$/i, '') + '-selection-' + (i + 1) + '.png'">Save screenshot</a>
            </div>
          </div>
        </li>
      </ol>
    </section>
    <div ref="sheet" class="sheet">
      <canvas ref="canvas" aria-label="PDF page preview"></canvas>
      <svg v-if="viewport" :viewBox="'0 0 ' + viewport.width + ' ' + viewport.height" preserveAspectRatio="none"
        aria-label="Draw on the page" @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="finish">
        <template v-for="(mark,i) in visible" :key="i">
          <rect v-if="mark.mode === 'Highlight'" v-bind="box(mark.points)" fill="#ffd100" opacity=".35"/>
          <rect v-else-if="mark.mode === 'Rectangle'" v-bind="box(mark.points)" :class="{ 'active-rectangle': mark === active }" :fill="mark === active && panelOpen ? mark.colour : 'none'" fill-opacity=".15" :stroke="mark.colour" stroke-width="2"/>
          <polyline v-else :points="mark.points.map(p => p.join(',')).join(' ')" fill="none" stroke="#1f408c" stroke-width="2"/>
        </template>
      </svg>
    </div>
    </div>
  </main>
</template>

<style scoped>
.tools { display: flex; align-items: center; flex-wrap: wrap; gap: .65rem; margin-block: 1rem; }
fieldset { border: 1px solid #bfcec6; border-radius: .6rem; padding: 1rem; }
button { cursor: pointer; padding: .45rem .8rem; }
button[aria-pressed=true] { background: #28543e; color: white; }
button:disabled { cursor: default; }
.colours, .colours label { display: flex; align-items: center; gap: .4rem; }
.colours .swatch { width: 1.9rem; height: 1.9rem; padding: 0; border: 2px solid white; border-radius: 50%; box-shadow: 0 0 0 1px #bfcec6; }
.colours .swatch[aria-pressed=true] { box-shadow: 0 0 0 3px #28543e; }
.colours input { width: 2.4rem; height: 1.9rem; padding: 0; cursor: pointer; }
.annotator { max-width: 80rem; }
.workspace { display: grid; gap: 1.5rem; align-items: start; }
.sheet { position: relative; width: 100%; max-width: 54rem; margin: 0 auto; box-shadow: 0 2px 12px #0002; }
canvas { display: block; width: 100%; }
svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.captures { order: 1; }
.captures h2 { margin: 0; font-size: 1.1rem; }
.captures ol { list-style: none; margin: .75rem 0 0; padding: 0; display: grid; gap: .6rem; }
.captures li { background: white; border: 1px solid #dce6dc; border-left: 5px solid; border-radius: .5rem; overflow: hidden; }
.captures li.active { box-shadow: 0 0 0 2px #28543e; }
.captures .selection { display: block; width: 100%; padding: .6rem .75rem; border: 0; background: none; color: inherit; text-align: left; }
.captures .selection:hover { background: #eef4f0; }
.captures .selection:focus-visible { outline-offset: -3px; }
.selection small { display: block; color: #54685f; }
.selection span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
.selection-details { display: grid; gap: .5rem; padding: 0 .75rem .75rem; }
.selection-details p { margin: 0; font-size: .85rem; }
.captures img { max-width: 100%; max-height: 10rem; justify-self: start; border: 1px solid #dce6dc; }
.captures textarea { width: 100%; resize: vertical; }
.capture-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
@media (min-width: 64rem) {
  .with-selections { grid-template-columns: 18rem minmax(0, 1fr); }
  .captures { order: 0; position: sticky; top: 1rem; max-height: calc(100vh - 2rem); overflow-y: auto; padding: 3px; }
}
</style>
