"""Optional local Docling converter. Does not send source PDFs to the reader's host.
Install the pinned Docling dependency in a separate virtual environment first.
"""
import argparse
import hashlib
import json
import tempfile
from pathlib import Path

LIMIT = 16 * 1024 * 1024
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--ocr", action="store_true", help="Enable Docling's configured OCR engine; may require model downloads.")
    parser.add_argument("--timeout", type=int, default=300)
    args = parser.parse_args()
    source = args.pdf.resolve()
    if not source.is_file() or source.suffix.lower() != ".pdf" or source.stat().st_size > 80 * 1024 * 1024:
        parser.error("Choose a local PDF up to 80 MiB.")
    output = (args.output or source.with_suffix(".docling.json")).resolve()
    if output.suffix.lower() != ".json" or output.exists():
        parser.error("Choose a new .json output path; existing files are never overwritten.")
    if not 10 <= args.timeout <= 3600:
        parser.error("Timeout must be between 10 and 3600 seconds.")
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption
    from docling_core.types.doc import ImageRefMode
    options = PdfPipelineOptions()
    options.do_ocr = args.ocr
    options.do_table_structure = True
    options.generate_picture_images = True
    options.images_scale = 1.5
    options.enable_remote_services = False
    options.document_timeout = args.timeout
    converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    result = converter.convert(source)
    if getattr(result.status, "value", str(result.status)) != "success":
        raise SystemExit("Conversion incomplete. Keep the original PDF; no package was exported.")
    if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
        raise SystemExit("Source PDF changed during conversion.")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "document.json"
        result.document.save_as_json(path, image_mode=ImageRefMode.EMBEDDED)
        if path.stat().st_size > LIMIT:
            raise SystemExit("Converted document exceeds 16 MiB. Convert smaller sections separately; keep the original PDF.")
        document = json.loads(path.read_text(encoding="utf-8"))
    # No page-sized raster is needed inside the structured reading package.
    for page in document.get("pages", {}).values():
        page.pop("image", None)
    payload = json.dumps({"format":"folio-docling-v1","sourceSha256":digest,"document":document}, ensure_ascii=False, separators=(",",":")).encode("utf-8")
    if len(payload)>LIMIT:
        raise SystemExit("Converted document exceeds 16 MiB. Keep the original PDF.")
    with output.open("xb") as stream:
        stream.write(payload)
    print(f"Created {output}. Import this JSON and the matching original PDF in Togo Reader.")
if __name__ == "__main__":
    main()
