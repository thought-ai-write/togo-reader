# EPUB and saved-article imports

## EPUB support

Open a local EPUB through Library > Open file. The EPUB 2/3 importer follows the package's spine (reading order), uses the title/creator metadata, preserves section navigation from spine entries, headings, paragraphs, lists, tables, captions, bold/italic and supported embedded PNG/JPEG/GIF/WebP images. It saves the reconstructed book in the same local library as other text documents. No account, server upload, or external font/CSS request is required.

The ZIP reader validates central/local record consistency, path safety, entry bounds, duplicate names, CRC32, compression method and declared expansion. Stored and DEFLATE entries are supported using native bounded streaming decompression. Limits: 16 MiB archive, 48 MiB declared expanded total, 8 MiB per archive entry, 500 spine entries, 25,000 output blocks, 16 MiB serialized output, 1 MiB per embedded image and 8 MiB unique image bytes. Browser markup is also bounded. No arbitrary archive paths are written to disk.

EPUB is treated as structured content, not an executable website. The importer strips active content and publisher CSS, external URLs and unsupported images. Unsupported graphics/media receive visible placeholders. Encrypted EPUB (including font obfuscation), fixed-layout books, unsupported spine types and invalid archives are rejected. This release does not reproduce the complete EPUB navigation document/NCX hierarchy, internal hyperlink/footnote jumps, SVG/MathML, embedded fonts, DRM or publisher-specific typography. Reading remains in the existing HTML reader (continuous scrolling); it does not yet inherit PDF book pagination. Modern browser support for DecompressionStream('deflate-raw') is required for compressed chapters. Keep the original EPUB separately.

## Websites with restricted browser access

Public URL importing remains browser CORS-only. Save a webpage as HTML using your browser, then enable "Extract main article from saved HTML" before opening it. Mozilla Readability and DOMPurify reconstruct the readable article without relying on direct cross-origin access. Full saved HTML remains available by leaving the option off. The two variants have separate local identities. External resources are not copied into the reading document. This does not bypass paywalls, authenticated access or publisher restrictions. Browser extension and MHTML/web archive support are still deferred.

## Testing

The previous PR #13 merged after all three workflows passed, including actual Docling conversion and source-linked import. This branch includes ten EPUB archive tests for standard CRC, path resolution, duplicate/unsafe archive records, checksum verification, bounded DEFLATE output and record consistency. Four pure CRC/path checks passed in the connector JavaScript harness; syntax parsed for archive, importer, library and test modules. Native ZIP/decompression fixtures and the actual browser integration are pending CI. The expanded Chromium test imports a compressed EPUB with reordered manifest/spine, embedded image, caption, emphasis and unsafe remote/script content, verifies cache reopening and rejects an encrypted file at desktop/mobile sizes. No claim of full EPUB specification conformance.

No Supabase setup or account changes.
