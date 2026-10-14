# Folio Reading Modes and Progress — Product Roadmap

## Product principle

Folio should adapt to the reader's available time and reading intent without forcing every document into one presentation. Reading modes are presets for a situation, not permanent categories assigned to the person. They should remain easy to change, always preserve the original document, and never claim that passive time equals attention or comprehension.

## Implemented in this release

### Reading Progress
- Local-only progress records keyed independently for each HTML book and PDF.
- Current position, estimated percent complete, last-read label, time recorded per book, and resume action.
- Daily active-reader time, user-adjustable daily goal, seven-day activity chart, and consecutive days with at least one minute of reading.
- Timed session plans. Time accrues only while the app is visible and focused; it pauses when the page is hidden or a modal is open.
- Data is stored in `localStorage` for the current browser/device; it is not synced between devices.

### Quick Read — 5 minutes
- Compact type and paragraph spacing, focus mode, current book stays in place.
- Intended for a short break, revisiting a saved place, or reading a small section.

### Deep Reading — 25 minutes
- Spacious line-height, softer Sepia palette, focus mode.
- Intended for fiction, essays, and uninterrupted long-form reading.

### Study & Reference — 20 minutes
- Clear sans-serif type, wider text measure, visible navigation.
- PDF starts in Smart Reading so complex pages can retain original layout; notes and highlights remain available.

### Night Reading — 15 minutes
- Night theme, comfortable type size and spacing, focus mode.
- Intended for low-light reading without changing the source document.

## Implemented in 1.9.0 — Skim & Discover
**Goal:** let the reader orient quickly before committing time.
- HTML books provide Outline and Skim views. The skim list uses detected chapter/heading structure plus a clipped opening sentence, and links directly to the source block.
- PDFs provide Discover > Outline and Discover > Skim. Folio uses the embedded PDF outline when present; otherwise, the reader can run a cancellable page-by-page scan that identifies likely headings from text layout or offers reading-range fallbacks.
- PDF skim guides include short opening previews and source-page navigation, and cache locally per document.
- HTML and PDF search present contextual snippets and provide a floating Previous / Next result navigator after a result is selected.
- Discovery jumps retain the original reading position and expose a Return to previous place control.
- All parsing is heuristic and local; scanned PDF pages without extractable text need OCR for meaningful heading and snippet detection.


## Implemented in 1.10.0 — Research & Study Desk
**Goal:** turn reading into document-scoped research without requiring a cloud account.
- Open the workspace from the top bar or active reader toolbar. Each HTML book and PDF has its own key and collection.
- Select a passage in a Gutenberg book to save it with a label/note and its source section; PDF users can send a selected passage to the desk or use the existing PDF highlight/note toolbar.
- Existing PDF highlights and notes appear in the same workspace without being copied into a second data store. PDF items preserve page numbers and selected text offsets, and can open the original passage again.
- Group by heading/section, PDF page, or date; filter notes, passages, or PDF highlights; edit or delete items; copy quotations and citation blocks.
- Export the active document’s workspace as Markdown or plain text. Citation blocks include document title, author when known, section/page, selected quotation, note, and a public HTTPS source URL when available. These are usable source references, not a style-specific scholarly citation generator.
- HTML book notes are indexed to their block/section and return to that source location. PDF annotations stay in the existing PDF state record; separate research notes are stored in `localStorage` under a document-scoped workspace key.
- Local storage is bounded and users are advised to export backups. Data is not synchronized across devices.

## Implemented in 1.14.0 — Technical PDF Mode
**Goal:** make complex PDFs easier to read without hiding uncertainty or losing the source.
- A layout-analysis helper estimates extraction confidence and provides reasons for the score.
- It identifies likely column layouts and hints for captions, equations, code, and table-like content based on PDF.js text extraction.
- Desktop Technical mode provides a split comparison with reconstructed text and an original PDF canvas; on narrow screens it collapses to a source-first single column.
- Low-confidence pages, pages with no selectable text, and table-like layouts favor original-page display. The reader can access the source page directly.
- Multi-column ordering uses text geometry heuristics, not semantic understanding. Equations, complex tables, figure placement, and scanned documents are not promised to reconstruct perfectly. The original PDF remains authoritative.

## Implemented in 1.14.0 — Listen & Follow Along
**Goal:** let a reader listen to a Gutenberg book or selectable PDF text while tracking the same reading position.
- Reuses the existing Language Learning/Voice Studio engine instead of creating a separate TTS system.
- Supports play/pause, previous/next unit, device-provided voices, speed and preferences, active sentence/paragraph highlighting, and a persistent position.
- Word highlighting follows native speech boundary events where supplied by the browser; otherwise sentence highlighting is used.
- PDF speech units preserve source-page references. OCR text can be used where it has already been extracted and cached.
- Speech positions update the existing progress model so listening and reading resume together. Browser autoplay, word timing, and background playback vary by browser and operating system.

## Implemented in 1.14.0 — Reading Queue & Weekly Review
**Goal:** connect reading activity to a practical plan without duplicate time accounting or false historical precision.
- Local, manually ordered queue with add, reorder, remove, resume and per-document reading/completed/archived status.
- Goal mode switches between active minutes (the existing progress timer) and unique reading locations/pages for the current day.
- Weekly review aggregates recorded time, daily goal completion, active books and completed/archived items; metrics only use data available in the current/local records.
- Completed and archived states are reversible and do not delete annotations, reading progress, or local document files.

## Implemented in 1.14.0 — JSON backup and restore
**Goal:** allow reading state to be moved between browsers without cloud accounts.
- Exports a versioned JSON backup of supported local settings, positions, progress, queue, bookmarks, PDF annotation state, Study Desk workspaces, language/vocabulary records, and related supported state.
- Import validates the schema and input-size limit, shows a preview, then offers Merge or explicit Replace.
- Merge combines supported collections by identifiers and preserves the higher recorded progress counters where appropriate. Replace is explicit; a recovery snapshot is used to roll back supported localStorage changes if applying a restore fails.
- Cached HTML content, original PDF binaries, and the PDF.js engine cache are not included in the backup. Re-import/download documents on a new device. Imported document state can remain visible without the corresponding binary until the document is added.
- Backup/restore remains local-first; no account service or cloud sync is added.

## Quality rules

1. Never infer comprehension from time spent or pages turned.
2. Do not mark a PDF as complete merely because OCR or text extraction finished. Completion is based on the reader reaching the end or manually marking the document complete.
3. Preserve source text and page references in all transformed reading modes.
4. Make original-page fallback available whenever layout reconstruction is uncertain.
5. Keep OCR and text-to-speech on demand so normal reading remains lightweight.
6. Prefer local storage and explicit export/import before adding user accounts or cloud sync.
7. Test keyboard, touch, small screens, long documents, offline reopening, and the existing Gutenberg flow for every release.
