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

## Next feature set

### 3. Technical PDF Mode
**Goal:** handle textbooks, manuals, papers, tables, and diagrams safely.
- Better multi-column detection and an explicit left/right column order option.
- Preserve formulas, code blocks, tables, footnotes, captions, and images as anchored blocks.
- A two-pane view: reflowed text on one side and the original page on the other on larger screens; a one-tap source-page switch on mobile.
- Confidence indicator when text reconstruction is uncertain, with easy fallback to the original page.

### 4. Language Learning Mode
**Goal:** support deliberate reading in a second language.
- Sentence-by-sentence spacing and optional line focus.
- Tap/select a word to copy it or open a user-configured dictionary URL.
- Saved vocabulary list with source sentence and page reference.
- Optional read-aloud for selected sentences.

### 5. Listen & Follow Along
**Goal:** make a book usable when the reader's eyes are occupied or tired.
- Browser speech synthesis for selectable HTML/PDF extracted text.
- Play/pause, speed, next paragraph, and follow-along paragraph highlighting.
- Resume from the same paragraph/page after playback is interrupted.
- Do not require audio permissions or download voice assets until the reader starts playback.

### 6. Reading Queue and Weekly Review
**Goal:** translate progress data into helpful next actions without gamifying every minute.
- A manually managed “Up next” queue.
- Optional daily target in minutes or pages, with a non-judgmental weekly summary.
- Completion markers and the ability to archive a finished book.
- Export/import progress JSON for backup between devices; no account backend required for the first version.

## Quality rules

1. Never infer comprehension from time spent or pages turned.
2. Do not mark a PDF as complete merely because OCR or text extraction finished. Completion is based on the reader reaching the end or manually marking the document complete.
3. Preserve source text and page references in all transformed reading modes.
4. Make original-page fallback available whenever layout reconstruction is uncertain.
5. Keep OCR and text-to-speech on demand so normal reading remains lightweight.
6. Prefer local storage and explicit export/import before adding user accounts or cloud sync.
7. Test keyboard, touch, small screens, long documents, offline reopening, and the existing Gutenberg flow for every release.
