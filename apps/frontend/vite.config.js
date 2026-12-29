import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  build: { rollupOptions: { output: {
    // Nginx has no MIME type for .mjs, so browsers block the PDF worker. Emit it as .js.
    // Tesseract needs its language file to keep its exact name.
    assetFileNames: ({ names: [name = ''] }) => name.endsWith('.mjs') ? 'assets/[name]-[hash].js'
      : name.endsWith('.traineddata.gz') ? 'assets/[hash]/[name][extname]' : 'assets/[name]-[hash][extname]',
  } } },
  server: { port: 5173, strictPort: true, proxy: { '^/(?:bookings|cleaners|cleaning-sessions|listing-metadata|users|database|documents)(?:/|$)': 'http://127.0.0.1:8000', '^/api(?:/|$)': 'http://127.0.0.1:8000' } },
})
