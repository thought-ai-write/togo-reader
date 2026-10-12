# Folio Reader — Netlify edition

Folio Reader is a responsive reading interface for Project Gutenberg HTML editions. It opens *Romance of the Three Kingdoms* (ebook 77416) by default and lets readers import other supported Gutenberg HTML editions by URL.

## What's in this version

- Responsive reader with desktop chapter navigation and mobile controls. The mobile layout uses a non-sticky book-title strip, larger tap targets, a safe-area-aware bottom dock, two-column theme choices, mobile bottom-sheet dialogs, and single-column chapter navigation. Reading controls stay usable at narrow widths and input fields avoid iOS auto-zoom.
- Paper, Sepia, Night, and OLED themes; adjustable font family, font size, line height, reading width, alignment, paragraph spacing, drop caps, and focus mode.
- Chapter navigation, in-book search, reading progress, bookmarks, and a local library.
- Imported books are saved in IndexedDB on the same browser/device, so previously fetched books open quickly and remain readable without a network connection. The app shell is also service-worker cached for offline reopening after the first successful visit.
- Long books are inserted in small batches and scroll progress uses indexed anchors, reducing long main-thread tasks on mobile devices. Legacy reader-width preferences are validated, and small-screen reading content is forced to the available viewport width to prevent letter-by-letter wrapping.
- A Netlify Function at `/api/book` that fetches and parses Gutenberg pages server-side. This avoids browser CORS problems without exposing an unrestricted proxy.
- HTTPS and host validation, redirect checks, fetch timeouts, byte limits, safe inline HTML formatting, and script/style filtering.
- No frontend framework, build step, or third-party runtime dependency.

## Deploy on Netlify (recommended: connect a Git repository)

1. Extract this ZIP.
2. Create a Git repository containing the **contents of the `gutenberg-reader` folder**. Keep `netlify.toml`, `public/`, and `netlify/functions/` at the repository root.
3. Push the repository to GitHub, GitLab, or another supported Git provider.
4. In Netlify, choose **Add new site / Import an existing project**, then select the repository.
5. Let Netlify read `netlify.toml`. The relevant settings are already configured: publish directory `public`, functions directory `netlify/functions`, and the rewrite from `/api/book` to the `book` function. No site-specific environment variables are required.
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

The test command runs the legacy local Python parser tests and the Netlify function parser/security tests. The checks validate JavaScript syntax and Python compilation. These automated checks do not substitute for testing an actual deployed Netlify URL.

## Import constraints

The importer only fetches HTTPS URLs hosted on `gutenberg.org` or its subdomains. Catalog links are resolved to a supported HTML edition when the catalog page contains one. It does not fetch arbitrary third-party sites or bypass access controls. Requests are size-limited; exceptionally large editions may exceed the single-response limit of the Netlify function and will return an explanatory error.

Reading preferences, progress, recent books, and bookmarks are stored in browser local storage. They are local to that browser/device and are not synced to an account. The book text remains sourced from Project Gutenberg; Folio changes the presentation rather than rewriting the text.
