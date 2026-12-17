# Togo Reader 2.0 — document quality and release contract

## Product direction
Reading first: one reading toolbar, original-source fidelity, natural text flow, optional advanced tools hidden. Do not call an implementation production-ready until it passes representative tests.

## Architecture and current scope
- `public/document-engine.mjs`: independent, pure page-to-logical-block converter. Source item indices and page geometry are recorded in the converter; current reader integration uses paragraph geometry and existing page/paragraph anchors.
- PDF.js remains the original viewer and embedded artwork extractor. The reader uses the new converter for ordinary unannotated prose; low-confidence, rotated/RTL, potential multi-column and corrupt-text cases fall back to source layout when detected.
- Schema 5 extraction cache reprocesses ordinary old pages while preserving OCR and annotated pages. No user document files or saved reading records are deleted.
- Existing image placement and vector detection remain heuristic. The new core does not implement full semantic figure/caption association, automatic OCR, cross-page word dehyphenation for hard hyphens, or full book pagination.
- No new third-party runtime dependency. Docling evaluation is a separate backend/local conversion experiment, not deployed.

## Acceptance targets (not current measurements)
| Metric | Target |
|---|---|
| Character accuracy on clean digital PDF reference transcriptions | >=99.9% |
| Word accuracy on clean digital PDF reference transcriptions | >=99.5% |
| Paragraph boundaries (F1) | >=98% |
| Reading order (adjacent logical block pairs) | >=99% |
| Meaningful figures preserved or represented by source fallback | 100% |
| Artificial visible separators in continuous prose | 0 |
| Resume tests and existing data retention | 100% / zero data loss |
| Desktop reading area height | >=94% |
| Duplicate primary controls | 0 |

Compute character/word accuracy as one minus normalized edit distance against a human-verified reference, documenting normalization. Evaluate paragraph boundaries with precision and recall, figure recall against a manually labelled inventory, and reading order against ordered block IDs. Report every document separately and aggregate; never use synthetic results as evidence of real-PDF accuracy.

## Benchmark corpus gate
Build at least 30 legally available PDFs, five per category: fiction/prose; illustrated nonfiction; economics/charts; technical/multi-column; scanned; malformed/encoding. Record source URL, license, SHA-256, page ranges, reference transcriptions, figure inventory, and expected fallback cases. The current repository contains synthetic unit fixtures only; the 30-document corpus has not been assembled.

Run `npm run test:engine`, `npm run check`, `npm test` and representative browser tests (desktop and mobile) before merging. Test cached and fresh extraction, old highlights, OCR, source fallback, mobile viewport, page jumping and switching documents. Ensure offline app assets update without losing local state.

## Next milestones
1. Build and run the benchmark corpus; compare Docling and browser extraction on real reference pages. Evaluate licensing, resource requirements, privacy and offline behavior before integration.
2. Unified persisted logical document model, rich text spans, caption/figure association, accurate source anchors and independent screen-sized pagination.
3. Exact resume, jump history, library organization; Markdown/DOCX/secure web import; accounts only after local data model stabilizes.

## Illustrated-document milestone (schema 6)
The pure extraction engine now recognizes explicit numbered captions and stores paragraph geometry. Figure planning attaches a uniquely nearby caption to a source crop, preserving the original paragraph index; ambiguous or distant captions remain independent. Significant text/figure overlap and unsupported artwork can trigger original-page fallback. A bounded cluster heuristic uses PDF.js paint/path bounds where available to identify candidate vector figures. It does not semantically recognize charts, maps, barcodes, legends or equations. PDF.js operator argument formats are version-sensitive, and small graphics or embedded labels can still require the original page. Crops are rendered from the source PDF, not regenerated. An original-page action remains available. Old caches for annotated or OCR pages remain intact, so such pages may not gain all new extraction improvements.

Validation: 23 synthetic engine fixtures and 13 source-level smoke assertions passed against retrieved branch code in a JavaScript harness (36 total); PDF integration syntax parsed with import declarations excluded. No real-PDF visual quality measurements, full Node/Python suite, or browser rendering tests have been run. This milestone is experimental, not a release passing the 30-document gate. Next: actual visual benchmark corpus and independent screen pagination.

## Reading and navigation batch
- Reflow arrows and Page Up/Down use viewport-sized scroll turns with approximately one line overlap, independent of source page numbers. The original PDF page field still jumps by source page. This is a screen-turn interaction over the continuous reader, not a separate fixed pagination engine or accurate generated page count. Original PDF and technical views retain source navigation.
- Per-document reading anchors record source page, paragraph index, character offset, nearby quote and relative position. Original pages and figure regions use fractional position. Unique quote matching helps restore after re-extraction. Layout and browser variations mean exact resume is not guaranteed until browser-tested.
- Back/forward history tracks explicit jumps between source pages (page input, search, contents and markers), not every screen turn. Bounded to 40 anchors in each direction. Existing PDF state keys and annotation data retained. Existing 40-document state retention limit still applies.
- Default line height 1.6, new margin selector, natural line wrapping and heading balance. Existing saved preferences remain; no external font dependencies or bundled font assets added.
- 23 document-engine fixtures, 12 navigation fixtures and 14 source smoke assertions passed in the JavaScript harness (49 total). Full browser tests, native Node/Python suite and real-document benchmarks are not run. Independent screen pagination and full typography benchmark remain open; no production certification.

## Subsequent delivery batches
1. Library and universal imports: persistent optional document sidebar, manual organization, Markdown/plain text/DOCX, secure public article importer; retire Gutenberg-specific startup/import UI only after replacement is ready.
2. Document quality gate: real benchmark corpus, advanced conversion evaluation (Docling), automatic figure and caption accuracy, responsive browser regression tests, font evaluation.
3. Optional accounts and cross-device synchronization after local data compatibility is validated.

## Batch 2 — shared library and document imports

- One optional library sidebar for PDF and text documents, persistent open/closed preference, title search, folders, pinning, manual up/down ordering and recent/title sorting. Desktop shelf occupies its own column; mobile uses a drawer. Older PDF and HTML records are listed through their existing storage APIs.
- Local formats: PDF, TXT, Markdown, DOCX and HTML. Pasted text is supported. Extracted non-PDF documents use the existing HTML reader and stable SHA-256-based local document identifiers; headings, lists, tables and safe formatting use the same structured block reader. Original DOCX/HTML/Markdown files are not retained; keep them separately. Large or unsupported external images are represented by labels rather than fetched.
- Markdown-it, Mozilla Readability and DOMPurify are version-pinned direct dependencies. Mammoth converts DOCX in a separate worker with external file access and embedded style maps disabled. Preflight limits archive entries and declared expanded sizes; conversion timeout and output limits provide additional safeguards, not a guarantee against every malformed archive. No server upload for local documents.
- New public webpage import uses browser CORS, HTTPS only, no credentials, no redirects, 15-second fetch limit and 4 MiB response cap. Readability extracts article content and DOMPurify sanitizes it. IP literals/local names/custom ports are rejected. This is not a general-purpose proxy, and many websites will not allow browser imports. Use saved HTML or pasted text when blocked. External image resources are not fetched by the importer. A browser extension or separately hardened public-page service remains a future option.
- The client no longer calls the Gutenberg-specific /api/book endpoint or fetches a default book. Existing cached Gutenberg editions remain readable; backend endpoint and its tests remain temporarily for compatibility, not as the primary import path.
- PDF cache retains the prior storage limits but refuses new persistent copies rather than evicting other PDFs and their reading states. Text cache now has limits of 30 extracted books and approximately 64 MiB; imported local copies are not automatically evicted. Quota failure gives a session-only copy. Existing PDF reading-state cap still applies.
- Shelf organization and last HTML document identifier are included in reading-state backup; backups still exclude document payloads. Preview and production origins have independent browser storage.

### Build and preview
Netlify build command: npm run build:imports. The build bundles pinned dependencies locally using esbuild and writes public/vendor/imports assets. Local use: npm install, npm run build:imports, then python server.py. PDF and plain text do not require the optional conversion bundle at runtime. The service worker caches conversion bundles after use. No dependency lockfile was generated in the unavailable network environment; generate and commit one after the first successful install and review transitive dependencies.

### Verification
14 new import-model fixtures passed under native Node 22.16.0; both copied files matched the committed Git blob SHA. 49 prior targeted source/engine/navigation checks passed in a JavaScript harness; app/reader/library/worker/converter/build/service-worker syntax parsed with module syntax excluded or adapted; no duplicate static HTML IDs or missing shelf IDs were found. npm install, dependency bundling, actual Word/Markdown/web conversion, browser integration, full Node/Python suite and real document quality benchmarks remain unverified. No production certification. Keep this as a draft preview until those checks pass.

Next batch: actual document benchmark corpus, advanced conversion comparison, figure/line-break/OCR quality, font evaluation and true independent book pagination. Accounts remain deferred.
