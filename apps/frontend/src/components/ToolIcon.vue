<script setup>
defineProps({ name: String })
const icons = {
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.500 1.500M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500',
  list: 'M4 5h16v14H4zM10 5v14M6.5 9h1M6.5 12h1',
  open: 'M3 19V6h6l2 2h8v3M3 19l3-8h16l-3 8z',
  download: 'M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  minus: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20M8 10.500h5',
  plus: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20M8 10.500h5M10.5 8v5',
  fit: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  select: 'M6 4l12 8-5.5 1.2L10 19z',
  highlight: 'M9 13l7-9 4 3.5-7 8.500zM9 13l-3 5h5l2-2',
  pen: 'M4 20l1-5L16 4l4 4L9 19z',
  rectangle: 'M5 5h14v14H5z',
  down: 'M7 10l5 5 5-5',
  hide: 'M3 10c5 6 13 6 18 0M6 13l-2 3M10 14.5 9.5 18M14 14.500l.5 3.500M18 13l2 3',
  show: 'M2.5 12c5-8 14-8 19 0-5 8-14 8-19 0zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  type: 'M3 7h18v10H3zM7 10.500h.01M11 10.500h.01M15 10.500h.01M8 14h8',
  undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  clear: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  library: 'M4 5h16v14H4zM9.5 5v14M12.5 9h4.5M12.5 12h4.5M12.5 15h3',
  add: 'M12 5v14M5 12h14',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9.5h8M8 14.5h8M12 9.5v5',
  sidebar: 'M4 5h16v14H4zM12 5v14M6.5 14l3-4',
  bubble: 'M4 5h16v11h-8l-4 4v-4H4z',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  close: 'M7 7l10 10M17 7 7 17',
  boxes: 'M3 7h8v4H3zM14 7h7v4h-7zM3 14h5v4H3zM11 14h10v4H11z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
}
</script>

<template>
  <svg :class="['icon', 'icon-' + name]" viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[name]"/></svg>
</template>

<style scoped>
.icon { display: block; width: 1.4rem; height: 1.4rem; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.icon-more { stroke-width: 3; }
</style>
