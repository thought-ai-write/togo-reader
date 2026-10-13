# Folio Reader — Netlify edition

Folio Reader 1.10.1 is a responsive, mobile-first reading app for Project Gutenberg HTML editions and PDF documents. It opens *Romance of the Three Kingdoms* (ebook 77416) by default and lets readers import other supported Gutenberg HTML editions by URL or read PDF files in a dedicated PDF workspace.

## What's in this version

- Responsive reader with desktop chapter navigation and mobile controls. The mobile layout uses a non-sticky book-title strip, larger tap targets, a safe-area-aware bottom dock, two-column theme choices, mobile bottom-sheet dialogs, and single-column chapter navigation. Reading controls stay usable at narrow widths and input fields avoid iOS auto-zoom.
- Paper, Sepia, Night, and OLED themes; adjustable font family, font size, line height, reading width, alignment, paragraph spacing, drop caps, and focus mode.
- **Skim & Discover:** HTML books have Outline and Skim views with section headings and opening sentences. PDFs have a Discover panel with built-in outline navigation or a cancellable local scan that infers headings and produces source-page previews. Search provides contextual snippets and a floating previous/next result navigator. Discovery jumps offer a return-to-previous-place control. Skim guides are cached locally per PDF.
- **Research & Study Desk:** select passages in Gutenberg books and save them with notes and section references; PDF highlights and notes are gathered into the same document-scoped workspace. Group items by section, PDF page, or date; filter notes/passages/highlights; copy a citation block; and export the active document’s workspace as Markdown or plain text. Notes are kept locally and bounded to reduce browser-storage pressure.
- Chapter navigation, in-book search, bookmarks, and a local library. The Reading Progress dashboard tracks current position and completion per HTML/PDF book, time spent with the reader visible and focused, per-book reading time, recent sessions, a daily minute goal, a seven-day activity chart, and reading streaks. Progress remains local to this browser/device.
- Imported books are saved in IndexedDB on the same browser/device, so previously fetched books open quickly and remain readable without a network connection. The app shell is also service-worker cached for offline reopening after the first successful visit.
- Long books are inserted in small batches and scroll progress uses indexed anchors, reducing long main-thread tasks on mobile devices. Legacy reader-width preferences are validated, and small-screen reading content is forced to the available viewport width to prevent letter-by-letter wrapping.
- A Netlify Function at `/api/book` that fetches and parses Gutenberg pages server-side. This avoids browser CORS problems without exposing an unrestricted proxy.
- HTTPS and host validation, redirect checks, fetch timeouts, byte limits, safe inline HTML formatting, and script/style filtering.
- **PDF reader:** open a local PDF, paste a direct HTTPS PDF URL, or reopen a locally saved PDF from the library. Supports continuous pages, single-page view, page jumps, fit-width/fit-page/zoom, rotation, fullscreen, outline navigation, text search, bookmarks, and reading-position restoration.
- **PDF Smart Reading and Reflow Text:** layout-aware extraction rebuilds selectable text into an ebook-style flow, detects likely headings and conservatively identifies repeated running headers/footers, checks for likely multi-column and table-like pages, and gives complex pages an explicit original-layout fallback. Ordinary prose flows across original PDF page boundaries. The parser joins a page-ending paragraph to the next page only when the prior text appears unfinished and the following text begins like a continuation; page-source links become small inline references instead of large separators. Paragraphs use restrained first-line indents and adjustable, smaller spacing to make the structure easier to follow. Pages are extracted on demand near the viewport, and cached reflow pages are materialized lazily to keep large files responsive. Extracted text is stored in a separate IndexedDB cache; the text-cache schema is bumped when extraction behavior changes so old extracted layouts are rebuilt safely.
- **Reading profiles:** Quick Read (5 minutes), Deep Reading (25 minutes), Study & Reference (20 minutes), and Night Reading (15 minutes). Applying a profile updates typography and theme settings for HTML and PDF readers; PDF profiles use Smart Reading so complex/scanned pages can fall back to their original layout. The profile also starts a timed session target, tracked while the reader is active.
- **Expanded reader typography:** 17 font presets across book serifs, traditional system serifs, clean sans-serif families, and an accessible letter-spaced option. These are font stacks using installed device fonts to avoid forcing large font downloads; exact face availability varies by platform. Theme, text size, line spacing, width, alignment, and paragraph spacing persist per PDF.
- **PDF annotations:** select text in Smart Reading/Reflow to highlight it or attach a note. Highlights, notes, and page bookmarks are stored locally per document.
- **Optional per-page OCR:** scanned/image-only pages can be processed explicitly one page at a time with the optional Tesseract.js engine. Recognized English text is cached locally for reflow and search. The first OCR operation needs a network connection to retrieve the OCR engine and language data; OCR is not automatically run across an entire document.
- **Mobile PDF performance:** lazy-load the PDF engine on first PDF use, lazily render visible and nearby pages, cap canvas resolution and rendered-page memory, cancel obsolete rendering tasks, and create page placeholders in batches.
- **PDF offline library:** PDFs under 55 MB are stored in IndexedDB where the browser's quota permits. The app caps one open PDF at 80 MB and manages the local PDF library with a 130 MB/12-document policy. The PDF.js engine and worker are cached by the service worker after first use.
- PDF.js is loaded through a same-origin Netlify Function pinned to version 6.4.299. The function only exposes the two known library files; it is not an arbitrary URL proxy. PDF.js is distributed under the Apache-2.0 license.
- No frontend build step or third-party Python dependency is needed. The PDF feature retrieves its rendering engine on first use, so the first PDF open needs an internet connection. After the engine and a PDF have been cached, that PDF can be reopened offline in the same browser/device.


## Reading modes and future roadmap

The implemented reading profiles and progress dashboard are documented alongside the next planned reading modes in [`docs/reading-modes-roadmap.md`](docs/reading-modes-roadmap.md).

## Deploy on Netlify (recommended: connect a Git repository)

1. Extract this ZIP.
2. Create a Git repository containing the **contents of the `gutenberg-reader` folder**. Keep `netlify.toml`, `public/`, and `netlify/functions/` at the repository root.
3. Push the repository to GitHub, GitLab, or another supported Git provider.
4. In Netlify, choose **Add new site / Import an existing project**, then select the repository.
5. Let Netlify read `netlify.toml`. The relevant settings are already configured: publish directory `public`, functions directory `netlify/functions`, the rewrite from `/api/book` to the `book` function, and `/vendor/pdfjs/*` to the pinned PDF.js asset function. No site-specific environment variables are required.
6. Deploy the site. Open its Netlify URL and test by importing the default book, then paste another Gutenberg HTML or supported ebook catalog link.

**Important:** deploy the full repository, not only the `public/` folder. The backend function lives in `netlify/functions/`; a static-only drag-and-drop upload of `public/` would omit the importer.

## Deploy using Netlify CLI

Install Node.js 22 or newer and the Netlify CLI, then run from this project folder:

```bash
npm install -g netlify-cli
netlify login
netlify init
netlify deploy --prod
```

`netlify.toml` already describes the publish and function directories. The first deploy may ask you to link this folder to a Netlify site.

To test the hosted-function setup locally, use:

```bash
netlify dev
```

Netlify Dev serves the static assets and the function rewrite together, normally at `http://localhost:8888`.

## Run locally without Netlify

Python 3.10+ is still supported for a simple local-only preview. From the project folder:

```bash
python server.py
```

Then open <http://127.0.0.1:8000>. On Windows, you can also double-click `start.bat`; on macOS/Linux, run `./start.sh`. This local mode uses `server.py`; the Netlify-hosted site uses the separate Node.js function in `netlify/functions/book.mjs`.

## Tests and checks

```bash
npm test
npm run check
```

The test command runs the local Python parser tests, Gutenberg function tests, PDF.js function tests, PDF-reader integration smoke tests, Reading Progress state/session/profile tests, and Skim & Discover integration tests, and Research & Study Desk integration smoke tests. The checks validate JavaScript syntax and Python compilation. An optional Chromium interaction test for the Study Desk is included at `tests/browser_study_desk_interaction.py`; run it with Python Playwright and Chromium installed. It exercises modal open/close, passage selection handoff, note persistence, color changes, PDF annotation recoloring, and export. These checks do not substitute for testing an actual deployed Netlify URL and opening a real PDF on a phone.

## Import constraints

The Gutenberg importer only fetches HTTPS URLs hosted on `gutenberg.org` or its subdomains. Catalog links are resolved to a supported HTML edition when the catalog page contains one. It does not fetch arbitrary third-party sites or bypass access controls. Requests are size-limited; exceptionally large editions may exceed the single-response limit of the Netlify function and will return an explanatory error.

PDF uploads are read in the browser and are never uploaded to Folio. Remote PDF URLs are fetched directly by the browser and therefore require the remote host to allow CORS. For a CORS-blocked PDF, download the document to your device and open the local file. PDFs above the local import limit, encrypted files without a valid password, or documents whose browser storage quota is exceeded may not be cached for offline use. Reflow/search can use selectable text and optional page-by-page OCR. OCR is initiated only for the pages you choose, requires internet on first use, and can be inaccurate on poor scans.

Reading preferences, progress, recent books, and bookmarks are stored in browser local storage. They are local to that browser/device and are not synced to an account. The book text remains sourced from Project Gutenberg; Folio changes the presentation rather than rewriting the text.

## Study Desk reliability fix (1.10.1)

This release hardens the Research & Study Desk opening path so the panel can open even if the reader bridge fails to change modal state, preserves selected passage metadata during HTML/PDF transitions, and adds explicit Yellow/Green/Blue color selection for saved passages and notes. Existing PDF annotations retain their color and can be recolored while editing their note. The service-worker shell cache has been bumped to v15.
