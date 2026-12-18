# Published-document benchmark intake

The existing 30 generated PDF fixtures are controlled engineering regressions, not 30 independent published books.

This folder is for locally held, legally usable published PDFs. Do not commit private or copyrighted source files, transcriptions, or reports without permission. Candidate source catalogues (not yet downloaded or verified page-by-page):

- Library of Congress: [An historical geography of the United States](https://www.loc.gov/item/02005335/) — scanned historical book and maps; collection reports public-domain status.
- Library of Congress: [A complete descriptive and statistical gazetteer of the United States](https://www.loc.gov/item/27012191/) — scanned nonfiction and statistics; collection reports public-domain status.
- U.S. Census Bureau: [Census Atlas of the United States](https://www.census.gov/library/publications/2007/dec/censr-29.html) — published map-rich atlas. Check reuse rights and third-party material per chapter.
- U.S. Census Bureau: [Statistical Abstracts series](https://www.census.gov/library/publications/time-series/statistical_abstracts.html) — tables and mixed digital/scanned layouts. Verify individual edition rights.

Collect at least five separate publications per category (prose, illustrated nonfiction, charts, technical/multi-column, scans, encoding/complexity). For each chosen source page, manually transcribe and review the visible text in reading order, or label a source fallback or visual-review case. Record the license, exact source URL and PDF SHA-256. Never use another automatic extractor as ground truth.

Create a local manifest.json using the example below. No actual PDF, reference text or checksum is included in this template.

```json
[
  {
    "id": "published-prose-01",
    "title": "Replace with actual publication",
    "sourceUrl": "https://example.org/replace-with-source",
    "license": "Replace with verified rights",
    "file": "source.pdf",
    "sha256": "replace-with-actual-sha256",
    "pages": [
      {"page": 3, "expected": "prose", "reference": "page-003.txt", "referenceReviewed": true},
      {"page": 4, "expected": "visual-review"}
    ]
  }
]
```

Run npm install and then node scripts/benchmark-published.mjs benchmarks/published/manifest.json. The report scores labelled ordinary prose against the same character/word targets and checks explicitly expected source fallback. It does not score visual fidelity: compare original and reader artwork, labels, captions, and order manually and record missing/duplicated figures separately.

Historical intake status: candidate catalogues identified; the corpus requires human-reviewed reference labels. See the exploratory seed below for the subsequent measured baseline.

## G3.2A — pinned exploratory seed (2026-12-18)

Six independent publications have now been downloaded from their publishers and
SHA-256 pinned in [seed-manifest.json](seed-manifest.json) (one primarily assigned
to each of the six corpus categories). The seed includes 9 physical PDF pages,
not 30 publications. The scanned book, atlas chapter, report and speech are
original published files, not generated fixtures. Only source metadata and
public-domain provisional text references are committed; source PDFs remain local.
Where a government publication incorporates separately credited third-party
material, keep the original credits and do not assume redistribution rights.

Reproduce with Node 22+ and Python 3.12+:

```sh
npm install --no-audit --no-fund
python scripts/fetch-published.py
node scripts/probe-published.mjs
```

The fetcher accepts only the checked-in HTTPS publisher URLs, limits download size
and time, verifies bytes and SHA-256 before writing a PDF, and refuses changed
cached bytes. The probe again checks the digest and physical page count. Its
output is `probe-report.json` (locally ignored). A dated measured result is
[seed-results-2026-12-18.json](seed-results-2026-12-18.json). PDF.js version is
recorded. This is **not** a release gate: an observed quality problem is evidence,
not a test-run exception. Malformed metadata/parser errors are exceptions.

Two references were transcribed from rendered source pages, independently of
PDF.js text extraction, by the assistant; they are explicitly provisional
(`referenceReviewed: false`), not human-verified. One is currently unscorable
because it falls back at the text-engine stage. Paragraph boundary F1 is only
reported where normalized reference and output text are identical (so offsets
are comparable); otherwise it is null. Page numbers are included in these
references; they are not silently dropped. Figure inventories are model-visual
observations of the original pages only, not reader fidelity checks.

### Results and next actions

Before correction, the speech on physical page 22 had 1 character error and
2 word errors: 99.942% character and 99.222% word accuracy. The dashed page folio
was concatenated to the opening continuation. The narrow margin-folio isolation
fix retains text and source indices, separates the folio from body prose, and
achieved 100% character/word accuracy and exact block boundaries (F1 1.0) on
that same provisional reference. This does not extrapolate to other pages.
The post-fix JSON records 1 provisional scored page, 0 human-reviewed pages,
and 8 non-prose text-engine routes. Two are image-only/embedded-OCR scan
fallbacks, plus the rasterized atlas page; complex charts and multi-column
reports also defer. In particular, a single rotated marginal availability
notice forces otherwise ordinary NIST prose to legacy. That is a reflow
coverage issue, not a verified loss of text. The income chart is reported as
unreliable encoding; its visual preservation must still be checked in-app.
The speech includes 158 PDF path operators despite its visually plain prose,
so actual reader routing must be reviewed; operator counts are not figure counts.

G3.2B priorities: build the missing 24 independent publications (five/category),
human-review all labels/reference transcriptions, measure actual reader output
and artwork/fallback, score reading order and OCR, and perform a paired CPU
Docling comparison on identical original pages. The synthetic Docling trial
does not supply that evidence.

## G3.2B — reflow and original artwork routing

The published speech had 158 PDF.js `constructPath` operations, all paired with
`endPath` clipping rather than painting. The old reader counted them as visual
artwork and could substitute a source page for correct prose. The shared
operator classifier now counts actual paint operations, still conservatively
deferring unrecognized/unsupported paints. The NIST page had one detached
90-degree margin note, two tagged white outer-margin rectangles and a thin gray
margin rule. The text is retained as an independent selectable note (not
deleted), and only those tightly constrained decorations can be omitted when
the page contains no other artwork. Multiple/overlapping rotations, RTL,
vertical scripts and ambiguous paintings remain source-deferred.

[Updated measured engine results](seed-reflow-results-2026-12-18.json):
on both speech p22 and NIST p4, the probe found 100% provisional character and
word accuracy and exact paragraph boundaries. The NIST reference was transcribed
from the displayed source, not copied from PDF.js extraction, and is
explicitly non-human-reviewed. The other seven pages remain original-layout
routes, including NIST p16 where unclassified actual paint remains.
Unlike raw path counts, painted-vector counts distinguish the invisible clip
operations. Two prose candidates are not a corpus-wide fidelity verdict.

The published-probe workflow also runs `python tests/browser_published_reader.py`
after pinned downloads, building imports and installing Playwright Chromium.
It verifies exact reconstructed body paragraphs in order (allowing existing
running-head suppression) and checks full original-page canvases against an
independent render of the same source page at the same PDF.js viewport.
The pixel comparator samples 128×128 with tolerance two channel values and
requires ≥99.5% matching pixels plus identical canvas dimensions and nonblank
pixels. The CI report contains metrics only; no source PDFs or screenshots
are uploaded. Desktop covers all nine seed pages; mobile covers four selected
pages. This is a same-renderer crop/wrong-page/blank detection test, not a
human assessment of chart readability or visual fidelity. It is not a Docling
comparison.
