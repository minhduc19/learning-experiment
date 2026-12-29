<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument, rgb } from 'pdf-lib'
import InkPad from '../components/InkPad.vue'
import { matches } from '../utils/answers'
import { embeddedText, screenshot } from '../utils/pdfRegion'

// Version 2 (words) finds every word itself; version 1 has you draw rectangles.
const props = defineProps({ words: Boolean })
const tools = props.words ? ['Select words', 'Highlight', 'Pen'] : ['Highlight', 'Pen', 'Rectangle']
const boxTool = props.words ? 'Select words' : 'Rectangle'
GlobalWorkerOptions.workerSrc = workerUrl
const input = ref(null), canvas = ref(null), viewport = shallowRef(null)
const name = ref(''), page = ref(1), count = ref(0), mode = ref(tools[0])
const colours = [['Red', '#d92d20'], ['Orange', '#e8730c'], ['Green', '#12803c'], ['Blue', '#1f5fd1'], ['Black', '#111111']]
const colour = ref(colours[0][1])
const marks = ref([]), redoStack = ref([]), stroke = ref(null)
const busy = ref(false), quiet = ref(false), error = ref('')
let bytes, documentTask, disposed = false, pointer = null
const captures = computed(() => marks.value.filter(m => m.capture))
const panelOpen = ref(false), active = ref(null), sheet = ref(null)
const covered = ref(false), answerMode = ref('Type'), panel = ref(null)
const handwriting = computed(() => answerMode.value === 'Handwrite')
const correct = computed(() => captures.value.filter(isCorrect).length)
// Larger covers go first so a rectangle inside another stays clickable.
const covers = computed(() => captures.value.filter(m => m.page === page.value)
  .sort((a, b) => props.words ? a.order - b.order : area(b) - area(a)))
// Page number → { items, status, scanned }.
const found = ref({})
const pageWords = computed(() => found.value[page.value])
const showPanel = computed(() => panelOpen.value && (props.words || captures.value.length > 0))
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
    covered.value = false
    panelOpen.value = props.words
    found.value = {}
    releaseImages()
    redoStack.value = []
  } catch {
    next?.destroy()
    error.value ||= 'This PDF could not be opened.'
  } finally { busy.value = false }
  if (documentTask === next) findWords(1)
}

async function navigate(number, silent = false) {
  quiet.value = silent
  busy.value = true
  error.value = ''
  try { await render(await documentTask.promise, number) }
  catch { error.value = 'This page could not be displayed.' }
  finally { busy.value = false; quiet.value = false }
  findWords(page.value)
}

async function findWords(number, scan = false) {
  if (!props.words || (found.value[number] && !scan)) return
  const task = documentTask
  found.value[number] = { items: [], status: scan ? 'Reading the page image…' : 'Finding words…', scanned: scan, busy: true, progress: null }
  const result = found.value[number]
  try {
    const { embeddedWords, scannedWords } = await import('../utils/pdfWords')
    const pdfPage = await (await task.promise).getPage(number)
    let items = scan ? [] : await embeddedWords(pdfPage)
    if (!items.length) {
      result.scanned = true
      result.status = 'Reading the page image…'
      items = await scannedWords(pdfPage, progress => { result.progress = progress })
    }
    result.items = items
    result.status = !items.length ? 'No words found on this page.'
      : `${items.length} words found.` + (result.scanned ? ' Read from the image, so check for mistakes.' : '')
  } catch { result.status = 'The words on this page could not be read.' }
  result.busy = false
}
function rescan() {
  const number = page.value
  if (marks.value.some(m => m.capture && m.page === number) && !confirm('Read this page again and clear its selected words?')) return
  marks.value = marks.value.filter(m => !m.capture || m.page !== number)
  redoStack.value = []
  findWords(number, true)
}
function wordMark(order) {
  return marks.value.find(m => m.capture && m.page === page.value && m.order === order)
}
function toggleWord({ text, box: { x, y, width, height } }, order) {
  const mark = wordMark(order)
  redoStack.value = []
  if (mark) {
    marks.value = marks.value.filter(m => m !== mark)
    return
  }
  marks.value.push({ page: page.value, mode: 'Rectangle', order, points: [[x - 1, y - .5], [x + width + 1, y + height + .5]], colour: colour.value, answer: '', ink: [], capture: { image: '', text, status: '', copied: false } })
  active.value = marks.value.at(-1)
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
  if (busy.value || covered.value || mode.value === 'Select words' || pointer !== null || event.button !== 0) return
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
  mark.answer = ''
  mark.ink = []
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
  const target = sheet.value.querySelector(covered.value ? '.active-cover' : '.active-rectangle')
  target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
  if (covered.value) target?.querySelector('textarea')?.focus({ preventScroll: true })
}
// Answering in the list brings the matching box on the page into view, and the reverse.
async function answerInList(mark) {
  if (active.value === mark && mark.page === page.value) return
  active.value = mark
  if (mark.page !== page.value && !busy.value) await navigate(mark.page, true)
  await nextTick()
  // Never scroll under a moving pen, or on narrow screens where the list is below the page.
  if (handwriting.value || active.value !== mark || !matchMedia('(min-width: 64rem)').matches) return
  sheet.value.querySelector('.active-cover')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
}
async function answerOnPage(mark) {
  active.value = mark
  await nextTick()
  const card = panel.value?.querySelector('li.active')
  if (!card) return
  const outer = panel.value.getBoundingClientRect(), inner = card.getBoundingClientRect()
  if (inner.top < outer.top) panel.value.scrollTop += inner.top - outer.top - 4
  else if (inner.bottom > outer.bottom) panel.value.scrollTop += inner.bottom - outer.bottom + 4
}
function chooseAnswerMode(choice) {
  answerMode.value = choice
  if (choice !== 'Handwrite') return
  // Handwriting is checked from the list.
  panelOpen.value = true
  import('../utils/handwriting').catch(() => {})
}
function resetCheck(mark) {
  mark.check = null
  mark.revealed = false
  mark.known = false
}
async function checkInk(mark) {
  mark.check = { status: 'Reading your writing…', busy: true }
  // Changing the ink replaces mark.check, which discards this result.
  const check = mark.check
  try {
    const { readInk } = await import('../utils/handwriting')
    const { text, correct } = await readInk(mark.ink, mark.capture.text)
    if (mark.check !== check) return
    mark.known = correct
    check.status = correct ? '' : text ? `Read as “${text}”. Not matching yet.` : 'Your writing could not be read. Try larger, separate letters.'
  } catch { check.status = 'Your writing could not be checked. Try again.' }
  check.busy = false
}
function undoInk(mark) {
  mark.ink.pop()
  resetCheck(mark)
}
function clearInk(mark) {
  mark.ink = []
  resetCheck(mark)
}
function coveredLabel(mark) {
  if (isCorrect(mark)) return '✓ ' + mark.capture.text
  if (handwriting.value) return mark.revealed ? 'Answer: ' + (mark.capture.text || 'no text found') : mark.check ? mark.check.status : mark.ink.length ? 'Written' : 'Covered'
  return mark.answer ? 'Not matching yet' : 'Covered'
}
// Handwriting is read when the learner presses Check, and they can overrule a misreading.
function isCorrect(mark) { return handwriting.value ? !!mark.known : matches(mark.answer || '', mark.capture.text) }
function size(mark) {
  const { width, height } = box(mark.points)
  return { width, height }
}
function area(mark) {
  const { width, height } = box(mark.points)
  return width * height
}
function coverStyle(mark) {
  const { x, y, width, height } = box(mark.points), sheetSize = viewport.value
  // Size the writing to roughly match the text being covered.
  const lines = Math.max(1, mark.capture.text.split('\n').length)
  return {
    left: x / sheetSize.width * 100 + '%', top: y / sheetSize.height * 100 + '%',
    width: width / sheetSize.width * 100 + '%', height: height / sheetSize.height * 100 + '%',
    '--colour': mark.colour,
    '--writing': Math.min(height / lines * (props.words ? .7 : .6), props.words ? 40 : 16) / sheetSize.width * 100 + 'cqw',
  }
}
function clearAnswers() { captures.value.forEach(mark => { mark.answer = ''; clearInk(mark) }) }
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
        target.drawRectangle({ ...box(points), borderColor: pdfColour(mark.colour), borderWidth: (props.words ? 1.2 : 2) / view.userUnit })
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
    <h1>PDF annotator<template v-if="words"> 2</template></h1>
    <p v-if="words">Open a PDF, click the words you want to practise, then hide them and type them back. Your file stays in this browser tab. <RouterLink to="/ideas/pdf-annotator">Draw rectangles instead</RouterLink></p>
    <p v-else>Open a PDF, mark the page, and download your annotated copy. Your file stays in this browser tab. <RouterLink to="/ideas/pdf-annotator-v2">Try version 2: click words to hide them</RouterLink></p>
    <input ref="input" hidden type="file" accept=".pdf,application/pdf" @change="openFile">
    <div class="tools">
      <button :disabled="busy" @click="input.click()">Open PDF</button>
      <strong>{{ name }}</strong>
    </div>
    <p v-if="busy && !quiet" role="status">Processing PDF…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="count" :disabled="busy" class="tools">
      <legend>Page tools</legend>
      <button :disabled="page === 1" @click="navigate(page-1)">Previous</button>
      <span>Page {{ page }} of {{ count }}</span>
      <button :disabled="page === count" @click="navigate(page+1)">Next</button>
      <template v-if="!covered">
      <button v-for="tool in tools" :key="tool" :aria-pressed="mode === tool" @click="mode = tool">{{ tool }}</button>
      <div v-if="mode === boxTool" class="colours" role="group" aria-label="Outline colour">
        <button v-for="[label, hex] in colours" :key="hex" class="swatch" :style="{ background: hex }" :aria-label="label" :title="label" :aria-pressed="colour === hex" @click="colour = hex"></button>
        <label>Custom <input v-model="colour" type="color"></label>
      </div>
      <button :disabled="!marks.length" @click="redoStack.push(marks.pop())">Undo</button>
      <button :disabled="!redoStack.length" @click="marks.push(redoStack.pop())">Redo</button>
      </template>
      <button v-if="captures.length" :aria-pressed="covered" @click="covered = !covered">{{ words ? (covered ? 'Show selection' : 'Hide selection') : (covered ? 'Uncover rectangles' : 'Cover rectangles') }}</button>
      <template v-if="covered">
        <div class="colours" role="group" aria-label="Answer by">
          <button v-for="choice in ['Type', 'Handwrite']" :key="choice" :aria-pressed="answerMode === choice" @click="chooseAnswerMode(choice)">{{ choice }}</button>
        </div>
        <button @click="clearAnswers">Clear answers</button>
        <span role="status">{{ correct }} of {{ captures.length }} correct</span>
      </template>
      <button v-if="words || captures.length" :aria-expanded="panelOpen" aria-controls="selections" @click="panelOpen = !panelOpen">{{ panelOpen ? 'Hide' : 'Show' }} {{ words ? 'list' : 'selections' }} ({{ captures.length }})</button>
      <button :disabled="!marks.length" @click="download">Download annotated PDF</button>
    </fieldset>
    <div v-if="words && pageWords && !covered" class="tools">
      <span role="status">{{ pageWords.status }}</span>
      <template v-if="pageWords.busy && pageWords.scanned">
        <!-- Without a value the bar shows activity while the reader loads. -->
        <progress :value="pageWords.progress ?? undefined" max="1" aria-label="Reading the page image"></progress>
        <span v-if="pageWords.progress !== null" aria-hidden="true">{{ Math.round(pageWords.progress * 100) }}%</span>
      </template>
      <button v-if="!pageWords.busy && !pageWords.scanned" @click="rescan">Words wrong or missing? Read the page image</button>
    </div>
    <div v-show="count" class="workspace" :class="{ 'with-selections': showPanel }">
    <section v-if="showPanel" ref="panel" id="selections" class="captures" aria-label="Selections">
      <h2>Selections</h2>
      <p v-if="!captures.length">Click a word on the page to select it. Click it again to deselect it.</p>
      <ol>
        <li v-for="(mark, i) in captures" :key="i" :class="{ active: mark === active }" :style="{ borderLeftColor: mark.colour }">
          <button class="selection" :disabled="busy" :aria-current="mark === active" title="Go to this rectangle" @click="showSelection(mark)">
            <small>{{ i + 1 }} · Page {{ mark.page }}</small>
            <span v-if="covered" role="status">{{ coveredLabel(mark) }}</span>
            <span v-else>{{ mark.capture.text || mark.capture.status || 'No text' }}</span>
          </button>
          <div v-if="covered" class="selection-details">
            <template v-if="handwriting">
              <InkPad class="list-pad" :strokes="mark.ink" v-bind="size(mark)" :aria-label="'Handwriting for selection ' + (i + 1)" @start="answerInList(mark)" @change="resetCheck(mark)"/>
              <div class="capture-actions">
                <button :disabled="!mark.ink.length" @click="undoInk(mark)">Undo</button>
                <button :disabled="!mark.ink.length" @click="clearInk(mark)">Clear</button>
                <button v-if="!mark.check && !mark.known" :disabled="!mark.ink.length || !mark.capture.text" @click="checkInk(mark)">Check</button>
                <template v-else-if="!mark.known && !mark.check.busy">
                  <button v-if="!mark.revealed" @click="mark.revealed = true">Show answer</button>
                  <button v-else @click="mark.known = true">I got it right</button>
                </template>
              </div>
            </template>
            <textarea v-else v-model="mark.answer" class="list-answer" :aria-label="'Type selection ' + (i + 1)" placeholder="Type your answer"
              autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :rows="words ? 1 : 2" @keydown.enter="words && $event.preventDefault()" @focus="answerInList(mark)"></textarea>
          </div>
          <div v-else-if="mark === active" class="selection-details">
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
      <svg v-if="viewport" :class="{ locked: covered || mode === 'Select words' }" :viewBox="'0 0 ' + viewport.width + ' ' + viewport.height" preserveAspectRatio="none"
        aria-label="Draw on the page" @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="finish">
        <template v-for="(mark,i) in visible" :key="i">
          <rect v-if="mark.mode === 'Highlight'" v-bind="box(mark.points)" fill="#ffd100" opacity=".35"/>
          <rect v-else-if="mark.mode === 'Rectangle'" v-bind="box(mark.points)" :class="{ 'active-rectangle': mark === active }" :visibility="covered && mark.capture ? 'hidden' : 'visible'" :fill="words || (mark === active && panelOpen) ? mark.colour : 'none'" :fill-opacity="words ? .25 : .15" :stroke="mark.colour" :stroke-width="words ? 1.2 : 2"/>
          <polyline v-else :points="mark.points.map(p => p.join(',')).join(' ')" fill="none" stroke="#1f408c" stroke-width="2"/>
        </template>
        <g v-if="words && mode === boxTool && !covered">
          <rect v-for="(word, i) in pageWords?.items" :key="i" class="word" v-bind="word.box" rx="1.5" tabindex="0" role="button"
            :aria-label="word.text" :aria-pressed="!!wordMark(i)" @click="toggleWord(word, i)" @keydown.enter.space.prevent="toggleWord(word, i)"/>
        </g>
      </svg>
      <template v-if="covered && viewport">
        <div v-for="mark in covers" :key="captures.indexOf(mark)" class="cover" :class="{ word: words, correct: isCorrect(mark), 'active-cover': mark === active }" :style="coverStyle(mark)">
          <InkPad v-if="handwriting" class="page-pad" :strokes="mark.ink" v-bind="size(mark)" :aria-label="'Your handwriting for selection ' + (captures.indexOf(mark) + 1)" @start="answerOnPage(mark)" @change="resetCheck(mark)"/>
          <textarea v-else v-model="mark.answer" :aria-label="'Your text for selection ' + (captures.indexOf(mark) + 1)" :title="mark.capture.text ? '' : 'No text was found here to compare with'"
            autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :rows="words ? 1 : 2" @keydown.enter="words && $event.preventDefault()" @focus="answerOnPage(mark)"></textarea>
          <span v-if="isCorrect(mark)" class="tick" role="img" aria-label="Correct">✓</span>
        </div>
      </template>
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
progress { flex: 0 1 18rem; height: .75rem; accent-color: #28543e; }
.colours, .colours label { display: flex; align-items: center; gap: .4rem; }
.colours .swatch { width: 1.9rem; height: 1.9rem; padding: 0; border: 2px solid white; border-radius: 50%; box-shadow: 0 0 0 1px #bfcec6; }
.colours .swatch[aria-pressed=true] { box-shadow: 0 0 0 3px #28543e; }
.colours input { width: 2.4rem; height: 1.9rem; padding: 0; cursor: pointer; }
.annotator { max-width: 80rem; }
.workspace { display: grid; gap: 1.5rem; align-items: start; }
.sheet { container-type: inline-size; position: relative; width: 100%; max-width: 54rem; margin: 0 auto; box-shadow: 0 2px 12px #0002; }
canvas { display: block; width: 100%; }
.sheet > svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.sheet > svg.locked { touch-action: auto; cursor: default; }
.word { fill: transparent; stroke: #5b7f9e; stroke-width: .6; cursor: pointer; pointer-events: all; outline: none; }
.word:hover { fill: #1f5fd1; fill-opacity: .15; }
.word:focus-visible { stroke: #28543e; stroke-width: 1.6; }
.cover { position: absolute; background: white; border: 2px solid var(--colour); }
.cover textarea { display: block; width: 100%; height: 100%; padding: 0 .3em; border: 0; background: none; color: inherit; resize: none; line-height: 1.3; font-size: max(11px, var(--writing)); }
.cover textarea:focus-visible { outline: 2px solid #28543e; outline-offset: 2px; }
.cover.word { border-width: 1px; }
.cover.word textarea { padding: 0 1px; overflow: hidden; white-space: nowrap; line-height: 1.2; font-size: max(9px, var(--writing)); }
.cover.word .tick { top: -.5rem; right: -.5rem; width: .9rem; height: .9rem; font-size: .6rem; }
.cover.active-cover { box-shadow: 0 0 0 3px color-mix(in srgb, var(--colour) 40%, transparent); }
.page-pad { height: 100%; }
.list-pad { max-height: 14rem; border: 1px solid #bfcec6; border-radius: .35rem; background: white; }
.cover.correct { border-color: #12803c; box-shadow: 0 0 0 1px #12803c; }
.cover.correct.active-cover { box-shadow: 0 0 0 3px #12803c66; }
.tick { position: absolute; top: -.7rem; right: -.7rem; display: grid; place-items: center; width: 1.3rem; height: 1.3rem; border-radius: 50%; background: #12803c; color: white; font-size: .85rem; line-height: 1; pointer-events: none; }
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
.captures .list-answer { padding: .4rem .5rem; font: inherit; font-size: 1rem; }
.capture-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
@media (min-width: 64rem) {
  .with-selections { grid-template-columns: 18rem minmax(0, 1fr); }
  .captures { order: 0; position: sticky; top: 1rem; max-height: calc(100vh - 2rem); overflow-y: auto; padding: 3px; }
}
</style>
