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

Corpus status: candidate catalogues identified; no published benchmark measurements yet. The corpus requires human-reviewed reference labels.
