<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import PdfPage from './PdfPage.vue'
import ToolIcon from './ToolIcon.vue'

const props = defineProps({ documents: Array, current: String, pdf: Object, sizes: Array, page: Number, busy: Boolean })
defineEmits(['add', 'insert', 'open', 'remove', 'go', 'go-to'])
const outline = shallowRef([]), tab = ref('Pages'), loaded = ref(false)

function flatten(items, depth = 0) {
  return items.flatMap(item => [{ title: item.title.trim() || 'Untitled', dest: item.dest, depth }, ...flatten(item.items || [], depth + 1)])
}
watch(() => props.pdf, async pdf => {
  outline.value = []
  loaded.value = false
  if (!pdf) return
  const items = await pdf.getOutline().catch(() => null)
  if (pdf !== props.pdf) return
  outline.value = flatten(items || [])
  loaded.value = true
  tab.value = outline.value.length ? 'Contents' : 'Pages'
}, { immediate: true })
const pages = computed(() => props.pdf ? props.sizes : [])
</script>

<template>
  <section id="library" class="library" aria-label="PDFs and contents">
    <header>
      <h2>PDFs</h2>
      <button :class="{ main: !pdf }" :disabled="busy" @click="$emit('add')">{{ pdf ? 'Open another' : 'Open PDF' }}</button>
    </header>
    <button v-if="pdf" class="insert main" :disabled="busy" @click="$emit('insert', page)"><ToolIcon name="add"/>Insert PDF after page {{ page }}</button>
    <p v-if="documents.length" class="kept">Your work is saved automatically. Open the same PDF to continue.</p>
    <ul class="files">
      <li v-for="item in documents" :key="item.id" :class="{ current: item.id === current }">
        <button class="file" :aria-current="item.id === current" :title="item.name" :disabled="busy" @click="$emit('open', item)">{{ item.name }}<small v-if="item.dirty"> · not saved yet</small></button>
        <button class="remove" :aria-label="'Remove ' + item.name" title="Remove" :disabled="busy" @click="$emit('remove', item)"><ToolIcon name="clear"/></button>
      </li>
    </ul>
    <template v-if="pdf">
      <div class="tabs" role="group" aria-label="View">
        <button v-for="name in ['Contents', 'Pages']" :key="name" :aria-pressed="tab === name" @click="tab = name">{{ name }}</button>
      </div>
      <div class="scroll">
        <template v-if="tab === 'Contents'">
          <p v-if="loaded && !outline.length">This PDF has no table of contents. Use Pages instead.</p>
          <button v-for="(item, i) in outline" :key="i" class="entry" :style="{ paddingLeft: .6 + Math.min(item.depth, 5) * .9 + 'rem' }" :disabled="!item.dest" @click="$emit('go-to', item.dest)">{{ item.title }}</button>
        </template>
        <template v-else>
          <button class="gap" aria-label="Insert PDF before page 1" :disabled="busy" @click="$emit('insert', 0)"><ToolIcon name="add"/>Insert at the start</button>
          <div :key="current" class="thumbs">
            <div v-for="(size, i) in pages" :key="i">
              <button :aria-label="'Go to page ' + (i + 1)" :aria-current="page === i + 1" @click="$emit('go', i + 1)">
                <span :style="{ aspectRatio: size.width + ' / ' + size.height }"><PdfPage :key="pdf.fingerprints[0] + pages.length" :pdf="pdf" :number="i + 1" :longest="320" lazy/></span>{{ i + 1 }}
              </button>
              <button class="gap" :aria-label="'Insert PDF after page ' + (i + 1)" title="Insert PDF here" :disabled="busy" @click="$emit('insert', i + 1)"><ToolIcon name="add"/></button>
            </div>
          </div>
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.library { flex: none; width: 20rem; display: flex; flex-direction: column; min-height: 0; background: #1c1c20; border: 1px solid #303036; border-left: 0; border-radius: 0 .8rem 0 0; }
header { display: flex; align-items: center; justify-content: space-between; padding: .6rem .75rem .4rem 1rem; }
h2 { margin: 0; font-size: 1rem; }
button { cursor: pointer; color: inherit; background: none; border: 0; border-radius: .4rem; }
button:disabled { cursor: default; opacity: .5; }
header button { min-height: 2.4rem; padding: .3rem .7rem; background: #34343b; }
.kept { margin: 0 .75rem .5rem; font-size: .8rem; color: #a9a9b2; }
.insert { display: flex; align-items: center; justify-content: center; gap: .3rem; min-height: 2.6rem; margin: .2rem .75rem .6rem; }
.main { background: #3d6fe0; color: white; }
.gap { display: flex; align-items: center; justify-content: center; gap: .3rem; width: 100%; min-height: 2rem; color: #9dbcff; }
.gap:hover:not(:disabled) { background: #2a2a30; }
.gap .icon { width: 1.1rem; height: 1.1rem; }
.files { flex: none; max-height: 30%; overflow: auto; overscroll-behavior: contain; margin: 0; padding: 0 .5rem .5rem; list-style: none; touch-action: pan-y; }
.files li { display: flex; align-items: center; border-radius: .4rem; }
.files li.current { background: #34343b; }
.file { flex: 1; min-width: 0; min-height: 2.5rem; padding: .4rem .5rem; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file small { color: #ffd84d; }
.remove { flex: none; padding: .4rem; opacity: .6; }
.remove .icon { width: 1.1rem; height: 1.1rem; }
.tabs { display: grid; grid-template-columns: 1fr 1fr; gap: .3rem; padding: .5rem .75rem; border-top: 1px solid #303036; }
.tabs button { min-height: 2.3rem; }
.tabs button[aria-pressed=true] { background: #3b3b44; color: white; }
.scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0 .5rem 1rem; touch-action: pan-y; }
.scroll p { margin: .5rem; color: #a9a9b4; }
.entry { display: block; width: 100%; min-height: 2.4rem; padding: .4rem .6rem; text-align: left; overflow-wrap: anywhere; }
.entry:hover:not(:disabled), .file:hover:not(:disabled) { background: #2a2a30; }
.thumbs { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; padding: .3rem; }
.thumbs button:not(.gap) { width: 100%; padding: .3rem; font-size: .85rem; }
.thumbs span { position: relative; display: block; margin-bottom: .2rem; background: white; }
.thumbs [aria-current=true] { background: #3d6fe0; color: white; }
</style>
