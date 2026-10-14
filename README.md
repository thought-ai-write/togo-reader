# Folio Reader — Netlify edition

Folio Reader 1.16.0 is a responsive, mobile-first, installable reading app for Project Gutenberg HTML editions and PDF documents. It opens *Romance of the Three Kingdoms* (ebook 77416) by default and lets readers import other supported Gutenberg HTML editions by URL or read PDF files in a dedicated PDF workspace.

## What's in this version

- **Compact mobile reader and typography controls (1.16.0):** collapses secondary actions into a single feature menu on tablet/mobile, reduces the bottom dock to four actions, adds one-tap reading presets, expands local-first book-style font stacks, and exposes letter spacing, word spacing, and paragraph indentation. The text column now respects configured width on tablet-sized screens.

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
- **Installable PWA:** includes a web app manifest, home-screen icons, standalone display, service-worker app-shell caching, and an install card across desktop, tablet, and mobile. Where browsers expose the native install prompt, Folio launches it after a user click; browsers such as iOS Safari receive platform-specific Add to Home Screen instructions. A site cannot force the browser to install without a user action.
- **Language Learning Mode:** sentence-by-sentence reading, optional line focus, selectable words, copy and dictionary lookup, document/page-referenced vocabulary saved locally, a vocabulary review list, and browser text-to-speech with speech rate/language controls. PDF text is extracted on demand; scanned pages require OCR first.
- **Technical PDF Mode (1.14.0):** layout-aware reconstruction for technical documents, with heuristic column ordering, paragraph/heading structure, code and equation hints, confidence and reasons, source-page comparison on desktop, a mobile-friendly original-page fallback, and conservative fallback for tables/image-based/low-confidence pages. The original PDF remains available as the source of truth. This is not a full semantic table or math OCR engine; complex formulas, figures and tables should be verified against the original.
- **Listen & Follow Along (1.14.0):** shares the existing Language Learning speech engine for Gutenberg and extracted PDF text. Playback supports play/pause, next/previous reading units, speed and voice preferences, active sentence/paragraph highlighting where supported, position persistence, and progress integration. Word-level highlighting uses speech boundary events if a browser supplies them and falls back to sentence-level highlighting otherwise.
- **Reading Queue & Weekly Review (1.14.0):** manually ordered Up Next queue, per-document reading/completed/archived statuses, daily minute or distinct reading-location/page goals, weekly activity metrics, and completion restoration. It uses existing progress/session data rather than a separate time tracker.
- **Portable JSON backup (1.14.0):** validates a versioned backup before import; previews its supported data groups; offers Merge or explicit Replace; merges supported progress, queue, preferences, positions, bookmarks, PDF annotations, workspaces and vocabulary; and rolls back supported localStorage keys if applying the import fails. Cached PDF/book binary files are not included and must be imported again on another device. Backups larger than 15 MB are rejected.
- No frontend build step or third-party Python dependency is needed. The PDF feature retrieves its rendering engine on first use, so the first PDF open needs an internet connection. After the engine and a PDF have been cached, that PDF can be reopened offline in the same browser/device.


## Reading modes and future roadmap

The implemented reading profiles, Technical PDF Mode, Listen & Follow Along, and Reading Queue/Weekly Review are documented in [`docs/reading-modes-roadmap.md`](docs/reading-modes-roadmap.md).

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

The test suite runs Python parser tests and Node tests for the Gutenberg and PDF.js functions, PDF reading/reflow, progress, Skim & Discover, Study Desk, Language Learning/PWA, Technical PDF layout analysis, Listen & Follow Along, reading queue, and backup/restore. `npm run check` validates the JavaScript modules and Python compilation. `npm run test:browser` runs three Chromium interaction suites for the Study Desk, Language Learning/PWA, and the Phase 1.14 Technical PDF/listening/queue/backup workflows. Browser tests are useful integration checks, but still do not replace a final check against your deployed Netlify domain and a representative PDF on your target mobile device.

## Import constraints

The Gutenberg importer only fetches HTTPS URLs hosted on `gutenberg.org` or its subdomains. Catalog links are resolved to a supported HTML edition when the catalog page contains one. It does not fetch arbitrary third-party sites or bypass access controls. Requests are size-limited; exceptionally large editions may exceed the single-response limit of the Netlify function and will return an explanatory error.

PDF uploads are read in the browser and are never uploaded to Folio. Remote PDF URLs are fetched directly by the browser and therefore require the remote host to allow CORS. For a CORS-blocked PDF, download the document to your device and open the local file. PDFs above the local import limit, encrypted files without a valid password, or documents whose browser storage quota is exceeded may not be cached for offline use. Reflow/search can use selectable text and optional page-by-page OCR. OCR is initiated only for the pages you choose, requires internet on first use, and can be inaccurate on poor scans.

Reading preferences, progress, recent books, and bookmarks are stored in browser local storage. They are local to that browser/device and are not synced to an account. The book text remains sourced from Project Gutenberg; Folio changes the presentation rather than rewriting the text.

## Study Desk reliability fix (1.10.1)

This release hardens the Research & Study Desk opening path so the panel can open even if the reader bridge fails to change modal state, preserves selected passage metadata during HTML/PDF transitions, and adds explicit Yellow/Green/Blue color selection for saved passages and notes. Existing PDF annotations retain their color and can be recolored while editing their note. The service-worker shell cache has been bumped to v15.


## Install Folio as an app (PWA)

Folio includes a web app manifest, 192px/512px icons, a service-worker app shell, and a responsive install card. On Chromium browsers, the Install app button calls the native install prompt when the browser makes it available. On iOS/iPadOS and browsers without a programmable install prompt, the same card shows the browser-specific Add to Home Screen / install steps. The browser controls whether native installation is supported; Folio does not force an installation. The prompt can be dismissed for seven days. For proper installation and offline app-shell support, deploy over HTTPS (Netlify provides HTTPS).

## Language Learning Mode

Open Language from the reader toolbar, top actions, mobile dock, or PDF header. Folio prepares sentence-level navigation for Gutenberg books and text-based PDFs, supports optional context/line focus, word copying, a configurable HTTPS dictionary URL template (`{word}` placeholder), local vocabulary review with original source/page references, and browser text-to-speech where supported. Large PDFs are processed page-by-page with progress/cancellation. Scanned pages without selectable text need the existing page-level OCR first. Vocabulary and language preferences stay in the current browser.

## Technical PDF Mode, Listen & Follow Along, and Reading Queue (1.14.0)

**Technical PDF Mode** adds a desktop comparison layout showing reconstructed text alongside the original PDF page. On narrower screens the layout becomes a single-column source-first view with an original-page switch. A local heuristic analyzes extracted text, likely column layout, fragments, tables, images, equation/code hints, and the amount of selectable text. Confidence labels explain uncertainty; low-confidence, empty, and table-like pages prefer the original page. Column ordering uses text geometry and can still be wrong on unusual academic layouts. Complex tables, formula structure, figure placement, and scanned pages are not guaranteed to reconstruct semantically; the original page remains available and is authoritative.

**Listen & Follow Along** reuses the Language Learning speech engine and its device-available voices rather than loading a separate player engine. It supports browser speech synthesis for Gutenberg and extracted PDF text, active-unit highlighting, next/previous unit controls, persisted sentence/page position, and connection to the existing progress tracker. Word synchronization is used only when speech-boundary events are emitted; sentence-level highlighting is the fallback. Autoplay/resume may require a user gesture after a browser interruption, and background playback varies by browser/OS.

**Reading Queue & Weekly Review** uses a local queue with reorder, remove, and per-book reading/completed/archived status. Daily goals can be minute-based through the existing progress tracker or page/location-based through unique document positions reached that day. The weekly view aggregates recorded time, book/section activity where available, goal progress and active books. Historical entries are not backfilled with page data that was never recorded.

**Backup/restore** exports a versioned JSON package of supported reading state and local preferences. Import validates the schema, shows a preview, and allows Merge or explicit Replace. Merge preserves local progress values and combines supported collections such as annotations and bookmarks using identifiers. A recovery snapshot is used when applying changes fails. Cached book and PDF binary files are intentionally omitted; on a new device, import the JSON and then re-import/download the documents. Data remains local to the browser unless you export it yourself.

## Netlify function directory

Only deployable functions belong in `netlify/functions/`. Function tests are stored under `tests/` and import the corresponding handlers by relative path. This avoids Netlify treating test modules such as `book_test.mjs` as deployable serverless functions during server upload/deployment. Run them with `npm test`.


## Install Folio as an app and Language Learning Mode (1.12.0)

Folio is an installable Progressive Web App. Deploy the full repository over HTTPS (Netlify provides HTTPS), open it on a phone, tablet, or desktop, and use the Folio install card. Chrome/Edge browsers that offer `beforeinstallprompt` open the native install dialog after you tap Install. On iOS/iPadOS Safari, use Share → Add to Home Screen; on browsers without a native prompt, the card displays platform-specific steps. Installation requires the user's confirmation and cannot be forced by a website.

Language Learning Mode is available from the Language buttons in the main reader, mobile dock, and PDF reader. Select a sentence or word to focus it, copy a word, open the configured dictionary, save the word with its sentence and source reference, or use browser speech playback. Saved vocabulary and dictionary preferences are local to the current browser.

The function test files `tests/book_test.mjs` and `tests/pdfjs_test.mjs` are deliberately outside `netlify/functions/`: Netlify treats files in that folder as deployable functions. Only runtime handlers belong in `netlify/functions/`.


## Immersive Reader 1.13.0

The Language Learning modal uses a dedicated reader viewport and persistent listening footer on desktop and mobile, so playback controls no longer cover the reading controls. The source link sits beside sentence focus, while voice setup stays collapsed in Immersive mode and opens automatically for listening/practice. A smaller, low-contrast word affordance keeps tappable words discoverable without making every word look like a strong link.

Language Learning now includes a Voice Studio that lists voices supplied by the browser/operating system, favourites, voice profiles, pitch and volume controls, selectable word/sentence/paragraph highlighting, repeat and pause controls, keyboard shortcuts, and a persistent listening position. Browser voices and word-boundary support vary by platform; when word timings are unavailable Folio reports the limitation and retains sentence-level highlighting. No additional external speech provider or API key is required.

Reading experiences: Immersive, Listen & Follow, Study, and Pronunciation Practice. Vocabulary supports due dates and a lightweight spaced-repetition schedule, word pronunciation, and Markdown/CSV/JSON exports. Prepared sentence records are cached in IndexedDB when the cache remains within a conservative size budget; an in-memory fallback is used if storage is unavailable.

To use Voice Studio, open Language, expand **Advanced voice and highlighting** for pitch, volume, highlight style/color, repeat count, sentence pause, auto-scroll and hidden-tab pause settings. The available voice list comes from `speechSynthesis.getVoices()` and may arrive asynchronously. Voices are not guaranteed to be present on every device or available offline.


## Curated reading themes and ambient sound (1.15.1)

- Five unified reading themes: Japanese Washi, Chinese Xuan, Scholar’s Library, Zen Minimal, and Moonlit Ink, including an optional true-black OLED canvas. The same theme palette carries across Gutenberg, PDF reflow, settings, and panels; the original PDF page artwork is preserved. Existing Paper/Sepia/Night/OLED preferences are migrated to the closest new theme. Typography size, line height, and width remain independent settings. CJK font stacks use installed device fonts and do not download font packs.
- **Folio Ambient:** a compact optional background-audio panel with an original synthesized lo-fi loop, volume, loop toggle, and optional narration ducking. Audio does not start automatically and is fetched only when Play is pressed. The small built-in MP3 is cached by the service worker after first requested; it is not downloaded during PWA install.
- Custom tracks accept direct HTTPS audio URLs. Ordinary music-page links (such as video/streaming service pages) are not direct audio sources; remote tracks depend on their host remaining reachable and returning media the browser can play. Saved custom track names and URLs stay in local settings; their audio is not copied into Folio storage.
- The bundled lo-fi loop is an original synthesized composition created for this project, not a commercial music recording. The service worker supports byte-range playback of the bundled loop after caching, for offline reopening on the same device/browser.


### PDF.js production loading resilience (1.15.1)

PDF.js loads lazily from the same-origin Netlify function first, then falls back to version-pinned jsDelivr and unpkg assets if the function response is missing or rejected. The Netlify proxy response is capped at 4 MiB to stay below the platform's buffered base64 response limit; larger assets use the CDN fallback. The service worker caches only the exact pinned PDF.js CDN modules after successful use.
