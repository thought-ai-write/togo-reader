# Reader First — initial overhaul

This branch consolidates PDF controls in a single compact toolbar, places optional tools in the menu, uses a flex-height viewport, and moves metadata into a document information panel. Existing theme identifiers are retained for compatibility; the PDF palettes and labels change. No default Gutenberg request is made at startup; the legacy Gutenberg importer remains available through HTML books until a secure general article importer replaces it.

PDF reflow: conservative whitespace and punctuation cleanup for newly extracted unannotated prose; existing text caches and OCR are retained. Original-page previews render on demand inside reflow and preserve visual content, including vector maps and charts. This is not automatic figure extraction or placement. Named page markers and visited-page history are stored in existing PDF state; visited pages are not verified reading. Backup merges union visited pages. The document library uses a left-side drawer, not a full persistent/reorderable sidebar.

## Review before merge
- Desktop and mobile: long filename, toolbar height, scrollbar, empty library, open and switch PDFs, return to legacy HTML library, menu keyboard navigation.
- Original and reflow views: page jump, source preview, zoom, saved place, scanned pages, complex figures, large PDFs, selection and existing annotations.
- Appearance: six theme choices, per-document settings, reopening, original artwork unchanged.
- Data: existing cached documents, named markers, visited page history, backup merge, PDF switching, offline shell update.
- Run npm run check and npm test; then browser interaction tests and real-device checks. Existing tests may encode old interface assumptions.

## Next work
Automatic figure extraction and caption placement, robust paragraph reconstruction and cache migration, document sorting/reordering, jump history and exact scroll anchors, Markdown/Word/plain text, safe public webpage importing with Readability and sanitizer, accounts later. No new library added by this initial patch. Do not broaden the Gutenberg proxy without SSRF protection and resource limits.
