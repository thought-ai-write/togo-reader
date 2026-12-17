# Advanced PDF conversion — optional local workflow

Togo Reader retains PDF.js as the default lightweight reader. For a complicated book, an optional local Docling installation can reconstruct the document into a separate structured reading copy. No Supabase configuration, server-side PDF uploads or account is needed.

## Setup and use

Install Docling 2.60.1 in a separate Python virtual environment. A CPU-only installation is appropriate for this first integration; consult the official Docling and PyTorch installation instructions for your operating system. The first conversion may download model files. Processing is local; the script disables remote document-processing services. The application does not ship the models.

Run from the repository directory:

```sh
python scripts/convert-local-pdf.py "book.pdf"
```

Optionally add `--ocr` for a scanned document. This creates `book.docling.json`. Import that file through the normal Library > Open file control, then import the matching original PDF separately. The JSON is a different library document with its own reading state, not a replacement for original PDF text or annotations.

An ordinary DoclingDocument 1.x JSON export is also accepted. The local converter wrapper adds the SHA-256 digest of the original file; links on figures, tables, footnotes, formulas and missing-content notices use that digest to locate the exact cached source PDF. Unwrapped JSON shows original page labels where available but cannot automatically match source files.

The adapter follows the converter body tree, preserves headings, text, captions, list markers and table cell spans, and renders supported embedded raster images. It uses literal escaped text or generated table markup, not arbitrary HTML or executable references from JSON. External images and unsupported artwork are explicitly marked as unavailable. Formula text is shown literally, not typeset or certified correct; footnotes are distinct blocks but do not yet have bidirectional reference navigation. Embedded pictures are limited to 2 MiB encoded per image; packages are limited to 16 MiB and 25,000 blocks. Keep original PDFs and independent backups.

## Validation

Ten targeted adapter fixtures passed in the JavaScript harness (reading order, captions, table spans, hostile paths, missing art, source digest and invalid JSON). Syntax checked for the main modified scripts. The GitHub browser workflow now imports a structured fixture and jumps to its matching source PDF. The advanced converter workflow exercises actual Docling-produced JSON and the local conversion wrapper. Both full workflow runs remain pending. The earlier successful Docling trial concerned generated fixtures only; it did not validate this new import adapter or establish a real-book accuracy advantage.

The existing published-document corpus intake remains available. A 30-publication benchmark with manually reviewed references, mathematical typesetting, native-PDF complex-layout recovery, chart/table accuracy, OCR language quality and long-document resource limits are still outstanding.

Official references: https://docling-project.github.io/docling/concepts/docling_document/ and https://docling-project.github.io/docling/_generated/examples/export_figures/.
