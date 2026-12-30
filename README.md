# learning-experiment

FastAPI + Vue app with two tools:

- `/private-booking-management`: bookings, checkouts, cleaners, listings, CSV
  import, PDF merging and database backups. See [booking management](docs/booking-management.md).
- `/ideas/pdf-annotator`: highlight, draw and add coloured rectangles on a PDF, then download the copy. Each rectangle also captures a screenshot and the text under it, listed in a side panel that links back to the rectangle; scanned pages use English text recognition. You can correct the text or type it yourself when none is found, and delete any selection from the list. Cover the rectangles to type or handwrite their text from memory, on the page or in the side panel; both show the same answer. Handwrite in the side bar, or in a bubble that points to the selection and can be dragged out of the way. With the side bar closed, arrows move between selections. Typing is checked as you go, and handwriting is read in the browser and checked each time you pause; clear, separate letters work best, and you can overrule a misreading. Version 2 at `/ideas/pdf-annotator-v2` boxes every word on the page, so you click the words to hide instead of drawing.
  Press Connect and tap several words (or draw several rectangles) on one page to practise them as one phrase, such as “Mitral Valve” or a Japanese word that was split up: they are hidden, answered, checked and counted together. Selections made earlier can be connected or separated in the list.
  The tool fills the window, with zoom and full screen; scrolling pauses while you write with a pen.
  Scroll through all pages, jump with the contents or page thumbnails, insert other PDFs between pages, and switch between several PDFs. In version 2, pages are read from their image when you press OCR. The first reading uses Tesseract; press OCR again to choose the engine, such as PP-OCRv6 (best with handwriting and decorative text) or docTR. Handwriting uses PP-OCRv6 unless you choose another engine, and your choice is remembered in this browser. All engines run in the browser; add more in `apps/frontend/src/utils/ocr.js`. PDFs, selections, OCR results and answers are saved automatically in this browser only (IndexedDB), and opening the same file again continues where you stopped. They are not copied to other devices, and Safari can delete them after seven days of use without a visit to the site. Back up everything (More menu) downloads one ZIP file with the PDFs and an `annotations.json`; Restore a backup brings them back on any device. Download PDF + annotations does the same for the open PDF only, and Open also accepts these ZIP files.
  Files stay in the browser.

All other addresses open booking management. **The booking pages and API have no
login**; restrict network access if the server is reachable from the internet.

[![Deploy to DigitalOcean Droplet](https://img.shields.io/badge/Deploy-DigitalOcean%20Droplet-0080FF?logo=digitalocean&logoColor=white)](https://github.com/minhduc19/learning-experiment/actions/workflows/ssh-check.yml)

Pushes to `main` deploy to the existing droplet automatically. See
[deployment instructions](docs/droplet-ssh.md).

## Development

Install Node.js 24 LTS and [uv](https://docs.astral.sh/uv/getting-started/installation/), then:

```sh
npm run setup
npm run dev
```

Open http://localhost:5173. API docs are at http://localhost:8000/docs.

Run `npm test` for the backend tests and `npm run build` for a production build.

## Docker

```sh
docker compose up --build -d --wait
```

Open http://localhost:8080. Booking data is kept in the `booking_data` volume;
`docker compose down -v` deletes it.
