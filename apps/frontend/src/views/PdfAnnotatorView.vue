<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { rgb } from '@cantoo/pdf-lib'
import { onBeforeRouteLeave } from 'vue-router'
import InkActions from '../components/InkActions.vue'
import InkPad from '../components/InkPad.vue'
import PdfLibrary from '../components/PdfLibrary.vue'
import PdfPage from '../components/PdfPage.vue'
import StepButtons from '../components/StepButtons.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { matches } from '../utils/answers'
import { bubbleSize, bubbleTail, fitsAbove, keepInView, placeBubble } from '../utils/bubble'
import { readInk } from '../utils/handwriting'
import { padShape, padWidth } from '../utils/inkRows'
import { fingerprint, removeSaved, revisionOf, saveAll, savedDocuments, savedFile } from '../utils/library'
import { basic, bestForInk, engineName, engines, loadEngine } from '../utils/ocr'
import { editPdf, insertPdfs } from '../utils/pdfEdit'
import { makeBackup, readBackup, workOf } from '../utils/backup'
import { closest, connect, partsOf, separate, stretches, without } from '../utils/connect'
import { embeddedText, screenshot } from '../utils/pdfRegion'
import { embeddedWords, scannedWords } from '../utils/pdfWords'
import { isPalm, penSeen, startWriting, stopWriting, writing } from '../utils/pen'

// Version 2 (words) finds every word itself; version 1 has you draw rectangles.
const props = defineProps({ words: Boolean })
const icons = { 'Select words': 'select', Highlight: 'highlight', Pen: 'pen', Rectangle: 'rectangle' }
const tools = props.words ? ['Select words', 'Highlight', 'Pen'] : ['Highlight', 'Pen', 'Rectangle']
const boxTool = props.words ? 'Select words' : 'Rectangle'
GlobalWorkerOptions.workerSrc = workerUrl
const input = ref(null), pdf = shallowRef(null)
// Unscaled size of every page.
const sizes = shallowRef([])
const name = ref(''), page = ref(1), count = ref(0), mode = ref(tools[0])
const colours = [['Red', '#d92d20'], ['Orange', '#e8730c'], ['Green', '#12803c'], ['Blue', '#1f5fd1'], ['Black', '#111111']]
const colour = ref(colours[0][1])
const marks = ref([]), redoStack = ref([]), stroke = ref(null)
const busy = ref(false), error = ref(''), notice = ref('')
const UNREAD = 'This area was not read. Draw it again.'
let documentTask, disposed = false, pointer = null
const captures = computed(() => marks.value.filter(m => m.capture))
// Only one side bar is open at a time: 'library', 'selections' or none.
const side = ref(null)
const sideOpen = which => computed({ get: () => side.value === which, set: open => { if (open) side.value = which; else if (side.value === which) side.value = null } })
const panelOpen = sideOpen('selections'), libraryOpen = sideOpen('library')
const active = ref(null)
const covered = ref(false), answerMode = ref('Type'), panel = ref(null)
const handwriting = computed(() => answerMode.value === 'Handwrite')
const correct = computed(() => captures.value.filter(isCorrect).length)
// Larger covers go first so a rectangle inside another stays clickable.
const coversOn = number => captures.value.filter(m => m.page === number)
  .sort((a, b) => props.words ? a.order - b.order : area(b) - area(a))
// Page number → { items, status, scanned, engine }.
const found = ref({})
const pageWords = computed(() => found.value[page.value])
const reading = computed(() => Object.entries(found.value).find(([, entry]) => entry.busy && entry.scanned))
// Hides the word boxes and selections, to read the page as normal.
const showWords = ref(true)
const marksOn = number => [...marks.value, stroke.value].filter(m => m?.page === number && (showWords.value || !props.words || !m.capture))
const selectedWords = computed(() => new Map(captures.value.flatMap(m => partsOf(m).map(part => [m.page + ':' + part.order, m]))))

// The open PDFs. Contents and annotations of those not on screen wait in `shelf`.
const documents = ref([]), current = ref(null)
const shelf = new Map()

function stash() {
  if (!current.value) return
  Object.assign(shelf.get(current.value.id), { marks: marks.value, found: found.value })
  Object.assign(current.value, { page: page.value, covered: covered.value, answerMode: answerMode.value })
}
// Where chosen files go: after this page of the open PDF, or null to open them separately.
let insertAfter = null
function pick(after = null) {
  insertAfter = after
  input.value.click()
}
const isZip = file => /\.zip$/i.test(file.name) || /zip/.test(file.type)
async function addFiles(event) {
  const files = [...event.target.files]
  event.target.value = ''
  // The saved library may still be loading.
  await restoring
  if (!files.length || busy.value) return
  if (insertAfter !== null && pdf.value) {
    if (files.some(isZip)) { error.value = 'Only PDFs can be inserted. Use Open to continue from a ZIP file.'; return }
    return insertFiles(files, insertAfter)
  }
  for (const file of files) {
    if (isZip(file)) { await restoreBackup(file); continue }
    const bytes = new Uint8Array(await file.arrayBuffer()), print = fingerprint(bytes), known = await openedBefore(file.name, print)
    if (known) {
      if (await openDocument(known)) notify('Opened with your earlier work')
      continue
    }
    const id = newId()
    shelf.set(id, { bytes, marks: [], found: {} })
    documents.value.push({ id, name: file.name, print, added: Date.now(), page: 1, dirty: true, stored: false })
    const item = documents.value.at(-1)
    if (!await openDocument(item)) forget(item)
  }
}
// crypto.randomUUID is unavailable on plain HTTP.
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2)
async function openedBefore(name, print) {
  // PDFs saved by earlier versions of this tool have no fingerprint yet.
  for (const item of documents.value.filter(item => !item.print && item.name === name)) {
    const bytes = shelf.get(item.id).bytes || await savedFile(item.id).catch(() => null)
    if (bytes) item.print = fingerprint(bytes)
  }
  return documents.value.find(item => item.print === print)
}
// Insert the pages of other PDFs, moving later annotations along with their pages.
async function insertFiles(files, after) {
  const item = current.value, entry = shelf.get(item.id), opened = []
  busy.value = true
  error.value = ''
  undoInsert.value = null
  let added = 0, combined, asPictures
  try {
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const task = getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: true })
      opened.push({ bytes, task })
      task.onPassword = () => { error.value = `“${file.name}” needs a password. Insert an unprotected copy.`; task.destroy() }
      try { opened.at(-1).pdf = await task.promise }
      catch { error.value ||= `“${file.name}” could not be opened.`; return }
      added += opened.at(-1).pdf.numPages
    }
    ({ bytes: combined, asPictures } = await insertPdfs(entry.bytes, pdf.value, opened, after))
  } catch (problem) {
    console.error(problem)
    error.value = `These pages could not be inserted. Your PDF is unchanged. (${problem?.message || problem})`
  }
  finally {
    opened.forEach(({ task }) => task.destroy())
    busy.value = false
  }
  if (!combined || disposed) return
  // Pages still being read start again after the move.
  const settled = Object.entries(plain(found.value)).filter(([, words]) => !words.busy)
  const before = { bytes: entry.bytes, marks: plain(marks.value), found: Object.fromEntries(settled) }
  const moved = page => Number(page) > after ? Number(page) + added : Number(page)
  const state = {
    bytes: combined,
    marks: plain(marks.value).map(mark => ({ ...mark, page: moved(mark.page) })),
    found: Object.fromEntries(settled.map(([number, words]) => [moved(number), words])),
  }
  if (!await replacePages(item, state, after + 1)) return replacePages(item, before, Math.max(1, after))
  notify(`${added} ${added === 1 ? 'page' : 'pages'} inserted${asPictures ? ' (some as pictures)' : ''}`, () => replacePages(item, before, Math.max(1, after)))
}
async function replacePages(item, state, show) {
  const entry = shelf.get(item.id)
  entry.bytes = state.bytes
  marks.value = state.marks
  found.value = state.found
  item.dirty = item.changed = true
  if (!await openDocument(item, true)) return false
  goTo(show)
  return true
}
const undoInsert = shallowRef(null)
let noticeTimer
function notify(text, undo = null) {
  clearTimeout(noticeTimer)
  notice.value = text
  undoInsert.value = undo
  noticeTimer = setTimeout(() => { notice.value = ''; undoInsert.value = null }, undo ? 10000 : 2500)
}
function undoInsertion() {
  const undo = undoInsert.value
  notice.value = ''
  undoInsert.value = null
  undo()
}
function forget(item) {
  documents.value = documents.value.filter(other => other.id !== item.id)
  shelf.delete(item.id)
}
async function openDocument(item, again = false) {
  if (busy.value) return false
  if (current.value?.id === item.id && !again) return true
  busy.value = true
  error.value = ''
  let next
  try {
    const entry = shelf.get(item.id)
    entry.bytes ||= await savedFile(item.id)
    next = getDocument({ data: entry.bytes.slice(), isEvalSupported: false, useSystemFonts: true })
    next.onPassword = () => { error.value = 'Open an unprotected copy of this PDF.'; next.destroy() }
    const doc = await next.promise
    const views = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
      const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 })
      return { width, height }
    }))
    if (disposed) { await next.destroy(); return false }
    stash()
    const before = current.value, old = documentTask
    documentTask = next
    current.value = item
    marks.value = entry.marks
    found.value = entry.found
    redoStack.value = []
    // Undo belongs to the PDF that was open before.
    undoInsert.value = null
    steps.value = []
    connecting.value = false
    active.value = null
    covered.value = !!item.covered && captures.value.length > 0
    answerMode.value = item.answerMode || answerMode.value
    if (!side.value && props.words) panelOpen.value = true
    name.value = item.name
    count.value = doc.numPages
    sizes.value = views
    pdf.value = doc
    // Saved files can be read again, so only the one on screen stays in memory.
    if (before?.stored && !before.changed && !before.saving && before.id !== item.id && shelf.has(before.id)) shelf.get(before.id).bytes = null
    await nextTick()
    old?.destroy()
    goTo(Math.min(item.page, doc.numPages))
    item.moved = true
    // Rectangles that were still being read when the PDF was last closed.
    if (!props.words) for (const mark of captures.value) if (mark.capture.status === UNREAD) readAgain(mark)
    return true
  } catch {
    next?.destroy()
    error.value ||= `“${item.name}” could not be opened.`
    return false
  } finally { busy.value = false }
}
async function removeDocument(item) {
  if (busy.value || !confirm(`Remove “${item.name}” and its annotations?`)) return
  // A save under way would bring it back.
  await saving
  try { if (item.stored) await removeSaved(item.id) }
  catch { error.value = 'This PDF could not be removed.'; return }
  const wasOpen = current.value?.id === item.id
  forget(item)
  if (!wasOpen) return
  documentTask?.destroy()
  documentTask = undefined
  current.value = pdf.value = null
  marks.value = []
  found.value = {}
  sizes.value = []
  count.value = 0
  covered.value = false
  name.value = ''
  if (documents.value.length) await openDocument(documents.value[0])
}

// Saving. The signature changes with every edit but not with every point of a stroke.
const unsaved = computed(() => documents.value.some(item => item.dirty))
const signature = computed(() => marks.value.map(m => [m.page, m.order, m.points.length, m.parts?.length, m.colour, m.answer, m.ink?.length, m.known, m.capture?.text, m.capture?.engine, !!m.capture?.image].join()).join('|'))
watch([() => current.value?.id, signature], ([id], [before]) => { if (id && id === before) current.value.dirty = true })
const plain = value => JSON.parse(JSON.stringify(value))
// Work under way is not kept: a saved mark must not wait for it for ever.
function settledMark(mark) {
  const { capture } = mark
  if (capture && (capture.busy || /^(Reading|Loading|No text in the PDF here)/.test(capture.status))) {
    Object.assign(capture, { busy: false, status: capture.text ? '' : UNREAD })
  }
  return { ...mark, check: null }
}
// What is saved about a PDF, besides its contents.
function detailsOf(item, revision) {
  const { marks, found } = shelf.get(item.id)
  return {
    id: item.id, name: item.name, print: item.print, added: item.added, revision, savedAt: Date.now(),
    page: item.page, covered: item.covered, answerMode: item.answerMode,
    openedAt: item.id === current.value?.id ? Date.now() : item.openedAt || 0,
    tool: props.words ? 'words' : 'rectangles',
    marks: plain(marks).map(settledMark),
    found: Object.fromEntries(Object.entries(plain(found)).filter(([, entry]) => !entry.busy)),
  }
}
let saving = Promise.resolve()
// Saves one at a time. Returns whether everything given was saved. `insist` replaces what another tab saved,
// once the reader has been told about it.
function store(choose, insist = false) {
  return saving = saving.then(async () => {
    stash()
    const items = choose()
    if (!items.length) return true
    let conflicts = []
    const before = items.map(({ dirty, changed }) => ({ dirty, changed }))
    try {
      const entries = items.map(item => {
        const { bytes } = shelf.get(item.id), revision = newId(), replace = insist && !!item.conflict
        return {
          bytes: item.stored && !item.changed && !replace ? null : bytes,
          revision: item.revision ?? null, replace,
          details: detailsOf(item, revision),
        }
      })
      // Edits made while saving mark the PDF as unsaved again.
      for (const item of items) Object.assign(item, { dirty: false, changed: false, moved: false, saving: true })
      conflicts = await saveAll(entries)
      items.forEach((item, i) => {
        if (conflicts.includes(item.id)) item.dirty ||= before[i].dirty, item.changed ||= before[i].changed, item.conflict = item.dirty
        else Object.assign(item, { stored: true, savedAt: before[i].dirty ? entries[i].details.savedAt : item.savedAt, conflict: false, revision: entries[i].details.revision, openedAt: entries[i].details.openedAt })
      })
      const lost = items.find(item => item.conflict && item.dirty)
      if (lost) error.value = `“${lost.name}” was changed in another tab, so this version was not saved. Reload to see the other version, or press Save to replace it with this one.`
      else {
        paused = false
        if (error.value.startsWith('Not saved:')) error.value = ''
      }
      return !lost
    } catch (problem) {
      items.forEach((item, i) => { item.dirty ||= before[i].dirty; item.changed ||= before[i].changed })
      console.error(problem)
      // Do not repeat the same failure after every edit; Save and coming back to this page try again.
      paused = true
      error.value = problem?.name === 'QuotaExceededError' ? 'Not saved: this browser has no room left for these PDFs.' : `Not saved: this browser did not allow it. Press Save to try again; private windows often block saving. (${problem?.message || problem})`
      return false
    } finally { for (const item of items) item.saving = false }
  })
}
async function save() {
  error.value = ''
  if (await store(() => documents.value.filter(item => item.dirty || item.id === current.value?.id), true)) notify('Saved in this browser')
}
// Edits are saved by themselves once the pen, finger or mouse has rested for a moment.
const REST = 1500
let paused = false, saveTimer, lastTouch = 0
const hasEdits = computed(() => documents.value.some(item => item.dirty && !item.conflict))
const saveEdits = () => store(() => documents.value.filter(item => (item.dirty || item.moved) && !item.conflict))
function noteTouch() { lastTouch = performance.now() }
function scheduleSave() {
  clearTimeout(saveTimer)
  if (!hasEdits.value || paused || disposed) return
  saveTimer = setTimeout(async () => {
    if (!busy.value && performance.now() - lastTouch >= REST) await saveEdits()
    scheduleSave()
  }, REST)
}
watch([hasEdits, signature], scheduleSave)
// The place in the PDF is saved when leaving, not after every scroll.
watch([() => current.value?.id, page, covered, answerMode], ([id], [before]) => { if (id && id === before) current.value.moved = true })
function saveWhenHidden() {
  if (document.visibilityState !== 'hidden') { paused = false; return scheduleSave() }
  if (!paused) saveEdits()
}
function addSaved(details) {
  const { marks, found, id, name, print, added, page, covered, answerMode, openedAt, savedAt } = details
  shelf.set(id, { bytes: null, marks, found })
  documents.value.push({ id, name, print, added, page, covered, answerMode, openedAt, savedAt, revision: revisionOf(details), dirty: false, stored: true })
}

// Backups hold the PDFs of both versions of this tool.
const LAST_BACKUP = 'pdf-annotator-last-backup', DAY = 86400000
const lastBackup = ref(0), backupInput = ref(null)
try { lastBackup.value = Number(localStorage.getItem(LAST_BACKUP)) || 0 } catch { /* Storage can be blocked. */ }
// Suggested after three days with new work.
const backupDue = computed(() => {
  const changed = documents.value.filter(item => (item.savedAt || item.added) > lastBackup.value)
  return changed.length > 0 && Date.now() - (lastBackup.value || Math.min(...changed.map(item => item.added))) > 3 * DAY
})
const dateOf = time => new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
// Downloads a ZIP file with every PDF, or only the given one, and the annotations.
async function backUp(only = null) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await saveEdits()
    const started = Date.now(), open = new Map(documents.value.map(item => [item.id, item])), entries = []
    const saved = await savedDocuments().catch(() => [])
    // Work that could not be saved in the browser is taken from the screen.
    const unstored = documents.value.filter(item => item.dirty && (!only || item.id === only.id))
    for (const details of saved) if ((!only || details.id === only.id) && !open.get(details.id)?.dirty) entries.push({ details, bytes: await savedFile(details.id) })
    stash()
    for (const item of unstored) entries.push({ details: detailsOf(item, item.revision || newId()), bytes: shelf.get(item.id).bytes || await savedFile(item.id) })
    if (only) {
      saveFile(makeBackup(entries), only.name.replace(/\.pdf$/i, '') + '-with-annotations.zip')
      notify('PDF and annotations downloaded')
      return
    }
    const now = new Date(), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-')
    saveFile(makeBackup(entries, now), `pdf-annotator-backup-${day}.zip`)
    lastBackup.value = started
    try { localStorage.setItem(LAST_BACKUP, started) } catch { /* Only the reminder needs it. */ }
    notify(`Backup of ${entries.length} ${entries.length === 1 ? 'PDF' : 'PDFs'} downloaded`)
  } catch (problem) {
    console.error(problem)
    error.value = `The backup could not be made. (${problem?.message || problem})`
  } finally { busy.value = false }
}
async function chooseBackup(event) {
  const [file] = event.target.files
  event.target.value = ''
  await restoring
  if (file) await restoreBackup(file)
}
async function restoreBackup(file) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  let open = null
  try {
    await saveEdits()
    if (unsaved.value) { error.value ||= 'Your current work is not saved yet. Save it before restoring a backup.'; return }
    const backup = await readBackup(file), here = await savedDocuments(), entries = [], tool = props.words ? 'words' : 'rectangles'
    let same = 0, kept = 0
    for (const { details, bytes } of backup) {
      const mine = here.find(other => other.tool === details.tool && (other.id === details.id || (details.print && other.print === details.print)))
      const contents = await bytes()
      // Inserted pages change the contents but not the fingerprint of the file first opened.
      if (mine && workOf(mine) === workOf(details) && fingerprint(await savedFile(mine.id)) === fingerprint(contents)) { same++; continue }
      const when = time => time ? `, saved ${dateOf(time)}` : ''
      if (mine && !confirm(`“${details.name}” already has work here${when(mine.savedAt)}. Replace it with the version in the backup${when(details.savedAt)}?`)) { kept++; continue }
      entries.push({ details: { ...details, id: mine?.id || details.id }, bytes: contents, revision: null, replace: true })
    }
    // Restores everything or nothing.
    if (entries.length) await saveAll(entries)
    const mine = entries.map(entry => entry.details).filter(details => details.tool === tool)
    const wasOpen = current.value?.id
    for (const details of mine) {
      if (details.id === wasOpen) current.value = null
      const known = documents.value.find(item => item.id === details.id)
      if (known) forget(known)
      addSaved(details)
    }
    if (!current.value && mine.length) open = wasOpen || mine.reduce((a, b) => b.openedAt > a.openedAt ? b : a).id
    // A file with one PDF is meant to be opened.
    if (backup.length === 1 && backup[0].details.tool === tool) {
      const { id, print } = backup[0].details
      open = documents.value.find(item => item.id === id || (print && item.print === print))?.id
    }
    const other = entries.length - mine.length
    notify([`${entries.length} ${entries.length === 1 ? 'PDF' : 'PDFs'} restored` + (other ? ` (${other} in ${props.words ? 'version 1' : 'version 2'})` : ''), same && `${same} already up to date`, kept && `${kept} left as before`].filter(Boolean).join(', '))
    if (mine.length) libraryOpen.value = true
  } catch (problem) {
    console.error(problem)
    error.value = problem?.name === 'QuotaExceededError' ? 'Nothing was restored: this browser has no room left for these PDFs.' : `Nothing was restored. (${problem?.message || problem})`
  } finally { busy.value = false }
  if (open) await openDocument(documents.value.find(item => item.id === open))
}
function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
let restoring
async function restore() {
  busy.value = true
  let saved = []
  try { saved = await savedDocuments(props.words ? 'words' : 'rectangles') }
  catch { /* Saving is unavailable; the tool still works. */ }
  busy.value = false
  if (disposed || !saved.length) return
  saved.forEach(addSaved)
  const latest = saved.reduce((a, b) => b.openedAt > a.openedAt ? b : a)
  await openDocument(documents.value.find(item => item.id === latest.id))
}
const leaving = 'You have unsaved PDFs or annotations. Leave without saving?'
onBeforeRouteLeave(async () => {
  if (!paused) await saveEdits()
  return !unsaved.value || confirm(leaving)
})
function warnUnsaved(event) {
  if (!unsaved.value) return
  if (!paused) saveEdits()
  event.preventDefault()
}

// Words stored in the PDF are found by themselves. Reading a page image is slow, so it waits for the button.
// Returns whether the page was read. `scan` is the OCR engine to use on the page image.
async function findWords(number, scan = null) {
  if (!props.words || (found.value[number] && !scan)) return false
  const task = documentTask, item = current.value, entries = found.value, before = entries[number]
  entries[number] = { items: [], status: 'Finding words…', scanned: !!scan, engine: scan, busy: true, progress: null, stage: '' }
  const result = entries[number]
  try {
    const pdfPage = await (await task.promise).getPage(number)
    const items = scan ? await scannedWords(pdfPage, scan, (progress, stage = '') => { Object.assign(result, { progress, stage }) }) : await embeddedWords(pdfPage)
    result.items = items
    if (scan) item.dirty = true
    result.status = items.length ? `${items.length} words found.` + (scan ? ` Read from the image with ${engineName(scan)} OCR, so check for mistakes.` : '')
      : scan ? 'No words found on this page.' : 'This page has no text of its own. Press OCR to read it.'
  } catch (problem) {
    if (scan) console.error(problem)
    // Closing the PDF ends its work; look again when it is next opened.
    if (task !== documentTask) {
      if (scan && before) entries[number] = before
      else delete entries[number]
      return false
    }
    if (scan) {
      // Keep the words the page had, so another engine can be tried.
      entries[number] = before || { items: [], status: 'Press OCR to read this page.', scanned: false }
      error.value = `Page ${number} could not be read with ${engineName(scan)} OCR. (${problem?.message || problem})`
      return false
    }
    result.status = 'The words on this page could not be read. Press OCR to try again.'
  }
  result.busy = false
  return true
}
// The first reading of a page uses the basic engine; after that the reader chooses.
function pressOcr(event) {
  const number = page.value
  if (pageWords.value?.scanned) openMenu('ocr', event, { title: `Read page ${number} again with`, used: pageWords.value.engine || basic, choose: id => readPage(number, id) })
  else readPage(number, basic)
}
async function readPage(number, engine) {
  if (marks.value.some(m => m.capture && m.page === number) && !confirm('Read this page again and clear its selected words?')) return
  const item = current.value
  showWords.value = true
  // Selections go only once there are new words to replace them.
  if (!await findWords(number, engine) || item !== current.value) return
  marks.value = marks.value.filter(m => !m.capture || m.page !== number)
  redoStack.value = []
  steps.value = []
  undoInsert.value = null
}
function chooseTool(tool) {
  mode.value = tool
  if (tool === boxTool) showWords.value = true
}
function toggleWord(number, { text, box: { x, y, width, height } }, order) {
  const mark = selectedWords.value.get(number + ':' + order)
  redoStack.value = []
  // Undoing a deletion now could select the same word twice.
  undoInsert.value = null
  const phrase = connecting.value && phraseMark.value?.page === number ? phraseMark.value : null
  if (mark && mark === phrase || mark && !connecting.value) {
    if (!mark.parts) marks.value = marks.value.filter(m => m !== mark)
    else swap([mark], [without(mark, order)], connecting.value ? '' : `“${short(text)}” removed from the phrase`)
    return
  }
  if (mark) return phrase ? swap([phrase, mark], [connect(phrase, mark)]) : startPhrase(mark)
  const added = { page: number, mode: 'Rectangle', order, points: [[x - 1, y - .5], [x + width + 1, y + height + .5]], colour: colour.value, answer: '', ink: [], capture: { image: '', text, status: '', copied: false } }
  if (phrase) return swap([phrase], [connect(phrase, added)])
  marks.value.push(added)
  active.value = marks.value.at(-1)
  if (connecting.value) startPhrase(active.value)
}

// Connecting. While it is on, each word tapped or rectangle drawn joins the current phrase.
const connecting = ref(false), phrase = ref(null)
const phraseMark = computed(() => marks.value.includes(phrase.value) ? phrase.value : null)
const short = text => text.length > 24 ? text.slice(0, 23) + '…' : text
function startPhrase(mark) { phrase.value = active.value = mark }
function toggleConnecting() {
  if (connecting.value) { connecting.value = false; return }
  chooseTool(boxTool)
  // An earlier message would hide the instructions.
  notice.value = ''
  undoInsert.value = null
  // Continue with the selection in use, if it is on this page.
  phrase.value = active.value?.page === page.value && captures.value.includes(active.value) ? active.value : null
  connecting.value = true
}
watch([covered, showWords, mode], () => { if (covered.value || !showWords.value || mode.value !== boxTool) connecting.value = false })
const isPending = ({ capture }) => !!capture.busy || /^(Reading|Loading|No text in the PDF here)/.test(capture.status)
// The selection offered in a card to connect with.
const partner = mark => isPending(mark) ? null : closest(mark, captures.value.filter(other => !isPending(other)))
// Text can take a moment to read from a drawn rectangle, so these join one after another.
const readings = new WeakMap(), successors = new WeakMap()
let joining = Promise.resolve()
function latest(mark) {
  while (!marks.value.includes(mark) && successors.has(toRaw(mark))) mark = successors.get(toRaw(mark))
  return mark
}
function joinWhenRead(into, mark) {
  joining = joining.then(async () => {
    await Promise.all([readings.get(toRaw(into)), readings.get(toRaw(mark))])
    const target = latest(into)
    if (target !== mark && mark.capture && [target, mark].every(m => marks.value.includes(m))) swap([target, mark], [connect(target, mark)])
  })
}

// Replaces selections by others in the same place, as one step that Undo takes back.
const steps = shallowRef([])
function swap(before, after, text = '') {
  const places = before.map(mark => [marks.value.indexOf(mark), mark]).sort((a, b) => a[0] - b[0])
  const follow = (from, to) => { for (const kept of [phrase, active]) if (from.includes(kept.value)) kept.value = to[0] ?? null }
  before.forEach(stopWaiting)
  const rest = marks.value.filter(mark => !before.includes(mark))
  rest.splice(places[0][0], 0, ...after)
  marks.value = rest
  redoStack.value = []
  const placed = marks.value.slice(places[0][0], places[0][0] + after.length)
  if (placed.length) for (const mark of before) successors.set(toRaw(mark), placed[0])
  follow(before, placed)
  const step = { count: marks.value.length, last: marks.value.at(-1), undo() {
    steps.value = steps.value.filter(other => other !== step)
    if (!placed.every(mark => marks.value.includes(mark))) return
    const list = marks.value.filter(mark => !placed.includes(mark))
    for (const [at, mark] of places) list.splice(at, 0, mark)
    marks.value = list
    redoStack.value = []
    if (placed.length) follow(placed, before)
    else active.value = before[0]
  } }
  steps.value = [...steps.value, step]
  if (text) notify(text, step.undo)
}
// The Undo button takes back the last change: a mark that was added, or a step above.
function undo() {
  const step = steps.value.at(-1)
  if (step && marks.value.length === step.count && marks.value.at(-1) === step.last) {
    // The message about this step, if any, would offer the same again.
    if (undoInsert.value === step.undo) { undoInsert.value = null; notice.value = '' }
    step.undo()
  } else if (marks.value.length) redoStack.value.push(marks.value.pop())
}
function connectWith(mark, other) {
  const made = connect(mark, other)
  swap([mark, other], [made], `Connected as “${short(made.capture.text) || 'no text'}”`)
}

function point(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const { width, height } = sizes.value[stroke.value.page - 1]
  return [
    Math.max(0, Math.min(width, (event.clientX - rect.left) * width / rect.width)),
    Math.max(0, Math.min(height, (event.clientY - rect.top) * height / rect.height)),
  ]
}
function begin(event, number) {
  if (isPalm(event) || busy.value || covered.value || mode.value === 'Select words' || pointer !== null || event.button !== 0) return
  startWriting()
  event.currentTarget.setPointerCapture(event.pointerId)
  pointer = event.pointerId
  stroke.value = { page: number, mode: mode.value, points: [], colour: colour.value }
  const start = point(event)
  stroke.value.points = [start, start]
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
      if (mark.mode === 'Rectangle') {
        const added = marks.value.at(-1), into = connecting.value && phraseMark.value?.page === added.page ? phraseMark.value : null
        readings.set(toRaw(added), capture(added))
        if (into) joinWhenRead(into, added)
        else if (connecting.value && added.capture) startPhrase(added)
      }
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

// Finish reading a rectangle that was interrupted, keeping any answer.
function readAgain(mark) {
  if (mark.capture.image) return readCapture(mark, basic)
  const { answer, ink } = mark
  capture(mark)
  Object.assign(mark, { answer, ink })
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
    if (disposed || task !== documentTask) { result.status = UNREAD; return }
    result.image = picture.toDataURL()
    // Text typed while the area is being read is kept.
    if (result.text) { result.status = ''; return }
    result.text = text
    if (!text) {
      result.status = 'No text in the PDF here. Reading the image…'
      const read = await (await loadEngine(basic)).text(picture)
      result.engine = basic
      if (result.text) { result.status = ''; return }
      result.text = read
    }
    result.status = text ? '' : result.text ? 'Read from the image. Check it for mistakes.' : 'No text found in this area.'
  } catch { result.status = 'This area could not be read.' }
}
function editText({ capture }) {
  capture.copied = false
  // The status describes what was read, not what was typed.
  if (!capture.busy) capture.status = ''
}
function deleteSelection(mark) {
  if (!marks.value.includes(mark)) return
  swap([mark], [], 'Selection deleted')
  // Nothing is left to cover, and Show is disabled without selections.
  if (!captures.value.length) covered.value = false
}
function chooseCaptureOcr(mark, event) {
  openMenu('ocr', event, { title: 'Read this picture again with', used: mark.capture.engine, choose: id => readCapture(mark, id) })
}
async function readCapture(mark, engine) {
  const result = mark.capture
  result.busy = true
  result.status = `Reading with ${engineName(engine)}…`
  try {
    const picture = new Image()
    picture.src = result.image
    await picture.decode()
    const text = await (await loadEngine(engine)).text(picture, (part, stage) => { result.status = `${stage || `Reading with ${engineName(engine)}`}… ${Math.round(part * 100)}%` })
    if (text) Object.assign(result, { text, engine, copied: false })
    result.status = text ? `Read from the image with ${engineName(engine)} OCR. Check it for mistakes.` : `${engineName(engine)} OCR found no text here.`
  } catch (problem) {
    console.error(problem)
    result.status = `${engineName(engine)} OCR could not read this. (${problem?.message || problem})`
  }
  result.busy = false
}
async function showSelection(mark) {
  openCard(mark)
  await nextTick()
  if (covered.value) stage.value.querySelector('.active-cover textarea')?.focus({ preventScroll: true })
}
// Answering in the list brings the matching box on the page into view, and the reverse.
let follow = false
function answerInList(mark) {
  active.value = mark
  follow = true
  // Handwriting moves nothing here; the PDF follows once the pen rests.
  if (!handwriting.value) showMark(mark)
}
// Tapping anywhere in a card shows its place in the PDF.
function openCard(mark) {
  if (inBubble.value) return openBubble(mark)
  active.value = mark
  showMark(mark)
}
// Scroll the PDF to a mark. Its page may not be drawn yet, so work from the layout.
function showMark(mark) { showArea(mark, placeOf(mark)) }
// A mark's rectangle, measured from the top left of all the pages.
function placeOf(mark) {
  const { tops, scale, width } = layout.value, area = box(mark.points)
  return {
    x: (width - sizes.value[mark.page - 1].width * scale) / 2 + area.x * scale, y: tops[mark.page - 1] + area.y * scale,
    width: area.width * scale, height: area.height * scale,
  }
}
function showArea(mark, { x: left, y: top, width: across, height }) {
  const pane = stage.value
  const options = { behavior: mark.page >= near.value[0] && mark.page <= near.value[1] ? 'smooth' : 'instant' }
  if (top < pane.scrollTop || top + height > pane.scrollTop + pane.clientHeight) options.top = top - Math.max(8, (pane.clientHeight - height) / 2)
  if (left < pane.scrollLeft || left + across > pane.scrollLeft + pane.clientWidth) options.left = left - Math.max(8, (pane.clientWidth - across) / 2)
  pane.scrollTo(options)
  if (options.behavior === 'instant') look()
}
async function answerOnPage(mark) {
  active.value = mark
  if (handwriting.value) return
  await nextTick()
  reveal(panel.value, panel.value?.querySelector('li.active'))
}
watch(writing, now => {
  if (now) return
  if (follow && covered.value && handwriting.value && active.value) showMark(active.value)
  follow = false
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
  // The bubble has its own buttons, so the list makes way for the page.
  panelOpen.value = inkPlace.value === 'Side bar'
  prepareInk()
}
// Where to handwrite: in the side bar, or in a bubble that points to the selection. Remembered in this browser.
const INK_PLACE = 'pdf-annotator-handwriting-place'
const inkPlaces = [['Side bar', 'sidebar'], ['Bubble', 'bubble']]
let rememberedPlace
try { rememberedPlace = localStorage.getItem(INK_PLACE) } catch { /* Storage can be blocked. */ }
const inkPlace = ref(inkPlaces.some(([place]) => place === rememberedPlace) ? rememberedPlace : 'Side bar')
const inBubble = computed(() => covered.value && handwriting.value && inkPlace.value === 'Bubble')
function chooseInkPlace(place) {
  inkPlace.value = place
  try { localStorage.setItem(INK_PLACE, place) } catch { /* Used until the page closes. */ }
  chooseAnswerMode('Handwrite')
  if (place === 'Bubble' && captures.value.includes(active.value)) nextTick(() => openBubble(active.value))
}
// The mark whose bubble is open, and whether the bubble goes above it.
const bubbleFor = ref(null), bubbleAbove = ref(true)
// How far the bubble was dragged from its own place, in PDF units so that zooming keeps it.
const dragged = ref({ x: 0, y: 0 })
// A long answer makes the bubble taller than planned.
const bubbleBox = ref(null), bubbleHeight = ref(0)
const bubbleObserver = new ResizeObserver(([{ target }]) => { bubbleHeight.value = target.offsetHeight })
watch(bubbleBox, element => {
  bubbleObserver.disconnect()
  if (element) bubbleObserver.observe(element)
}, { flush: 'post' })
const bubble = computed(() => {
  const mark = bubbleFor.value
  if (!inBubble.value || !captures.value.includes(mark)) return null
  const planned = bubbleMeasures(mark), area = placeOf(mark), { scale, width } = layout.value
  const measures = { width: planned.width, height: bubbleHeight.value || planned.height }
  const place = placeBubble(area, measures, bubbleAbove.value, width)
  const x = place.x + dragged.value.x * scale, y = place.y + dragged.value.y * scale
  return { mark, place, x, y, ...measures, tail: bubbleTail(area, { x, y, ...measures }), style: { left: x + 'px', top: y + 'px', width: measures.width + 'px', '--colour': mark.colour } }
})
const bubbleMeasures = mark => bubbleSize(padShape(mark.capture.text), stageWidth.value)
function openBubble(mark) {
  const pane = stage.value, area = placeOf(mark), measures = bubbleMeasures(mark)
  // Opening the same one again leaves it where it was dragged.
  if (bubbleFor.value !== mark) {
    bubbleHeight.value = 0
    dragged.value = { x: 0, y: 0 }
    bubbleAbove.value = fitsAbove(area, measures, { top: pane.scrollTop, height: pane.clientHeight })
  }
  active.value = bubbleFor.value = mark
  const { x, y, width, height } = bubble.value, top = Math.min(y, area.y), left = Math.min(x, area.x)
  showArea(mark, { x: left, y: top, width: Math.max(x + width, area.x + area.width) - left, height: Math.max(y + height, area.y + area.height) - top })
}
function moveBubble(x, y) {
  const pane = stage.value, { place, width, height } = bubble.value
  const to = keepInView({ x, y }, { width, height }, { left: pane.scrollLeft, top: pane.scrollTop, width: pane.clientWidth, height: pane.clientHeight })
  dragged.value = { x: (to.x - place.x) / layout.value.scale, y: (to.y - place.y) / layout.value.scale }
}
let grip = null
function startDrag(event) {
  // The handle is where a writing hand rests, so a touch while writing is not a drag.
  if (grip || event.button !== 0 || (event.pointerType === 'touch' && writing.value)) return
  event.currentTarget.setPointerCapture(event.pointerId)
  grip = { id: event.pointerId, x: bubble.value.x - event.clientX, y: bubble.value.y - event.clientY }
}
function drag(event) {
  if (grip?.id === event.pointerId && bubble.value) moveBubble(event.clientX + grip.x, event.clientY + grip.y)
}
function endDrag(event) { if (grip?.id === event.pointerId) grip = null }
const nudges = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }
function nudge(event) {
  const by = nudges[event.key]
  if (!by) return
  event.preventDefault()
  moveBubble(bubble.value.x + by[0], bubble.value.y + by[1])
}
// Moving between selections without the list.
const activeNumber = computed(() => captures.value.indexOf(active.value) + 1)
function step(by) {
  const mark = captures.value[activeNumber.value ? activeNumber.value - 1 + by : 0]
  if (mark) showSelection(mark)
}
// Tapping the page closes the bubble, but a palm lifted while writing does not.
function leaveBubble(event) {
  // The path was fixed when tapped; a button such as Show answer has already been replaced by now.
  const inside = event.composedPath().some(part => part.matches?.('.bubble, .cover'))
  if (!writing.value && !inside) bubbleFor.value = null
}
watch(covered, now => {
  bubbleFor.value = null
  if (now && inBubble.value) panelOpen.value = false
})
// The engine for handwriting, remembered in this browser.
const INK_ENGINE = 'pdf-annotator-handwriting-ocr'
let remembered
try { remembered = localStorage.getItem(INK_ENGINE) } catch { /* Storage can be blocked. */ }
const inkEngine = ref(engineName(remembered) ? remembered : bestForInk)
// Load early so the first check is quick. A failure is reported when checking.
function prepareInk() { loadEngine(inkEngine.value).then(engine => engine.prepare()).catch(() => {}) }
// Handwriting is checked by itself once the pen has rested for a moment.
const PAUSE = 600, waiting = new Map()
let lastCheck = Promise.resolve()
function checkSoon(mark) {
  stopWaiting(mark)
  if (!mark.ink.length || !mark.capture.text) return
  const timer = setTimeout(() => {
    // One at a time, so a slow engine never builds up a queue of outdated readings.
    lastCheck = lastCheck.then(() => {
      // More writing, or pressing Check, replaces this one.
      if (disposed || waiting.get(mark) !== timer) return
      waiting.delete(mark)
      if (!mark.check && !mark.known) return checkInk(mark)
    })
  }, PAUSE)
  waiting.set(mark, timer)
}
function stopWaiting(mark) {
  clearTimeout(waiting.get(mark))
  waiting.delete(mark)
}
function resetCheck(mark) {
  stopWaiting(mark)
  mark.check = null
  mark.revealed = false
  mark.known = false
}
function chooseInkOcr(mark, event) {
  openMenu('ocr', event, { title: 'Read handwriting with', used: inkEngine.value, note: 'selected', choose: id => {
    inkEngine.value = id
    try { localStorage.setItem(INK_ENGINE, id) } catch { /* Used until the page closes. */ }
    if (mark.ink.length && mark.capture.text && !mark.known) checkInk(mark)
    else prepareInk()
  } })
}
async function checkInk(mark, engine = inkEngine.value) {
  mark.check = { status: `Reading with ${engineName(engine)}…`, busy: true }
  // Changing the ink replaces mark.check, which discards this result.
  const check = mark.check
  try {
    const { text, correct } = await readInk(mark.ink, padWidth(size(mark)), mark.capture.text, engine, (part, stage) => { check.status = `${stage}… ${Math.round(part * 100)}%` }, () => mark.check === check)
    if (mark.check !== check) return
    mark.known = correct
    check.status = correct ? '' : text ? `Read as “${text}”` : 'Not readable yet. Write larger.'
  } catch (problem) {
    console.error(problem)
    if (engine !== basic && mark.check === check) {
      // Keep to Basic, or every pause would fail again.
      inkEngine.value = basic
      error.value = `${engineName(engine)} could not start, so Basic is used now. (${problem?.message || problem})`
      return checkInk(mark, basic)
    }
    check.status = 'Check failed. Try again.'
  }
  check.busy = false
}
function undoInk(mark) {
  mark.ink.pop()
  resetCheck(mark)
  checkSoon(mark)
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
// The learner can overrule a misreading of their handwriting.
function isCorrect(mark) { return handwriting.value ? !!mark.known : matches(mark.answer || '', mark.capture.text) }
function size(mark) {
  const { width, height } = box(mark.points)
  return { width, height }
}
function area(mark) {
  const { width, height } = box(mark.points)
  return width * height
}
function coverStyle(mark, points = mark.points) {
  const { x, y, width, height } = box(points), sheetSize = sizes.value[mark.page - 1]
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
function copyText(event, result) {
  // The Clipboard API is unavailable on plain HTTP, so copy the selected field.
  event.currentTarget.closest('li').querySelector('textarea').select()
  result.copied = document.execCommand('copy')
}

async function download() {
  busy.value = true
  error.value = ''
  try {
    const source = pdf.value
    const { bytes, asPictures } = await editPdf(shelf.get(current.value.id).bytes, source, async (output, asPictures) => {
      const views = new Map()
      for (const mark of marks.value) {
        if (!views.has(mark.page)) views.set(mark.page, (await source.getPage(mark.page)).getViewport({ scale: 1 }))
        const view = views.get(mark.page), unit = asPictures ? 1 : view.userUnit
        const target = output.getPage(mark.page - 1)
        const place = ([x,y]) => asPictures ? [x, view.height - y] : view.convertToPdfPoint(x,y)
        const points = mark.points.map(place)
        if (mark.mode === 'Highlight') {
          target.drawRectangle({ ...box(points), color: rgb(1,.82,0), opacity: .35 })
        } else if (mark.mode === 'Rectangle') {
          for (const corners of stretches(mark)) target.drawRectangle({ ...box(corners.map(place)), borderColor: pdfColour(mark.colour), borderWidth: (props.words ? 1.2 : 2) / unit })
        } else {
          for (let i = 1; i < points.length; i++) {
            const [x,y] = points[i-1], [a,b] = points[i]
            target.drawLine({ start: {x,y}, end: {x:a,y:b}, thickness: 2 / unit, color: rgb(.12,.25,.55) })
          }
        }
      }
    })
    if (asPictures) notify('Exported as pictures, because this PDF cannot be edited')
    saveFile(new Blob([bytes], { type: 'application/pdf' }), name.value.replace(/\.pdf$/i, '') + '-annotated.pdf')
  } catch (problem) {
    console.error(problem)
    error.value = `Could not export this PDF. Your marks are still here. (${problem?.message || problem})`
  }
  finally { busy.value = false }
}
onBeforeUnmount(() => {
  disposed = true
  documentTask?.destroy()
  leaveApp()
})

// The view fills the window and only its panes scroll.
const root = ref(null), stage = ref(null), stageWidth = ref(0)
const zoom = ref('auto'), zooms = [50, 75, 100, 125, 150, 200, 300]
const margin = 16
const layout = computed(() => {
  const widest = Math.max(1, ...sizes.value.map(size => size.width)), space = Math.max(200, stageWidth.value - margin * 2)
  const wide = zoom.value === 'fit' ? space : zoom.value === 'auto' ? Math.min(864, space) : widest * 96 / 72 * zoom.value / 100
  const scale = wide / widest, tops = []
  let height = 8
  for (const size of sizes.value) {
    tops.push(height)
    height += size.height * scale + margin
  }
  return { scale, tops, height: height + margin, width: Math.max(stageWidth.value, wide + margin * 2) }
})
const percent = computed(() => Math.round(layout.value.scale * 75))
// First and last page worth drawing: those on screen and just beyond it.
const near = ref([1, 0])
const nearPages = computed(() => Array.from({ length: near.value[1] - near.value[0] + 1 }, (_, i) => near.value[0] + i).filter(n => sizes.value[n - 1]))
let centre
function look() {
  const pane = stage.value, { tops, scale } = layout.value
  if (!pane || !tops.length) return
  const from = pane.scrollTop, to = from + pane.clientHeight, middle = (from + to) / 2
  const shown = i => Math.min(to, tops[i] + sizes.value[i].height * scale) - Math.max(from, tops[i])
  let first = 0, last = 0, best = Math.min(page.value, tops.length) - 1, at = 0
  tops.forEach((top, i) => {
    if (top + sizes.value[i].height * scale < from - 600) first = Math.min(i + 1, tops.length - 1)
    if (top <= to + 600) last = i
    if (top <= middle) at = i
    if (shown(i) > shown(best) + 1) best = i
  })
  if (near.value[0] !== first + 1 || near.value[1] !== last + 1) near.value = [first + 1, last + 1]
  page.value = best + 1
  centre = { page: at, y: (middle - tops[at]) / scale, x: (pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth }
}
function goTo(number, y = 0) {
  page.value = number
  stage.value.scrollTo({ top: Math.max(0, layout.value.tops[number - 1] + y * layout.value.scale - 8), behavior: 'instant' })
  look()
}
async function goToDestination(dest) {
  try {
    const doc = pdf.value, target = typeof dest === 'string' ? await doc.getDestination(dest) : dest
    const index = typeof target[0] === 'number' ? target[0] : await doc.getPageIndex(target[0])
    const top = target[1]?.name === 'XYZ' ? target[3] : target[1]?.name === 'FitH' ? target[2] : null
    const view = (await doc.getPage(index + 1)).getViewport({ scale: 1 })
    if (doc !== pdf.value) return
    goTo(index + 1, typeof top === 'number' ? Math.max(0, Math.min(view.height, view.convertToViewportPoint(0, top)[1])) : 0)
  } catch { error.value = 'This entry does not lead to a page.' }
}
watch(nearPages, pages => pages.forEach(number => findWords(number)))
// Keep the same spot in the middle when zooming or when a side bar opens.
watch(() => layout.value.scale, scale => {
  const pane = stage.value
  if (!centre || layout.value.tops[centre.page] === undefined) return
  pane.scrollTop = layout.value.tops[centre.page] + centre.y * scale - pane.clientHeight / 2
  pane.scrollLeft = centre.x * pane.scrollWidth - pane.clientWidth / 2
  look()
}, { flush: 'post' })
function pageStyle(number) {
  const { tops, scale, width } = layout.value, size = sizes.value[number - 1]
  return { top: tops[number - 1] + 'px', left: (width - size.width * scale) / 2 + 'px', width: size.width * scale + 'px', height: size.height * scale + 'px' }
}
function stepZoom(up) {
  zoom.value = (up ? zooms.find(z => z > percent.value) : zooms.findLast(z => z < percent.value)) ?? percent.value
}
function goToPage(event) {
  const number = Math.round(Number(event.target.value))
  if (number >= 1 && number <= count.value && number !== page.value) goTo(number)
  else event.target.value = page.value
}
const still = ref(false)
const drawing = computed(() => !covered.value && mode.value !== 'Select words')
// With an Apple Pencil in use, fingers can still scroll the page while a drawing tool is on.
const fingersScroll = computed(() => apple && penSeen.value)
function holdStill(event) {
  if (drawing.value && (!fingersScroll.value || writing.value || [...event.touches].some(touch => touch.touchType === 'stylus'))) event.preventDefault()
}

const menu = ref(null)
function openMenu(name, event, details = {}) {
  const { left, bottom } = event.currentTarget.getBoundingClientRect()
  const height = name === 'ocr' ? 80 + engines.length * 105 : 0
  menu.value = { name, ...details, style: { left: Math.max(8, Math.min(left, innerWidth - 300)) + 'px', top: Math.max(8, Math.min(bottom + 10, innerHeight - height)) + 'px' } }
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
  resizeObserver = new ResizeObserver(([entry]) => { stageWidth.value = Math.floor(entry.contentRect.width); nextTick(look) })
  resizeObserver.observe(stage.value)
  document.addEventListener('fullscreenchange', readFullscreen)
  document.addEventListener('webkitfullscreenchange', readFullscreen)
  readFullscreen()
  addEventListener('beforeunload', warnUnsaved)
  document.addEventListener('visibilitychange', saveWhenHidden)
  for (const type of ['pointerdown', 'pointermove']) addEventListener(type, noteTouch, { capture: true, passive: true })
  restoring = restore()
})
function leaveApp() {
  html.classList.remove('annotator-open')
  viewportTag.content = viewportContent
  resizeObserver?.disconnect()
  bubbleObserver.disconnect()
  removeEventListener('beforeunload', warnUnsaved)
  document.removeEventListener('visibilitychange', saveWhenHidden)
  for (const type of ['pointerdown', 'pointermove']) removeEventListener(type, noteTouch, { capture: true })
  clearTimeout(saveTimer)
  document.removeEventListener('fullscreenchange', readFullscreen)
  document.removeEventListener('webkitfullscreenchange', readFullscreen)
  if (fullscreen.value) toggleFullscreen()
}
</script>

<template>
  <main ref="root" class="annotator" :class="{ still: still || writing, 'apple-fullscreen': apple && fullscreen }"
    @gesturestart.prevent @focusout="settle" @keydown.esc="menu ? menu = null : connecting ? connecting = false : bubbleFor = null">
    <h1 class="hidden">PDF annotator<template v-if="words"> 2</template></h1>
    <input ref="input" hidden type="file" accept=".pdf,.zip,application/pdf,application/zip" multiple @change="addFiles">
    <input ref="backupInput" hidden type="file" accept=".zip,application/zip" aria-label="Backup file" @change="chooseBackup">

    <div class="toolbar" role="toolbar" aria-label="PDF tools">
      <button :title="libraryOpen ? 'Hide PDFs and contents' : 'PDFs and contents'" aria-label="PDFs and contents" :aria-expanded="libraryOpen" aria-controls="library" @click="libraryOpen = !libraryOpen"><ToolIcon name="library"/></button>
      <fieldset :disabled="!count || busy">
        <button :title="panelOpen ? 'Hide list' : 'Show list'" :aria-label="(panelOpen ? 'Hide' : 'Show') + ' list (' + captures.length + ')'" :aria-expanded="panelOpen" aria-controls="selections" @click="panelOpen = !panelOpen"><ToolIcon name="list"/></button>
        <button :title="unsaved ? 'Save now' : 'Everything is saved in this browser'" aria-label="Save all" @click="save"><ToolIcon name="save"/><em v-if="unsaved" title="Not saved yet"></em></button>
        <i></i>
        <button class="wide" title="Previous page" aria-label="Previous" :disabled="page === 1" @click="goTo(page-1)"><ToolIcon name="previous"/></button>
        <input class="page-number" type="text" inputmode="numeric" aria-label="Page" :value="page" @change="goToPage" @keydown.enter="$event.target.blur()">
        <span class="page-count">/ {{ count || '–' }}</span>
        <button class="wide" title="Next page" aria-label="Next" :disabled="page === count" @click="goTo(page+1)"><ToolIcon name="next"/></button>
        <i></i>
        <button class="wide" title="Zoom out" aria-label="Zoom out" :disabled="percent <= zooms[0]" @click="stepZoom(false)"><ToolIcon name="minus"/></button>
        <select aria-label="Zoom" :value="percent" @change="zoom = Number($event.target.value)">
          <option v-if="!zooms.includes(percent)" :value="percent">{{ percent }}%</option>
          <option v-for="z in zooms" :key="z" :value="z">{{ z }}%</option>
        </select>
        <button class="wide" title="Zoom in" aria-label="Zoom in" :disabled="percent >= zooms.at(-1)" @click="stepZoom(true)"><ToolIcon name="plus"/></button>
        <button class="fit-width" title="Fit width" aria-label="Fit width" :aria-pressed="zoom === 'fit'" @click="zoom = zoom === 'fit' ? 'auto' : 'fit'"><ToolIcon name="fit"/></button>
        <i></i>
        <template v-if="!covered">
          <template v-if="words">
            <button class="labelled" :class="{ choices: pageWords?.scanned }" :title="pageWords?.scanned ? 'Read this page again: choose how' : 'Read this page (OCR)'" aria-label="OCR this page" :aria-haspopup="pageWords?.scanned ? 'true' : null" :aria-expanded="pageWords?.scanned ? menu?.name === 'ocr' : null" :disabled="!!pageWords?.busy" @click="pressOcr"><ToolIcon name="scan"/><span class="label">OCR</span></button>
            <button :title="showWords ? 'Hide word boxes' : 'Show word boxes'" aria-label="Word boxes" :aria-pressed="showWords" @click="showWords = !showWords"><ToolIcon name="boxes"/></button>
            <i></i>
          </template>
          <template v-for="tool in tools" :key="tool">
            <button :title="tool" :aria-label="tool" :aria-pressed="mode === tool" @click="chooseTool(tool)">
              <ToolIcon :name="icons[tool]"/>
              <b :style="{ background: tool === boxTool ? colour : tool === 'Highlight' ? '#ffd84d' : '#4a7be0' }"></b>
            </button>
            <button v-if="tool === boxTool" class="chevron" title="Outline colour" aria-label="Outline colour" :aria-expanded="menu?.name === 'colour'" @click="openMenu('colour', $event)"><ToolIcon name="down"/></button>
            <button v-if="tool === boxTool" class="labelled" :title="connecting ? 'Stop connecting' : words ? 'Connect words into one phrase' : 'Connect rectangles into one phrase'" aria-label="Connect" :aria-pressed="connecting" @click="toggleConnecting"><ToolIcon name="link"/><span class="label">Connect</span></button>
          </template>
        </template>
        <template v-else>
          <button v-for="[choice, icon] in [['Type', 'type'], ['Handwrite', 'pen']]" :key="choice" class="labelled" :title="choice" :aria-pressed="answerMode === choice" @click="chooseAnswerMode(choice)"><ToolIcon :name="icon"/><span class="label">{{ choice }}</span></button>
          <template v-if="handwriting">
            <i></i>
            <button v-for="[place, icon] in inkPlaces" :key="place" class="labelled" :title="place === 'Bubble' ? 'Write in a bubble next to the selection' : 'Write in the side bar'" :aria-label="place" :aria-pressed="inkPlace === place" @click="chooseInkPlace(place)"><ToolIcon :name="icon"/><span class="label">{{ place }}</span></button>
            <i></i>
          </template>
          <button title="Clear answers" aria-label="Clear answers" @click="clearAnswers"><ToolIcon name="clear"/></button>
        </template>
        <i></i>
        <button class="labelled" :title="covered ? 'Show the text' : 'Hide the text'" :disabled="!captures.length" :aria-pressed="covered" @click="covered = !covered"><ToolIcon :name="covered ? 'show' : 'hide'"/><span class="label">{{ covered ? 'Show' : 'Hide' }}</span><span class="hidden"> {{ words ? 'selection' : 'rectangles' }}</span></button>
        <span v-if="covered" class="score" role="status" :aria-label="correct + ' of ' + captures.length + ' correct'">{{ correct }} / {{ captures.length }} ✓</span>
        <template v-else>
          <button title="Undo" aria-label="Undo" :disabled="!marks.length && !steps.length" @click="undo"><ToolIcon name="undo"/></button>
          <button title="Redo" aria-label="Redo" :disabled="!redoStack.length" @click="marks.push(redoStack.pop())"><ToolIcon name="redo"/></button>
        </template>
        <i></i>
        <button :title="still ? 'Allow scrolling' : 'Lock scrolling'" aria-label="Lock scrolling" :aria-pressed="still" @click="still = !still"><ToolIcon :name="still ? 'lock' : 'unlock'"/></button>
      </fieldset>
      <button v-if="canFullscreen" :title="fullscreen ? 'Exit full screen' : 'Full screen'" :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'" @click="toggleFullscreen"><ToolIcon :name="fullscreen ? 'shrink' : 'expand'"/></button>
      <button :title="backupDue ? 'More (backup suggested)' : 'More'" aria-label="More" :aria-expanded="menu?.name === 'more'" @click="openMenu('more', $event)"><ToolIcon name="more"/><em v-if="backupDue"></em></button>
    </div>

    <template v-if="menu">
      <div class="backdrop" @click="menu = null"></div>
      <div v-if="menu.name === 'colour'" class="menu colours" :style="menu.style" role="group" aria-label="Outline colour">
        <button v-for="[label, hex] in colours" :key="hex" class="swatch" :style="{ background: hex }" :aria-label="label" :title="label" :aria-pressed="colour === hex" @click="colour = hex; chooseTool(boxTool); menu = null"></button>
        <label>Custom <input v-model="colour" type="color"></label>
      </div>
      <div v-else-if="menu.name === 'ocr'" class="menu engines" :style="menu.style" role="group" :aria-label="menu.title">
        <strong>{{ menu.title }}</strong>
        <button v-for="engine in engines" :key="engine.id" :aria-pressed="menu.used === engine.id" @click="menu.choose(engine.id); menu = null">
          <span>{{ engine.name }}<em v-if="menu.used === engine.id"> · {{ menu.note || 'used last' }}</em><small>{{ engine.detail }}</small></span>
        </button>
      </div>
      <nav v-else class="menu" :style="menu.style" aria-label="More">
        <strong v-if="name">{{ name }}</strong>
        <button v-if="count" :disabled="busy" @click="menu = null; download()"><ToolIcon name="download"/>Download annotated PDF</button>
        <button v-if="count" class="backup" :disabled="busy" @click="menu = null; backUp(current)"><ToolIcon name="download"/><span>Download PDF + annotations<small>ZIP file; open it here to continue</small></span></button>
        <button v-if="documents.length" class="backup" :disabled="busy" @click="menu = null; backUp()"><ToolIcon name="save"/><span>Back up everything<small :class="{ due: backupDue }">{{ lastBackup ? 'Last backup: ' + dateOf(lastBackup) : 'No backup yet' }}</small></span></button>
        <button :disabled="busy" @click="menu = null; backupInput.click()"><ToolIcon name="undo"/>Restore a backup</button>
        <RouterLink v-if="words" to="/ideas/pdf-annotator">Draw rectangles instead</RouterLink>
        <RouterLink v-else to="/ideas/pdf-annotator-v2">Click words instead (version 2)</RouterLink>
        <RouterLink to="/private-booking-management">Booking management</RouterLink>
      </nav>
    </template>

    <div class="workspace">
      <PdfLibrary v-if="libraryOpen" :documents="documents" :current="current?.id" :pdf="pdf" :sizes="sizes" :page="page" :busy="busy"
        @add="pick()" @insert="pick" @open="item => openDocument(item)" @remove="removeDocument" @go="number => goTo(number)" @go-to="goToDestination"/>
      <section v-if="count && panelOpen" id="selections" class="captures" aria-label="Selections">
        <h2>Selections</h2>
        <div ref="panel" class="cards">
          <p v-if="!captures.length">{{ words ? 'Tap a word on the page to select it. Tap it again to deselect it. To practise a phrase as one, press Connect and tap its words.' : 'Draw a rectangle on the page to add it here. To practise a phrase as one, press Connect and draw around its parts.' }}</p>
          <ol>
            <li v-for="(mark, i) in captures" :key="i" :class="{ active: mark === active }" :style="{ borderLeftColor: mark.colour }" @click="openCard(mark)">
              <button class="selection" :aria-current="mark === active" title="Go to this rectangle" @click.stop="showSelection(mark)">
                <small>{{ i + 1 }} · Page {{ mark.page }}<template v-if="mark.parts"> · {{ mark.parts.length }} connected</template></small>
                <span v-if="!covered">{{ mark.capture.text || mark.capture.status || 'No text' }}</span>
              </button>
              <button class="delete" title="Delete selection" :aria-label="'Delete selection ' + (i + 1)" @click.stop="deleteSelection(mark)"><ToolIcon name="clear"/></button>
              <div v-if="covered" class="selection-details">
                <InkPad v-if="handwriting" class="list-pad" :shape="padShape(mark.capture.text)" :strokes="mark.ink" v-bind="size(mark)" :idle="mark !== active" :aria-label="'Handwriting for selection ' + (i + 1)" @start="answerInList(mark)" @change="resetCheck(mark)" @end="checkSoon(mark)" @tap="openCard(mark)" @click.stop/>
                <textarea v-else v-model="mark.answer" class="list-answer" :aria-label="'Type selection ' + (i + 1)" placeholder="Type your answer"
                  autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :rows="words ? 1 : 2" @keydown.enter="words && $event.preventDefault()" @focus="answerInList(mark)"></textarea>
                <InkActions v-if="handwriting" :mark="mark" :label="coveredLabel(mark)" :correct="isCorrect(mark)" :engine="engineName(inkEngine)"
                  @undo="undoInk(mark)" @clear="clearInk(mark)" @ocr="chooseInkOcr(mark, $event)" @check="checkInk(mark)"/>
                <p v-else class="result" :class="{ right: isCorrect(mark) }" role="status">{{ coveredLabel(mark) }}</p>
              </div>
              <div v-else-if="mark === active" class="selection-details">
                <img v-if="mark.capture.image" :src="mark.capture.image" :alt="'Screenshot of selection ' + (i + 1)">
                <template v-for="(part, k) in mark.parts" :key="k"><img v-if="part.image" :src="part.image" :alt="'Screenshot of part ' + (k + 1) + ' of selection ' + (i + 1)"></template>
                <p v-if="mark.capture.text && mark.capture.status" role="status">{{ mark.capture.status }}</p>
                <textarea v-model="mark.capture.text" :aria-label="'Text in selection ' + (i + 1)" placeholder="Type the text here" rows="3" @input="editText(mark)"></textarea>
                <div class="capture-actions">
                  <button v-if="mark.capture.text" @click="copyText($event, mark.capture)">{{ mark.capture.copied ? 'Copied' : 'Copy text' }}</button>
                  <button v-if="mark.capture.image && (mark.capture.engine || !mark.capture.text)" aria-label="Read this picture again" :disabled="mark.capture.busy" @click="chooseCaptureOcr(mark, $event)">Read again…</button>
                  <button v-if="partner(mark)" class="connect" @click.stop="connectWith(mark, partner(mark))"><ToolIcon name="link"/>Connect with “{{ short(partner(mark).capture.text) || 'selection ' + (captures.indexOf(partner(mark)) + 1) }}”</button>
                  <button v-if="mark.parts" @click.stop="swap([mark], separate(mark), 'Separated')">Separate</button>
                  <a v-if="mark.capture.image" :href="mark.capture.image" :download="name.replace(/\.pdf$/i, '') + '-selection-' + (i + 1) + '.png'">Save screenshot</a>
                </div>
              </div>
            </li>
          </ol>
        </div>
        <footer v-if="words && pageWords && !pageWords.busy && !covered">
          <span role="status">Page {{ page }}: {{ pageWords.status }}</span>
        </footer>
      </section>

      <div ref="stage" class="stage" @scroll.passive="look">
        <section v-if="!count" class="welcome">
          <h2>PDF annotator<template v-if="words"> 2</template></h2>
          <p v-if="words">Tap the words you want to practise, hide them, then type or handwrite them back.</p>
          <p v-else>Highlight, draw and add rectangles, then cover them and write the text back.</p>
          <button :disabled="busy" @click="pick()">Choose a PDF</button>
          <p><small>Your file stays in this browser tab.</small></p>
        </section>
        <div v-if="count" class="pages" :style="{ width: layout.width + 'px', height: layout.height + 'px' }" @click="leaveBubble">
          <div v-for="n in nearPages" :key="current.id + ':' + n" class="sheet" :style="pageStyle(n)" :data-page="n">
            <PdfPage :pdf="pdf" :number="n" :longest="2600"/>
            <svg :class="{ locked: !drawing, fingers: fingersScroll }" :viewBox="'0 0 ' + sizes[n - 1].width + ' ' + sizes[n - 1].height" preserveAspectRatio="none"
              :aria-label="'Draw on page ' + n" @pointerdown="begin($event, n)" @pointermove="move" @pointerup="finish" @pointercancel="finish" @touchstart="holdStill" @touchmove="holdStill">
              <template v-for="(mark,i) in marksOn(n)" :key="i">
                <rect v-if="mark.mode === 'Highlight'" v-bind="box(mark.points)" fill="#ffd100" opacity=".35"/>
                <template v-else-if="mark.mode === 'Rectangle'">
                <rect v-for="(points, k) in stretches(mark)" :key="k" v-bind="box(points)" :class="{ 'active-rectangle': mark === active }" :visibility="covered && mark.capture ? 'hidden' : 'visible'" :fill="words || (mark === active && panelOpen) ? mark.colour : 'none'" :fill-opacity="words ? .25 : .15" :stroke="mark.colour" :stroke-width="words ? 1.2 : 2"/>
                <!-- Shows which boxes belong together when the phrase is not in one piece. -->
                <polyline v-if="mark.parts && !covered" class="connection" :points="stretches(mark).map(points => { const { x, y, width, height } = box(points); return (x + width / 2) + ',' + (y + height) }).join(' ')" fill="none" :stroke="mark.colour"/>
                </template>
                <polyline v-else :points="mark.points.map(p => p.join(',')).join(' ')" fill="none" stroke="#1f408c" stroke-width="2"/>
              </template>
              <g v-if="words && showWords && mode === boxTool && !covered">
                <rect v-for="(word, i) in found[n]?.items" :key="i" class="word" v-bind="word.box" rx="1.5" tabindex="0" role="button"
                  :aria-label="word.text" :aria-pressed="selectedWords.has(n + ':' + i)" @click="toggleWord(n, word, i)" @keydown.enter.space.prevent="toggleWord(n, word, i)"/>
              </g>
            </svg>
            <template v-if="covered">
              <div v-for="mark in coversOn(n)" :key="captures.indexOf(mark)" class="cover" :class="{ word: words, correct: isCorrect(mark), 'active-cover': mark === active }" :style="coverStyle(mark)">
                <button v-if="inBubble" class="open-bubble" :aria-label="'Write selection ' + (captures.indexOf(mark) + 1)" :aria-expanded="bubble?.mark === mark" @click="openBubble(mark)">
                  <InkPad class="page-pad" :strokes="mark.ink" v-bind="size(mark)" aria-hidden="true"/>
                </button>
                <InkPad v-else-if="handwriting" class="page-pad" :strokes="mark.ink" v-bind="size(mark)" :aria-label="'Your handwriting for selection ' + (captures.indexOf(mark) + 1)" @start="answerOnPage(mark)" @change="resetCheck(mark)" @end="checkSoon(mark)"/>
                <textarea v-else v-model="mark.answer" :aria-label="'Your text for selection ' + (captures.indexOf(mark) + 1)" :title="mark.capture.text ? '' : 'No text was found here to compare with'"
                  autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :rows="words ? 1 : 2" @keydown.enter="words && $event.preventDefault()" @focus="answerOnPage(mark)"></textarea>
                <span v-if="isCorrect(mark)" class="tick" role="img" aria-label="Correct">✓</span>
              </div>
              <!-- The rest of a phrase in several pieces is only hidden; its answer goes in the first piece. -->
              <template v-for="mark in coversOn(n)" :key="captures.indexOf(mark)">
                <button v-for="(points, k) in stretches(mark).slice(1)" :key="k" class="cover rest" :class="{ word: words, correct: isCorrect(mark), 'active-cover': mark === active }" :style="coverStyle(mark, points)" :aria-label="'Rest of selection ' + (captures.indexOf(mark) + 1) + ': answer in its first part'" @click="showSelection(mark)"></button>
              </template>
            </template>
          </div>
          <section v-if="bubble" :key="captures.indexOf(bubble.mark)" ref="bubbleBox" class="bubble" :style="bubble.style" :aria-label="'Write selection ' + (captures.indexOf(bubble.mark) + 1)">
            <InkPad class="bubble-pad" :shape="padShape(bubble.mark.capture.text)" :strokes="bubble.mark.ink" v-bind="size(bubble.mark)" aria-label="Your handwriting" @start="active = bubble.mark" @change="resetCheck(bubble.mark)" @end="checkSoon(bubble.mark)"/>
            <InkActions :mark="bubble.mark" :label="coveredLabel(bubble.mark)" :correct="isCorrect(bubble.mark)" :engine="engineName(inkEngine)"
              @undo="undoInk(bubble.mark)" @clear="clearInk(bubble.mark)" @ocr="chooseInkOcr(bubble.mark, $event)" @check="checkInk(bubble.mark)"/>
            <div class="bubble-tools">
              <StepButtons :at="captures.indexOf(bubble.mark) + 1" :count="captures.length" @step="step"/>
              <button title="Close" aria-label="Close" @click="bubbleFor = null"><ToolIcon name="close"/></button>
            </div>
            <button class="grip" title="Drag to move" aria-label="Move this bubble: drag, or use the arrow keys" @pointerdown="startDrag" @pointermove="drag" @pointerup="endDrag" @pointercancel="endDrag" @touchstart.prevent @keydown="nudge"><ToolIcon name="move"/></button>
          </section>
          <!-- Drawn over the edge of the bubble, so that the two read as one shape. -->
          <svg v-if="bubble?.tail" class="bubble-tail" aria-hidden="true"><polyline :points="bubble.tail.map(p => p.join(',')).join(' ')" :stroke="bubble.mark.colour"/></svg>
        </div>
      </div>

      <StepButtons v-if="covered && !panelOpen && !bubble" class="floating-steps" :at="activeNumber" :count="captures.length" @step="step"/>

      <div v-if="error || notice || busy || connecting || (reading && !covered)" class="toast">
        <p v-if="error" role="alert">{{ error }} <button @click="error = ''">Dismiss</button></p>
        <p v-else-if="busy" role="status">Working…</p>
        <p v-else-if="notice" role="status">{{ notice }} <button v-if="undoInsert" @click="undoInsertion">Undo</button></p>
        <template v-else-if="connecting">
          <p role="status">{{ phraseMark ? `Connecting “${short(phraseMark.capture.text) || '…'}”. ${words ? 'Tap' : 'Draw around'} the next part.` : words ? 'Tap the first word of the phrase.' : 'Draw around the first part of the phrase.' }}</p>
          <button v-if="phraseMark" @click="phrase = active = null">New phrase</button>
          <button @click="connecting = false">Done</button>
        </template>
        <template v-else>
          <span role="status">{{ reading[1].stage || 'Reading page ' + reading[0] }}…</span>
          <!-- Without a value the bar shows activity while the reader loads. -->
          <progress :value="reading[1].progress ?? undefined" max="1" aria-label="Reading the page image"></progress>
          <span v-if="reading[1].progress !== null" aria-hidden="true">{{ Math.round(reading[1].progress * 100) }}%</span>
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
.toolbar em { position: absolute; top: .3rem; right: .3rem; width: .5rem; height: .5rem; border-radius: 50%; background: #ffd84d; }
.toolbar i { width: 1px; height: 1.6rem; margin: 0 .35rem; background: #36363d; }
.toolbar > button:nth-last-child(2) { margin-left: auto; }
.toolbar .page-number, .toolbar select { height: 2.3rem; font-size: 1rem; color: inherit; background: #131316; border: 1px solid #36363d; border-radius: .4rem; }
.page-number { width: 3rem; text-align: center; }
.toolbar select { width: 5.2rem; padding: 0 .3rem; }
.score { min-width: 4.5rem; text-align: center; color: #6fd08c; }

.backdrop { position: fixed; inset: 0; z-index: 2; }
.menu { position: fixed; z-index: 3; display: grid; gap: .6rem; max-width: 17rem; padding: .9rem 1rem; background: #232328; border: 1px solid #3a3a42; border-radius: .7rem; box-shadow: 0 8px 24px #0008; }
.menu button:not(.swatch) { display: flex; align-items: center; gap: .5rem; min-height: 2.4rem; padding: 0; border: 0; background: none; color: inherit; text-align: left; }
.menu strong { overflow-wrap: anywhere; }
.menu button :deep(svg) { flex: none; }
.menu .backup small { display: block; color: #b4b4be; }
.menu .backup .due { color: #ffd84d; }
.menu a, .captures a { color: #9dbcff; }
.menu.engines button { padding: .5rem .7rem; background: #2f2f36; border-radius: .5rem; }
.menu.engines button[aria-pressed=true] { box-shadow: inset 0 0 0 1px #6f95ee; }
.menu.engines em { color: #9dbcff; font-style: normal; }
.menu.engines small { display: block; margin-top: .15rem; color: #b4b4be; }
/* A small corner mark shows that pressing opens a list. */
.choices { position: relative; }
.choices::after { content: ''; position: absolute; right: .3rem; bottom: .3rem; border: .2rem solid; border-color: transparent currentColor currentColor transparent; }
.menu.colours { grid-auto-flow: column; align-items: center; }
.colours label { display: flex; align-items: center; gap: .4rem; }
.colours .swatch { width: 1.9rem; height: 1.9rem; padding: 0; border: 2px solid #232328; border-radius: 50%; box-shadow: 0 0 0 1px #6a6a75; }
.colours .swatch[aria-pressed=true] { box-shadow: 0 0 0 3px #7ea6ff; }
.colours input { width: 2.4rem; height: 1.9rem; padding: 0; cursor: pointer; }

.workspace { position: relative; flex: 1; min-height: 0; display: flex; }
.stage, .cards { overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; touch-action: pan-x pan-y; }
.still .stage, .still .cards { overflow: hidden; }
.stage { flex: 1; min-width: 0; overflow-anchor: none; }
.pages { position: relative; }
.sheet { container-type: inline-size; position: absolute; background: white; color: #163b35; color-scheme: light; box-shadow: 0 2px 16px #000a; }
.welcome { max-width: 26rem; margin: 18vh auto 0; text-align: center; }
.welcome button { padding: .7rem 1.4rem; border: 0; border-radius: .6rem; background: #3d6fe0; color: white; }
.sheet > svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.sheet > svg.fingers { touch-action: pan-x pan-y; }
.sheet > svg.locked { touch-action: pan-x pan-y; cursor: default; }
.word { fill: transparent; stroke: #5b7f9e; stroke-width: .6; cursor: pointer; pointer-events: all; outline: none; }
.word:hover { fill: #1f5fd1; fill-opacity: .15; }
.word:focus-visible { stroke: #28543e; stroke-width: 1.6; }
.cover { position: absolute; background: white; border: 2px solid var(--colour); }
.cover.rest { padding: 0; border-style: dashed; }
.connection { stroke-width: 1; stroke-dasharray: 3 2; opacity: .8; pointer-events: none; }
.cover textarea { display: block; width: 100%; height: 100%; padding: 0 .3em; border: 0; background: none; color: inherit; resize: none; line-height: 1.3; font-size: max(11px, var(--writing)); }
.cover.word { border-width: 1px; }
.cover.word textarea { padding: 0 1px; overflow: hidden; white-space: nowrap; line-height: 1.2; font-size: max(9px, var(--writing)); }
.cover.word .tick { top: -.5rem; right: -.5rem; width: .9rem; height: .9rem; font-size: .6rem; }
.cover.active-cover { box-shadow: 0 0 0 3px color-mix(in srgb, var(--colour) 40%, transparent); }
.cover.correct { border-color: #12803c; box-shadow: 0 0 0 1px #12803c; }
.cover.correct.active-cover { box-shadow: 0 0 0 3px #12803c66; }
/* Lines along the edge keep their full thickness. */
.page-pad { height: 100%; overflow: visible; }
.open-bubble { position: absolute; inset: 0; width: 100%; padding: 0; border: 0; background: none; }
.open-bubble .page-pad { position: absolute; inset: 0; pointer-events: none; }
.bubble { --right: #12803c; --button: #eef0f5; --button-edge: #cfd3de; position: absolute; display: grid; gap: .4rem; padding: .6rem; background: white; color: #1d2230; color-scheme: light; border: 2.5px solid var(--colour); border-radius: 1.2rem; box-shadow: 0 8px 28px #0006; }
.bubble-tail { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; fill: white; stroke-width: 2.5; stroke-linejoin: round; }
.bubble-pad { border-radius: .7rem; background: #f4f6fb; }
.bubble :deep(.result) { padding: 0 10.6rem 0 .3rem; }
.bubble :deep(.ink-actions) { margin-right: 2.5rem; }
.bubble-tools { position: absolute; right: .4rem; bottom: 3.35rem; display: flex; align-items: center; color: #3c4252; }
.bubble-tools > button, .grip { display: grid; place-items: center; width: 2.4rem; height: 2.2rem; padding: 0; border: 0; background: none; color: #5b6170; }
.grip { position: absolute; right: .3rem; bottom: .45rem; width: 2.7rem; height: 2.9rem; cursor: grab; touch-action: none; }
.grip:active { cursor: grabbing; color: #1d2230; }
.tick { position: absolute; top: -.7rem; right: -.7rem; display: grid; place-items: center; width: 1.3rem; height: 1.3rem; border-radius: 50%; background: #12803c; color: white; font-size: .85rem; line-height: 1; pointer-events: none; }

.captures { flex: none; width: 20rem; display: flex; flex-direction: column; min-height: 0; background: #1c1c20; border: 1px solid #303036; border-left: 0; border-radius: 0 .8rem 0 0; }
.captures h2 { margin: 0; padding: .7rem 1rem .4rem; font-size: 1rem; }
.cards { flex: 1; min-height: 0; padding: .3rem .4rem 1rem .8rem; }
.cards > p { margin: 0 0 .75rem; color: #a9a9b4; }
.captures footer { display: grid; gap: .4rem; padding: .7rem 1rem; font-size: .85rem; color: #a9a9b4; border-top: 1px solid #303036; }
.captures ol { list-style: none; margin: 0; padding: 0; display: grid; gap: .6rem; }
.captures li { background: #26262b; border: 1px solid #36363d; border-left: 5px solid; border-radius: .5rem; overflow: hidden; }
.captures li { position: relative; cursor: pointer; }
/* Safari ignores taps on disabled buttons; let the card take them. */
.cards button:disabled { pointer-events: none; }
.captures li.active { box-shadow: 0 0 0 2px #7ea6ff; }
.captures .selection { display: block; width: 100%; padding: .5rem .75rem; border: 0; background: none; color: inherit; text-align: left; }
.captures .selection { padding-right: 3.2rem; }
.captures .delete { position: absolute; top: 0; right: 0; display: grid; place-items: center; width: 2.75rem; height: 2.75rem; padding: 0; border: 0; background: none; color: #a9a9b4; }
.captures .delete:hover { color: #ff8f85; }
.captures .selection:focus-visible, .captures .delete:focus-visible { outline-offset: -3px; }
.selection small { display: block; color: #a9a9b4; }
.selection span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
.selection-details { display: grid; gap: .5rem; padding: 0 .75rem .75rem; }
.selection-details p { margin: 0; font-size: .9rem; }
.selection-details .result { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.result.right { color: #6fd08c; }
.captures img { max-width: 100%; max-height: 10rem; justify-self: start; background: white; }
.captures textarea { width: 100%; padding: .4rem .5rem; font-size: 1rem; resize: none; color: inherit; background: #131316; border: 1px solid #44444d; border-radius: .35rem; }
.list-pad { border-radius: .35rem; background: white; }
.captures footer button, .capture-actions button { min-height: 2.4rem; padding: .3rem .7rem; color: inherit; background: #34343b; border: 1px solid #4a4a54; border-radius: .4rem; }
.capture-actions .connect { display: flex; align-items: center; gap: .4rem; text-align: left; }
.capture-actions .connect .icon { flex: none; width: 1.1rem; }
.capture-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }

.floating-steps { position: absolute; left: 1.25rem; bottom: 1.25rem; z-index: 1; padding: .2rem .3rem; background: #232328; border: 1px solid #44444d; border-radius: .7rem; box-shadow: 0 8px 24px #0008; }
.toast { position: absolute; left: 50%; bottom: 1.25rem; z-index: 1; transform: translateX(-50%); display: flex; align-items: center; gap: .75rem; max-width: calc(100% - 2rem); padding: .7rem 1.1rem; background: #232328; border: 1px solid #44444d; border-radius: .7rem; box-shadow: 0 8px 24px #0008; }
.toast p { margin: 0; }
.toast button { margin-left: .5rem; }
progress { width: 14rem; min-width: 4rem; height: .75rem; accent-color: #5b8bf5; }

@media (max-width: 80rem) {
  .toolbar i { margin: 0 .05rem; }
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
  .captures, .workspace > .library { width: 17rem; }
}
@media (max-width: 48rem) { .toolbar .fit-width, .page-count { display: none; } }
@media (max-width: 40rem) {
  .workspace { flex-direction: column-reverse; }
  .captures, .workspace > .library { width: 100%; height: 45%; border-radius: .8rem .8rem 0 0; }
}
</style>
