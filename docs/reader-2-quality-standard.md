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

## Batch 3 — extraction quality and benchmark gate (schema 7)

- Quality checks reject high-confidence patterns of fragmented Latin letters, barcode-like glyph streams and certain invalid character encodings; the original page remains the source of truth. Detection is heuristic, not a barcode decoder or a universal encoding repair.
- OCR acceptance now requires a reported confidence of at least 55; accepted text is labelled with the recognizer's estimated confidence and linked to the original. OCR cannot replace a page containing existing highlights. This confidence is not measured character accuracy. OCR remains English and on demand; original images are not semantically reconstructed from OCR.
- Unclassified artwork (including small images, masks and meaningful unclustered vector drawings) can trigger a full-source fallback. This deliberately trades reflow coverage for source fidelity. No guarantee of detecting all charts or barcodes.
- Corrected the inline-source preview selector. Schema 7 reprocesses ordinary cached extraction, preserves annotated/OCR pages. Literata Variable (OFL-1.1) is configured as the literary PDF font and as an HTML font option, with local fallbacks. Build bundles CSS, font assets and license; font files are not checked into the source tree.

### Repeatable quality checks

Run:
```sh
npm install
npm run build:imports
npm run check
npm run test:engine
npm run benchmark:pdf
```

The benchmark creates 30 original CC0-1.0 one-page PDF fixtures and a SHA-256 manifest: five ordinary prose, five embedded raster illustrations, five vector charts, five two-column layouts, five image-only pages, and five deliberately malformed-looking text pages. Its PDF.js runner scores normalized character/word accuracy and paragraph agreement for ordinary prose; complex cases are expected to request fallback; graphical checks count source operators only, not whether the browser places each figure correctly. Reports are written under `benchmarks/generated/`. This is a deterministic regression corpus, not the previously specified 30 independently sourced representative books/papers. That real-world benchmark remains required.

Optional advanced comparison: install Docling in a separate Python environment, generate the fixtures with `node scripts/generate-pdf-fixtures.mjs`, then run `python scripts/benchmark-docling.py`. The trial exports Markdown and JSON and logs conversion status and elapsed time. Review outputs against the same references and figure inventory before selecting a conversion engine. Docling is not a deployed dependency and has not been run here.

The GitHub Actions Reader quality workflow runs dependency installation, font/import build, syntax checks, targeted tests and the PDF.js benchmark on pull requests; it uploads the generated benchmark directory. The CI job is not evidence of success until an actual completed run is inspected.

### Verification and remaining gates
- 58/58 focused extraction/navigation/quality and PDF source assertions passed in the JavaScript harness before the final small artwork-fallback refinement; the final PDF integration syntax parsed.
- Generated all 30 actual PDF fixtures with native Node 22 from a Git-blob-verified copy of the generator. PyMuPDF independently opened and rendered all 30 without repair; reference text and declared source drawing/image counts matched where applicable. This validates the fixtures, not the reader's PDF.js reconstruction accuracy or figure placement.
- Network/DNS constraints prevented npm dependency installation, the real PDF.js benchmark, Docling conversion and full application browser testing. The build configuration, font asset packaging and CI must be validated in a connected environment. No new lockfile was generated.
- True fixed screen pagination, rich formatting, representative published-document corpus, automated visual fidelity checks and exact browser resume testing remain open. Existing viewport-sized screen turns remain in use. Do not mark this batch production-ready.

## Batch 3 follow-up — line-aware reading and browser regression

The completed GitHub Actions rerun for PR #7 passed the dependency build, syntax checks, all targeted Node tests and all 30 generated PDF fixtures after correcting whitespace-spanning column detection. PR #7 was merged into main. This is not certification against independently published books.

The next branch measures actual DOM text-line and figure rectangles for screen turns, choosing a nearby reading boundary instead of always scrolling a fixed viewport distance. It uses an overlapping fallback when a suitable boundary is not available or an illustration is larger than the screen. Continuous scrolling and source-page navigation remain unchanged. The original-page figure is also included on extraction exceptions. This is line-aware scrolling, not independent fixed-layout pagination or a generated book page count.

Five added navigation fixtures cover line alignment, illustration boundaries, oversized artwork, backwards turns and scroll limits. All 17 navigation helper tests passed in the JavaScript harness. A separate GitHub Actions Chromium workflow opens the built application using local PDF.js assets, tests ordinary prose, long-document screen turns, two-column source fallback and image-only OCR affordances at desktop and mobile viewport sizes. The extra navigation PDF is not scored as part of the 30-fixture benchmark. Browser results are pending until the workflow completes. Real published-document benchmarks, Docling comparison, exact resume validation, true fixed pagination and accounts remain open.

## Consolidated follow-up — formatting and converter comparison

PR #8's initial head passed both Reader quality and Reader browser integration (desktop/mobile); subsequent commits need fresh CI. This branch now preserves bold/italic only when named source fonts provide evidence and every source fragment maps exactly to the reconstructed paragraph. Style ranges use the existing character offsets, so search/highlight rendering does not rewrite text. Generic fonts, ambiguous normalization and old annotated/OCR caches may remain plain. The PDF.js font object lookup is guarded and version-sensitive; there is no general superscript, subscript, equation or arbitrary tagged-PDF style reconstruction yet. Schema 8 refreshes ordinary cached pages, retaining annotated/OCR pages. Six formatting unit fixtures passed in a JavaScript harness. An additional generated standard-font PDF is checked in the browser workflow; the new end-to-end result is not yet verified.

The optional Docling trial now supports selecting document IDs and discards stale exports before converting. To compare on identical generated prose references, run:

```sh
npm run benchmark:pdf
python scripts/benchmark-docling.py --ids prose-0 prose-1 prose-2 prose-3 prose-4
python scripts/compare-converters.py
```

The comparison reports paired character and word accuracy and Docling conversion duration. It is intentionally restricted to reference-labelled ordinary prose; visual fidelity requires manual or independently labelled figure evaluation. Docling has not been installed or run in this environment, so no accuracy or speed comparison is claimed. The 30 independently published-document benchmark, fixed screen pagination, more rich-format roles and precise restoration tests remain to be completed. Accounts are deferred until these reading-quality gates are addressed.

## Batch A — advanced conversion evaluation and figure fidelity

PR #8 was merged, but its final Chromium run failed the real bold-font fixture (run 50078995463). The earlier passing browser run preceded that assertion. This branch retains the assertion and enables PDF.js font extra properties, waits concurrently for source font objects with a bounded 1.2-second deadline, and uses explicit bold/italic metadata when available. Unknown fonts remain plain. Schema 9 refreshes ordinary page caches while preserving old annotations and OCR. The actual browser fix is pending CI, not yet verified.

Figure planning now uses overlap relative to the text as well as the artwork, so short chart/map labels contained inside large crops trigger source fallback rather than appearing twice. Competing nearby figures prevent automatic ambiguous caption assignment. All 27 extraction fixtures passed in the targeted JavaScript harness, including two new regressions.

A separate Advanced converter trial workflow installs pinned Docling 2.60.1 and CPU PyTorch 2.8.0 / torchvision 0.23.0, generates the same PDF.js fixtures, runs the local converter on five representative digital PDFs with OCR disabled, and exports Markdown, structured JSON, timing, environment and paired prose accuracy reports. This is a controlled candidate evaluation, not a production dependency or a claim that Docling outperforms PDF.js. Actual install/model downloads/conversion are pending GitHub Actions. No user PDFs are sent to a remote converter. The comparison scores two labelled prose examples; visual output remains inspection-only.

The published-document intake runner accepts licensed local PDFs and SHA-256-verified manifests with human-reviewed text references. Candidate public-domain historical-book catalogues and map/statistical sources are documented in benchmarks/published/README.md. No independently published PDFs have been assembled or scored yet. Visual fidelity and OCR benchmarking, footnotes, equations, true fixed pagination and accounts remain open.

## Batch B — reading environment

PR #9 merged after all three workflows succeeded, including the actual CPU Docling trial. That controlled trial is not a published-book quality verdict.

An opt-in experimental Book pages layout is now available in PDF Appearance. The browser fragments existing reflow text into viewport-sized horizontal columns (rather than scrolling a vertical viewport by a fixed amount). Six source pages are prepared at a time; arrows, Page Up/Down and mobile horizontal swipes navigate columns and load adjacent windows. A source page jump locates the corresponding content. The original page field remains a PDF source reference; there is no global generated page number, and the last column in each window may be partially filled. Source art remains original and can be inspected in original layout. Continuous mode remains the default. The source window boundary may interrupt an otherwise continuous paragraph; figure sizing and layout restoration remain experimental.

Immersive mode hides the toolbar and library, with one exit control and Escape. Per-document reading preferences retain the layout choice, and book anchors capture source page, paragraph, character offset and nearby quote. Layout/typography changes attempt to restore that anchor. Existing state keys remain unchanged. No account or storage changes.

Validation: nine pagination helper fixtures passed in the JS harness. A standalone local Chromium multi-column layout experiment identified and verified correction of the final-column centering issue. Expanded actual-app Chromium tests exercise book turns, reload/resume, immersive exit and cross-window source jumps at desktop/mobile sizes; results pending CI. The published PDF corpus, advanced converter production integration and complete real-world exact resume/fidelity remain unvalidated. No production readiness claim.

## Batch B stabilization — book resume

PR #10 was merged into main, but its final browser workflow (50084449516) timed out when reopening a document on a later generated book column. The Reader quality workflow succeeded. This follow-up fixes two competing startup navigation paths, adds generation checks to book-anchor restoration, waits for font/layout stabilization, and prevents resize callbacks from interrupting an in-progress resume. An optional validated generated-column position is saved with the source anchor and reused only when the source window and layout signature match and the column exists. On different layouts, the original paragraph/character/quote anchor remains the fallback. Reading turns save immediately and pagehide/visibility changes also flush state. Existing local state remains compatible. Browser behavior is not proven until the retained reload assertion passes; same-layout exact generated-column comparison is now also required.

All 33 targeted book-pagination and navigation helper tests passed in the JavaScript harness (seven new tests). The actual desktop/mobile regression and full quality run are pending. No account service, cloud storage or external synchronization is introduced in this stabilization branch. Defer those until resume behavior is verified; representative published-document fidelity remains unvalidated.

The first PR #11 browser run still failed at reload. Further inspection found an unconditional requestAnimationFrame navigation inside buildPageFrames, which could run before the reflow cache was prepared and clear pendingResume even though no book window existed. Startup frame navigation is now limited to original layout without a pending anchor, and unsuccessful restoration no longer clears the pending anchor. Original-page observation is restored on switching back to original mode. The same browser assertions remain, with generated-fixture-only diagnostics before/after reload. Latest CI pending.

## Batch C — optional account checkpoints

PR #11 passed both quality and browser workflows and merged. Account synchronization begins with explicit encrypted cloud checkpoints, not automatic multi-device merging. See [account setup and validation](account-sync.md). Six native encryption/model tests passed; hosted account service remains unconfigured and live isolation/restore tests are pending. Local reader remains available without an account.

## Batch D — structured advanced conversion

PR #12 merged with both quality/browser workflows passing; Supabase provisioning and automatic sync explicitly deferred. Optional local Docling PDF conversion and structured JSON import now implemented, with SHA-256-linked original pages, escaped merged-cell tables, embedded artwork, explicit missing-content notices, footnote/formula text blocks and image-aware storage accounting. Ten adapter fixtures passed in the JavaScript harness. Actual converter-output and browser integration runs remain pending. See [advanced conversion](advanced-conversion.md). Native PDF fidelity and the independent published-document benchmark are not complete.

## Batch F — EPUB and saved article importing

PR #13 merged after all three workflows passed. This branch adds local EPUB 2/3 spine-based reading, bounded ZIP extraction, sanitized chapters, embedded illustrations, metadata and section navigation, and Readability extraction from saved HTML. See [EPUB import scope](epub-imports.md). Four pure path/CRC checks passed; native archive/decompression and browser tests pending CI. Full EPUB navigation, PDF-style pagination for imported books, browser extension, published-PDF corpus, performance and product cleanup remain open. Supabase remains deferred.

## Batch G1 — performance and usability

PR #14 merged after both quality and browser workflows passed. This branch limits concurrent original PDF canvas renders to two, prioritizes nearby/current pages, shares active render promises, cancels stale requests and prevents cancelled jobs from overwriting newer frames. Released original canvases preserve their CSS frame dimensions to reduce scroll movement. This does not cap all figure, OCR or technical render work. Persisted text-book memory cache uses an approximate 24 MiB/three-book budget with current-book and unsaved-session exceptions; IndexedDB copies remain intact. Quota scans and PDF library listing use incremental cursors and retain metadata rather than all payloads at once. Library filtering/sorting operates on the loaded shelf rather than rereading storage on every keystroke. Text position flushes on pagehide/hidden; library keyboard focus, touch targets and reduced-motion preferences are improved. Five performance helper tests passed in the JS harness, plus source syntax checks. New browser regression exercises distant source-page jumps, recycled canvases and shelf focus; actual CI is pending. No measured speedup or peak-memory guarantee, no full accessibility audit. Large-document performance measurement, unified text pagination, real published PDF corpus and release hardening remain pending; Supabase remains deferred.

## Batch G2 — unified reading environment

PR #15 merged after both quality and browser workflows passed. All imported HTML-based books (EPUB, Word, Markdown, text, saved/public articles and structured Docling documents) now have optional CSS screen columns using the existing reading blocks, with previous/next, generated-page count, keyboard/swipe navigation, and immersive reading. Continuous mode remains the default for new documents. Store per-document reading layout, block ID/character offset/quote and an optional matching-layout column in the existing reading position; older saved places remain compatible. Font/layout changes and cross-layout restoration use source anchors; bookmarks and discovery return can carry text anchors. Wide tables/code remain locally scrollable; images are constrained to screen height. PDF uses its existing independent source-window pagination and original layout; this batch aligns behavior rather than replacing both implementations with one engine. Six pure text-pagination helper tests passed in the JS harness. Actual desktop/mobile long-text pagination, reload restoration, page turn and immersive toggle assertions are pending CI. Large-book HTML columns still lay out all rendered blocks; there is no measured long-book memory or performance guarantee, full RTL/vertical-text validation, or comprehensive cross-format annotation parity. Published-document benchmarks and final hardening remain G3. Supabase remains deferred.

G2 initial browser workflow 50105387075 passed the imported-book reload assertion but timed out returning to the first column with Previous. A possible race was found between resize/font relayout scheduling and page-turn handlers: the old code marked layout pending without immediately disabling controls, then ignored clicks. The fix skips unchanged geometry notifications, updates busy controls immediately and retains one latest queued turn when a keyboard/swipe request arrives during layout. The toolbar no longer flex-shrinks. The regression now also checks the initial column, exact persisted second column, and persisted first column after Previous, with diagnostic snapshots of generated test data. The browser rerun is required to confirm the diagnosis and fix.


### G2 reload/relayout stabilization

The second browser run (50106407200) still failed: the generated second column was restored, but the reader entered a busy relayout and Previous remained disabled until Playwright timed out. The quality workflow and deploy preview succeeded. This follow-up separates explicit document/layout invalidation from resize notifications, coalesces queued relayouts without continually resetting their timer, and releases busy state in the owning layout's finally block. During a relayout, the last committed navigation controls remain usable and queue a turn. Fixed book geometry no longer inherits old scrolling-reader padding or typography transitions. No position keys or source data changed. The same reload/Previous assertion remains; a resize/notification burst with subsequent page turns now exercises recovery on desktop and mobile. Offline shell version bumped to 44. Six native text-pagination helper tests passed; local Chromium executable was unavailable. Full CI must confirm the result before merge.

The follow-up browser run 50235061458 passed the complete desktop fixture but still timed out during mobile reload. Its observed book widths (383 of 1365 px on desktop, 330 of 390 px on mobile) exposed another layout defect: the legacy .layout element retained auto inline margins when placed in a column flex container, allowing content-dependent sizing. The next correction explicitly fixes the layout width to the available screen and gives the reader the remaining width alongside the optional shelf; the measured signature records the dimensions actually used to fragment text. Reload diagnostics and a minimum available-width assertion cover desktop and mobile without weakening any original resume test. Reader quality run 50235061409 found two outdated v43 cache assertions; these are updated to require the new v44 version. Full revalidation remains required.


## Batch G3.1 — full automated release gate

G2 was merged into main at `506fa4a7d2ae9c29dd22687dea5b8b985dfb7e5a`. Its final head passed both Reader quality (50235517651) and Reader browser integration (50235517723), with the generated text book retaining its exact second column on reload at 1365×900 and 390×844. Widths were 1365 and 390 CSS px with the shelf closed; both page turns and resize/immersive regression passed.

A Git-blob-verified copy of all 103 tracked files from the merged baseline was run under native Node/Python: 209/220 Node checks passed and 11 failed; 5/5 Python checks passed; syntax checks passed. Eight legacy failures were stale offline shell v24 assertions; two were assertions against old Discover wording and the old three-argument extraction call; one exposed duplicate test files under the deployable Netlify functions directory. This batch centralizes the exact current shell revision (v44) in a test helper, additionally requiring old-cache eviction to be restricted to shell caches; updates Discover and shared Technical extraction assertions without removing feature checks; removes duplicate deploy-directory tests after verifying the canonical tests cover the same cases and additional PDF.js size-limit coverage. The actual application and its storage keys are unchanged.

After cleanup, the complete local `npm test` passed: 220/220 Node and 5/5 Python tests. `npm run check` passed. The Reader quality workflow now runs all of `npm test`, not only its prior 147-test subset, before the synthetic PDF benchmark. The browser workflow retains the integrated reader test and adds the previously separate browser interaction suite. Older browser fixtures prefer the CI-installed Playwright Chromium, retaining a local system-browser fallback. Local browser execution is unavailable; verify actual CI results before merging. No published-document accuracy claims, account provisioning, or production readiness claim yet.

## Batch G3.2A — published PDF evidence, first seed

Six distinct published PDFs (9 visually inspected physical pages; original
publisher bytes pinned in `benchmarks/published/seed-manifest.json`) were
downloaded and processed with PDF.js 6.4.299. The separately reproducible
exploratory probe is deliberately **not** the strict human-reviewed benchmark.
See [the seed report, provenance, limitations and rerun instructions](../benchmarks/published/README.md).
The initial single-column Federal Reserve speech page revealed page-folio
concatenation: one character and two word errors (99.942% / 99.222%). Isolating
margin folios corrected all three errors on the same provisional transcription,
with 6 exactly matched source blocks and F1 1.0. The change retains the page
label and original item indices; no stored data migration. Offline shell v45
delivers the corrected engine. Two narrow engine regressions cover the header
and footer. Eight other selected pages defer at the text-engine layer; this
is not evidence of rendered reader artwork preservation. The rotated NIST
margin notice is an identified prose coverage problem. Full human-reviewed
corpus (30 PDFs, 5/category), side-by-side source/reader checks, reading order,
OCR accuracy and real-document Docling comparisons remain open. Supabase is
still deferred.

## Batch G3.2B — artwork-aware reflow on published pages

A real speech PDF exposed 158 non-painting clipping path instructions previously
counted as artwork, producing an unnecessary fallback despite correct text.
The actual shared page-operator inspector distinguishes paint from clipping;
unknown or unbounded paint remains conservative. An isolated small vertical
margin notice can become a separately readable text block with its source item
index retained, only where the horizontal body is clear of the note. Narrow
publisher-marked white margin rectangles and a pale thin note rule can be
treated as decorative only if no additional artwork is present. Charts,
multi-column pages, image-only pages and other ambiguous graphics still route
to original. The local updated shared-engine test found two safe prose
candidates and seven original-layout routes on the nine seed pages.
The NIST and speech provisional references both score 100% character/word and
paragraph-boundary F1 1.0; neither is human-certified.

PDF text cache schema 10 lazily regenerates old unannotated non-OCR pages across
reading, search and Discover; existing annotation/OCR extraction is retained,
as are the PDF files and stored reading anchors. Offline shell v46 includes the
change. Existing reading-anchor/browser regressions remain required.
A new end-to-end published PDF workflow tests 9 desktop and 4 mobile cases,
including actual reconstructed body blocks and full original-page canvas pixel
comparison (same renderer, not independent visual ground truth). See the
[updated published benchmark](../benchmarks/published/README.md).
The full 30-publication human-reviewed corpus, OCR, complex order recovery and
real-document Docling comparisons remain G3.2C.

First published browser attempt (50240675894): both Alice pages and atlas page
3 had identical sampled full-source pixels at desktop dimensions. It stopped
on a detached element while scrolling after the reader's lazy DOM replacement.
The test now queries fresh DOM state in an atomic browser poll before checking
the same content and pixel invariants. No fidelity assertion was relaxed.

Second attempt (50240937387) reproduced the first three full-source checks but
the test waited on a non-existent visible box for a flowing prose wrapper.
Prose intentionally uses CSS `display: contents`. The test now checks the
visible first paragraph (the reader's own navigation anchor), and scrolls a
pending section if needed to trigger lazy extraction. Pixel and text
acceptance criteria remain unchanged.
