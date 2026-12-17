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
