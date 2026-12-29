<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument, rgb } from 'pdf-lib'
import InkPad from '../components/InkPad.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { matches } from '../utils/answers'
import { embeddedText, screenshot } from '../utils/pdfRegion'
import { isPalm, startWriting, stopWriting, writing } from '../utils/pen'

// Version 2 (words) finds every word itself; version 1 has you draw rectangles.
const props = defineProps({ words: Boolean })
const icons = { 'Select words': 'select', Highlight: 'highlight', Pen: 'pen', Rectangle: 'rectangle' }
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
const imageUrls = []
const visible = computed(() => [...marks.value, stroke.value].filter(m => m?.page === page.value))

async function render(doc, number) {
  const pdfPage = await doc.getPage(number)
  const view = pdfPage.getViewport({ scale: 1 })
  const scaled = pdfPage.getViewport({ scale: Math.min(3, 2600 / Math.max(view.width, view.height)) })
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
  if (busy.value) return
  quiet.value = silent
  busy.value = true
  error.value = ''
  try { await render(await documentTask.promise, number) }
  catch { error.value = 'This page could not be displayed.' }
  finally { busy.value = false; quiet.value = false }
  if (!silent) stage.value.scrollTop = 0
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
  if (isPalm(event) || busy.value || covered.value || mode.value === 'Select words' || pointer !== null || event.button !== 0) return
  startWriting()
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
  stopWriting(event)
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
  reveal(stage.value, target)
  if (covered.value) target?.querySelector('textarea')?.focus({ preventScroll: true })
}
// Answering in the list brings the matching box on the page into view, and the reverse.
async function answerInList(mark) {
  active.value = mark
  // Handwriting moves nothing here; the page is turned once the pen rests.
  if (handwriting.value) return
  if (mark.page !== page.value) await navigate(mark.page, true)
  await nextTick()
  if (active.value === mark) reveal(stage.value, sheet.value.querySelector('.active-cover'))
}
async function answerOnPage(mark) {
  active.value = mark
  if (handwriting.value) return
  await nextTick()
  reveal(panel.value, panel.value?.querySelector('li.active'))
}
watch(writing, now => {
  if (!now && covered.value && handwriting.value && active.value && active.value.page !== page.value) navigate(active.value.page, true)
})
// Scroll one pane only; scrollIntoView could move the whole site.
function reveal(pane, target) {
  if (!pane || !target) return
  const outer = pane.getBoundingClientRect(), inner = target.getBoundingClientRect()
  const options = { behavior: 'smooth' }
  if (inner.top < outer.top || inner.bottom > outer.bottom) options.top = pane.scrollTop + inner.top - outer.top - Math.max(8, (outer.height - inner.height) / 2)
  if (inner.left < outer.left || inner.right > outer.right) options.left = pane.scrollLeft + inner.left - outer.left - Math.max(8, (outer.width - inner.width) / 2)
  pane.scrollTo(options)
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
  mark.check = { status: 'Reading…', busy: true }
  // Changing the ink replaces mark.check, which discards this result.
  const check = mark.check
  try {
    const { readInk } = await import('../utils/handwriting')
    const { text, correct } = await readInk(mark.ink, mark.capture.text)
    if (mark.check !== check) return
    mark.known = correct
    check.status = correct ? '' : text ? `✗ Read as “${text}”` : 'Not readable. Write larger.'
  } catch { check.status = 'Check failed. Try again.' }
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
  if (!handwriting.value) return mark.answer ? 'Not matching yet' : 'Covered'
  if (mark.revealed) return 'Answer: ' + (mark.capture.text || 'no text found')
  return mark.check ? mark.check.status : mark.ink.length ? 'Written' : 'Covered'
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
onBeforeUnmount(() => {
  disposed = true
  releaseImages()
  documentTask?.destroy()
  leaveApp()
})

// The view fills the window and only its panes scroll.
const root = ref(null), stage = ref(null), stageWidth = ref(0)
const zoom = ref('auto'), zooms = [50, 75, 100, 125, 150, 200, 300]
const fullPage = computed(() => viewport.value ? viewport.value.width * 96 / 72 : 1)
const sheetWidth = computed(() => {
  const space = Math.max(200, stageWidth.value)
  return zoom.value === 'fit' ? space : zoom.value === 'auto' ? Math.min(864, space) : fullPage.value * zoom.value / 100
})
const percent = computed(() => Math.round(sheetWidth.value / fullPage.value * 100))
async function setZoom(value) {
  const pane = stage.value
  const x = (pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth, y = (pane.scrollTop + pane.clientHeight / 2) / pane.scrollHeight
  zoom.value = value
  await nextTick()
  pane.scrollLeft = x * pane.scrollWidth - pane.clientWidth / 2
  pane.scrollTop = y * pane.scrollHeight - pane.clientHeight / 2
}
function stepZoom(up) {
  setZoom((up ? zooms.find(z => z > percent.value) : zooms.findLast(z => z < percent.value)) ?? percent.value)
}
function goToPage(event) {
  const number = Math.round(Number(event.target.value))
  if (number >= 1 && number <= count.value && number !== page.value) navigate(number)
  else event.target.value = page.value
}
const still = ref(false)
const drawing = computed(() => !covered.value && mode.value !== 'Select words')
function holdStill(event) { if (drawing.value) event.preventDefault() }

const menu = ref(null)
function openMenu(name, event) {
  const { left, bottom } = event.currentTarget.getBoundingClientRect()
  menu.value = { name, style: { left: Math.max(8, Math.min(left, innerWidth - 280)) + 'px', top: bottom + 10 + 'px' } }
}

const html = document.documentElement
const canFullscreen = !!(html.requestFullscreen || html.webkitRequestFullscreen)
const fullscreen = ref(false)
const apple = navigator.maxTouchPoints > 1 && /Mac|iP(ad|hone|od)/.test(navigator.userAgent)
async function toggleFullscreen() {
  try {
    if (fullscreen.value) await (document.exitFullscreen || document.webkitExitFullscreen).call(document)
    else await (html.requestFullscreen || html.webkitRequestFullscreen).call(html)
  } catch { error.value = 'Full screen is not available here.' }
}
function readFullscreen() { fullscreen.value = !!(document.fullscreenElement || document.webkitFullscreenElement) }
// iPadOS can leave the site shifted after its keyboard closes.
function settle() { scrollTo(0, 0) }

const viewportTag = document.querySelector('meta[name=viewport]'), viewportContent = viewportTag.content
let resizeObserver
onMounted(() => {
  html.classList.add('annotator-open')
  // Stops Safari zooming the site when a small field is focused; pinching is unaffected.
  if (apple) viewportTag.content = viewportContent + ', maximum-scale=1'
  resizeObserver = new ResizeObserver(([entry]) => { stageWidth.value = Math.floor(entry.contentRect.width) })
  resizeObserver.observe(stage.value)
  document.addEventListener('fullscreenchange', readFullscreen)
  document.addEventListener('webkitfullscreenchange', readFullscreen)
  readFullscreen()
})
function leaveApp() {
  html.classList.remove('annotator-open')
  viewportTag.content = viewportContent
  resizeObserver?.disconnect()
  document.removeEventListener('fullscreenchange', readFullscreen)
  document.removeEventListener('webkitfullscreenchange', readFullscreen)
  if (fullscreen.value) toggleFullscreen()
}
</script>

<template>
  <main ref="root" class="annotator" :class="{ still: still || writing, 'apple-fullscreen': apple && fullscreen }"
    @gesturestart.prevent @focusout="settle" @keydown.esc="menu = null">
    <h1 class="hidden">PDF annotator<template v-if="words"> 2</template></h1>
    <input ref="input" hidden type="file" accept=".pdf,application/pdf" @change="openFile">

    <div class="toolbar" role="toolbar" aria-label="PDF tools">
      <button title="Open PDF" aria-label="Open PDF" :disabled="busy" @click="input.click()"><ToolIcon name="open"/></button>
      <fieldset :disabled="!count || (busy && !quiet)">
        <button :title="panelOpen ? 'Hide list' : 'Show list'" :aria-label="(panelOpen ? 'Hide' : 'Show') + ' list (' + captures.length + ')'" :aria-expanded="panelOpen" aria-controls="selections" @click="panelOpen = !panelOpen"><ToolIcon name="list"/></button>
        <button title="Download annotated PDF" aria-label="Download annotated PDF" :disabled="!marks.length" @click="download"><ToolIcon name="download"/></button>
        <i></i>
        <button title="Previous page" aria-label="Previous" :disabled="page === 1" @click="navigate(page-1)"><ToolIcon name="previous"/></button>
        <input class="page-number" type="text" inputmode="numeric" aria-label="Page" :value="page" @change="goToPage" @keydown.enter="$event.target.blur()">
        <span class="page-count">/ {{ count || '–' }}</span>
        <button title="Next page" aria-label="Next" :disabled="page === count" @click="navigate(page+1)"><ToolIcon name="next"/></button>
        <i></i>
        <button class="wide" title="Zoom out" aria-label="Zoom out" :disabled="percent <= zooms[0]" @click="stepZoom(false)"><ToolIcon name="minus"/></button>
        <select aria-label="Zoom" :value="percent" @change="setZoom(Number($event.target.value))">
          <option v-if="!zooms.includes(percent)" :value="percent">{{ percent }}%</option>
          <option v-for="z in zooms" :key="z" :value="z">{{ z }}%</option>
        </select>
        <button class="wide" title="Zoom in" aria-label="Zoom in" :disabled="percent >= zooms.at(-1)" @click="stepZoom(true)"><ToolIcon name="plus"/></button>
        <button title="Fit width" aria-label="Fit width" :aria-pressed="zoom === 'fit'" @click="setZoom(zoom === 'fit' ? 'auto' : 'fit')"><ToolIcon name="fit"/></button>
        <i></i>
        <template v-if="!covered">
          <template v-for="tool in tools" :key="tool">
            <button :title="tool" :aria-label="tool" :aria-pressed="mode === tool" @click="mode = tool">
              <ToolIcon :name="icons[tool]"/>
              <b :style="{ background: tool === boxTool ? colour : tool === 'Highlight' ? '#ffd84d' : '#4a7be0' }"></b>
            </button>
            <button v-if="tool === boxTool" class="chevron" title="Outline colour" aria-label="Outline colour" :aria-expanded="menu?.name === 'colour'" @click="openMenu('colour', $event)"><ToolIcon name="down"/></button>
          </template>
        </template>
        <template v-else>
          <button v-for="[choice, icon] in [['Type', 'type'], ['Handwrite', 'pen']]" :key="choice" class="labelled" :title="choice" :aria-pressed="answerMode === choice" @click="chooseAnswerMode(choice)"><ToolIcon :name="icon"/><span class="label">{{ choice }}</span></button>
          <button title="Clear answers" aria-label="Clear answers" @click="clearAnswers"><ToolIcon name="clear"/></button>
        </template>
        <i></i>
        <button class="labelled" :title="covered ? 'Show the text' : 'Hide the text'" :disabled="!captures.length" :aria-pressed="covered" @click="covered = !covered"><ToolIcon :name="covered ? 'show' : 'hide'"/><span class="label">{{ covered ? 'Show' : 'Hide' }}</span><span class="hidden"> {{ words ? 'selection' : 'rectangles' }}</span></button>
        <span v-if="covered" class="score" role="status" :aria-label="correct + ' of ' + captures.length + ' correct'">{{ correct }} / {{ captures.length }} ✓</span>
        <template v-else>
          <button title="Undo" aria-label="Undo" :disabled="!marks.length" @click="redoStack.push(marks.pop())"><ToolIcon name="undo"/></button>
          <button title="Redo" aria-label="Redo" :disabled="!redoStack.length" @click="marks.push(redoStack.pop())"><ToolIcon name="redo"/></button>
        </template>
        <i></i>
        <button :title="still ? 'Allow scrolling' : 'Lock scrolling'" aria-label="Lock scrolling" :aria-pressed="still" @click="still = !still"><ToolIcon :name="still ? 'lock' : 'unlock'"/></button>
      </fieldset>
      <button v-if="canFullscreen" :title="fullscreen ? 'Exit full screen' : 'Full screen'" :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'" @click="toggleFullscreen"><ToolIcon :name="fullscreen ? 'shrink' : 'expand'"/></button>
      <button title="More" aria-label="More" :aria-expanded="menu?.name === 'more'" @click="openMenu('more', $event)"><ToolIcon name="more"/></button>
    </div>

    <template v-if="menu">
      <div class="backdrop" @click="menu = null"></div>
      <div v-if="menu.name === 'colour'" class="menu colours" :style="menu.style" role="group" aria-label="Outline colour">
        <button v-for="[label, hex] in colours" :key="hex" class="swatch" :style="{ background: hex }" :aria-label="label" :title="label" :aria-pressed="colour === hex" @click="colour = hex; mode = boxTool; menu = null"></button>
        <label>Custom <input v-model="colour" type="color"></label>
      </div>
      <nav v-else class="menu" :style="menu.style" aria-label="More">
        <strong v-if="name">{{ name }}</strong>
        <RouterLink v-if="words" to="/ideas/pdf-annotator">Draw rectangles instead</RouterLink>
        <RouterLink v-else to="/ideas/pdf-annotator-v2">Click words instead (version 2)</RouterLink>
        <RouterLink to="/private-booking-management">Booking management</RouterLink>
      </nav>
    </template>

    <div class="workspace">
      <section v-if="count && panelOpen" id="selections" class="captures" aria-label="Selections">
        <h2>Selections</h2>
        <div ref="panel" class="cards">
          <p v-if="!captures.length">{{ words ? 'Tap a word on the page to select it. Tap it again to deselect it.' : 'Draw a rectangle on the page to add it here.' }}</p>
          <ol>
            <li v-for="(mark, i) in captures" :key="i" :class="{ active: mark === active }" :style="{ borderLeftColor: mark.colour }">
              <button class="selection" :aria-current="mark === active" title="Go to this rectangle" @click="showSelection(mark)">
                <small>{{ i + 1 }} · Page {{ mark.page }}</small>
                <span v-if="!covered">{{ mark.capture.text || mark.capture.status || 'No text' }}</span>
              </button>
              <div v-if="covered" class="selection-details">
                <InkPad v-if="handwriting" class="list-pad" :strokes="mark.ink" v-bind="size(mark)" :aria-label="'Handwriting for selection ' + (i + 1)" @start="answerInList(mark)" @change="resetCheck(mark)"/>
                <textarea v-else v-model="mark.answer" class="list-answer" :aria-label="'Type selection ' + (i + 1)" placeholder="Type your answer"
                  autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :rows="words ? 1 : 2" @keydown.enter="words && $event.preventDefault()" @focus="answerInList(mark)"></textarea>
                <!-- Kept to one line so that results never move the pads. -->
                <p class="result" :class="{ right: isCorrect(mark), full: mark.revealed }" role="status">{{ coveredLabel(mark) }}</p>
                <div v-if="handwriting" class="ink-actions">
                  <button title="Undo stroke" aria-label="Undo" :disabled="!mark.ink.length" @click="undoInk(mark)"><ToolIcon name="undo"/></button>
                  <button title="Clear writing" aria-label="Clear" :disabled="!mark.ink.length" @click="clearInk(mark)"><ToolIcon name="clear"/></button>
                  <button v-if="mark.known" disabled>Correct</button>
                  <button v-else-if="!mark.check || mark.check.busy" class="primary" :disabled="!mark.ink.length || !mark.capture.text || !!mark.check" @click="checkInk(mark)">Check</button>
                  <button v-else-if="!mark.revealed" class="primary" @click="mark.revealed = true">Show answer</button>
                  <button v-else class="primary" @click="mark.known = true">I got it right</button>
                </div>
              </div>
              <div v-else-if="mark === active" class="selection-details">
                <img v-if="mark.capture.image" :src="mark.capture.image" :alt="'Screenshot of selection ' + (i + 1)">
                <p v-if="mark.capture.text && mark.capture.status" role="status">{{ mark.capture.status }}</p>
                <textarea v-if="mark.capture.text" v-model="mark.capture.text" :aria-label="'Text in selection ' + (i + 1)" rows="3" @input="mark.capture.copied = false"></textarea>
                <div class="capture-actions">
                  <button v-if="mark.capture.text" @click="copyText($event, mark.capture)">{{ mark.capture.copied ? 'Copied' : 'Copy text' }}</button>
                  <a v-if="mark.capture.image" :href="mark.capture.image" :download="name.replace(/\.pdf$/i, '') + '-selection-' + (i + 1) + '.png'">Save screenshot</a>
                </div>
              </div>
            </li>
          </ol>
        </div>
        <footer v-if="words && pageWords && !pageWords.busy && !covered">
          <span role="status">{{ pageWords.status }}</span>
          <button v-if="!pageWords.scanned" @click="rescan">Words wrong or missing? Read the page image</button>
        </footer>
      </section>

      <div ref="stage" class="stage">
        <section v-if="!count" class="welcome">
          <h2>PDF annotator<template v-if="words"> 2</template></h2>
          <p v-if="words">Tap the words you want to practise, hide them, then type or handwrite them back.</p>
          <p v-else>Highlight, draw and add rectangles, then cover them and write the text back.</p>
          <button :disabled="busy" @click="input.click()">Choose a PDF</button>
          <p><small>Your file stays in this browser tab.</small></p>
        </section>
        <div v-show="count" ref="sheet" class="sheet" :style="{ width: sheetWidth + 'px' }">
          <canvas ref="canvas" aria-label="PDF page preview"></canvas>
          <svg v-if="viewport" :class="{ locked: !drawing }" :viewBox="'0 0 ' + viewport.width + ' ' + viewport.height" preserveAspectRatio="none"
            aria-label="Draw on the page" @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="finish" @touchstart="holdStill" @touchmove="holdStill">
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

      <div v-if="error || (busy && !quiet) || (pageWords?.busy && !covered)" class="toast">
        <p v-if="error" role="alert">{{ error }} <button @click="error = ''">Dismiss</button></p>
        <p v-else-if="busy" role="status">Processing PDF…</p>
        <template v-else>
          <span role="status">{{ pageWords.status }}</span>
          <template v-if="pageWords.scanned">
            <!-- Without a value the bar shows activity while the reader loads. -->
            <progress :value="pageWords.progress ?? undefined" max="1" aria-label="Reading the page image"></progress>
            <span v-if="pageWords.progress !== null" aria-hidden="true">{{ Math.round(pageWords.progress * 100) }}%</span>
          </template>
        </template>
      </div>
    </div>
  </main>
</template>

<style>
html.annotator-open, html.annotator-open body { height: 100%; overflow: hidden; overscroll-behavior: none; background: #131316; }
</style>

<style scoped>
.annotator { position: fixed; inset: 0; display: flex; flex-direction: column; color: #e6e6ea; background: #131316; color-scheme: dark; touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
.annotator :focus-visible { outline: 2px solid #7ea6ff; outline-offset: 1px; }
.hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
textarea { user-select: text; -webkit-user-select: text; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .4; }

.toolbar { flex: none; display: flex; align-items: center; gap: .2rem; margin: .6rem .75rem; padding: .35rem .5rem; overflow-x: auto; scrollbar-width: none; background: #1c1c20; border: 1px solid #303036; border-radius: .8rem; box-shadow: 0 4px 16px #0006; touch-action: pan-x; }
/* Safari puts its own close button in this corner. */
.apple-fullscreen .toolbar { padding-left: 4.5rem; }
.toolbar > *, .toolbar fieldset > * { flex: none; }
.toolbar fieldset { display: contents; }
.toolbar button { position: relative; display: grid; place-items: center; min-width: 2.5rem; height: 2.5rem; padding: 0; border: 0; border-radius: .5rem; background: none; color: #c9c9d1; }
.toolbar button:hover:not(:disabled) { background: #2a2a30; }
.toolbar button[aria-pressed=true] { background: #3b3b44; color: white; }
.toolbar button.labelled { display: flex; align-items: center; gap: .4rem; padding: 0 .7rem; }
.toolbar button.chevron { min-width: 1.5rem; }
.toolbar .chevron .icon { width: 1rem; }
.toolbar b { position: absolute; bottom: .2rem; width: 1.2rem; height: 3px; border-radius: 2px; }
.toolbar i { width: 1px; height: 1.6rem; margin: 0 .35rem; background: #36363d; }
.toolbar > button:nth-last-child(2) { margin-left: auto; }
.toolbar .page-number, .toolbar select { height: 2.3rem; font-size: 1rem; color: inherit; background: #131316; border: 1px solid #36363d; border-radius: .4rem; }
.page-number { width: 3rem; text-align: center; }
.toolbar select { width: 5.2rem; padding: 0 .3rem; }
.score { min-width: 4.5rem; text-align: center; color: #6fd08c; }

.backdrop { position: fixed; inset: 0; z-index: 2; }
.menu { position: fixed; z-index: 3; display: grid; gap: .6rem; max-width: 17rem; padding: .9rem 1rem; background: #232328; border: 1px solid #3a3a42; border-radius: .7rem; box-shadow: 0 8px 24px #0008; }
.menu strong { overflow-wrap: anywhere; }
.menu a, .captures a { color: #9dbcff; }
.menu.colours { grid-auto-flow: column; align-items: center; }
.colours label { display: flex; align-items: center; gap: .4rem; }
.colours .swatch { width: 1.9rem; height: 1.9rem; padding: 0; border: 2px solid #232328; border-radius: 50%; box-shadow: 0 0 0 1px #6a6a75; }
.colours .swatch[aria-pressed=true] { box-shadow: 0 0 0 3px #7ea6ff; }
.colours input { width: 2.4rem; height: 1.9rem; padding: 0; cursor: pointer; }

.workspace { position: relative; flex: 1; min-height: 0; display: flex; }
.stage, .cards { overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; touch-action: pan-x pan-y; }
.still .stage, .still .cards { overflow: hidden; }
.stage { flex: 1; min-width: 0; padding: .5rem 1rem 2rem; }
.sheet { container-type: inline-size; position: relative; margin: 0 auto; background: white; color: #163b35; color-scheme: light; box-shadow: 0 2px 16px #000a; }
.welcome { max-width: 26rem; margin: 18vh auto 0; text-align: center; }
.welcome button { padding: .7rem 1.4rem; border: 0; border-radius: .6rem; background: #3d6fe0; color: white; }
canvas { display: block; width: 100%; }
.sheet > svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.sheet > svg.locked { touch-action: pan-x pan-y; cursor: default; }
.word { fill: transparent; stroke: #5b7f9e; stroke-width: .6; cursor: pointer; pointer-events: all; outline: none; }
.word:hover { fill: #1f5fd1; fill-opacity: .15; }
.word:focus-visible { stroke: #28543e; stroke-width: 1.6; }
.cover { position: absolute; background: white; border: 2px solid var(--colour); }
.cover textarea { display: block; width: 100%; height: 100%; padding: 0 .3em; border: 0; background: none; color: inherit; resize: none; line-height: 1.3; font-size: max(11px, var(--writing)); }
.cover.word { border-width: 1px; }
.cover.word textarea { padding: 0 1px; overflow: hidden; white-space: nowrap; line-height: 1.2; font-size: max(9px, var(--writing)); }
.cover.word .tick { top: -.5rem; right: -.5rem; width: .9rem; height: .9rem; font-size: .6rem; }
.cover.active-cover { box-shadow: 0 0 0 3px color-mix(in srgb, var(--colour) 40%, transparent); }
.cover.correct { border-color: #12803c; box-shadow: 0 0 0 1px #12803c; }
.cover.correct.active-cover { box-shadow: 0 0 0 3px #12803c66; }
.page-pad { height: 100%; }
.tick { position: absolute; top: -.7rem; right: -.7rem; display: grid; place-items: center; width: 1.3rem; height: 1.3rem; border-radius: 50%; background: #12803c; color: white; font-size: .85rem; line-height: 1; pointer-events: none; }

.captures { flex: none; width: 20rem; display: flex; flex-direction: column; min-height: 0; background: #1c1c20; border: 1px solid #303036; border-left: 0; border-radius: 0 .8rem 0 0; }
.captures h2 { margin: 0; padding: .7rem 1rem .4rem; font-size: 1rem; }
.cards { flex: 1; min-height: 0; padding: .3rem .4rem 1rem .8rem; }
.cards > p { margin: 0 0 .75rem; color: #a9a9b4; }
.captures footer { display: grid; gap: .4rem; padding: .7rem 1rem; font-size: .85rem; color: #a9a9b4; border-top: 1px solid #303036; }
.captures ol { list-style: none; margin: 0; padding: 0; display: grid; gap: .6rem; }
.captures li { background: #26262b; border: 1px solid #36363d; border-left: 5px solid; border-radius: .5rem; overflow: hidden; }
.captures li.active { box-shadow: 0 0 0 2px #7ea6ff; }
.captures .selection { display: block; width: 100%; padding: .5rem .75rem; border: 0; background: none; color: inherit; text-align: left; }
.captures .selection:focus-visible { outline-offset: -3px; }
.selection small { display: block; color: #a9a9b4; }
.selection span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
.selection-details { display: grid; gap: .5rem; padding: 0 .75rem .75rem; }
.selection-details p { margin: 0; font-size: .9rem; }
.selection-details .result { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.selection-details .result.full { white-space: pre-line; }
.result.right { color: #6fd08c; }
.captures img { max-width: 100%; max-height: 10rem; justify-self: start; background: white; }
.captures textarea { width: 100%; padding: .4rem .5rem; font-size: 1rem; resize: none; color: inherit; background: #131316; border: 1px solid #44444d; border-radius: .35rem; }
.list-pad { max-height: 14rem; border-radius: .35rem; background: white; }
.captures footer button, .capture-actions button, .ink-actions button { min-height: 2.4rem; padding: .3rem .7rem; color: inherit; background: #34343b; border: 1px solid #4a4a54; border-radius: .4rem; }
.capture-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
.ink-actions { display: grid; grid-template-columns: 2.75rem 2.75rem 1fr; gap: .4rem; }
.ink-actions button { display: grid; place-items: center; height: 2.6rem; padding: 0; white-space: nowrap; }
.ink-actions .primary { background: #3d6fe0; border-color: #3d6fe0; color: white; }

.toast { position: absolute; left: 50%; bottom: 1.25rem; z-index: 1; transform: translateX(-50%); display: flex; align-items: center; gap: .75rem; max-width: calc(100% - 2rem); padding: .7rem 1.1rem; background: #232328; border: 1px solid #44444d; border-radius: .7rem; box-shadow: 0 8px 24px #0008; }
.toast p { margin: 0; }
.toast button { margin-left: .5rem; }
progress { width: 14rem; min-width: 4rem; height: .75rem; accent-color: #5b8bf5; }

@media (max-width: 80rem) {
  .label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
}
@media (max-width: 60rem) {
  .toolbar .wide, .toolbar i { display: none; }
  .toolbar { gap: 0; }
  .toolbar button { min-width: 2.25rem; }
  .toolbar button.labelled { padding: 0 .4rem; }
  .toolbar select { width: 4.6rem; }
  .page-number { width: 2.6rem; }
  .score { min-width: 4rem; }
  .captures { width: 17rem; }
}
@media (max-width: 40rem) {
  .workspace { flex-direction: column-reverse; }
  .captures { width: 100%; height: 45%; border-radius: .8rem .8rem 0 0; }
}
</style>
