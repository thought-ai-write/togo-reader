"""Pinned, local CPU Docling evaluation. No private documents or remote conversion."""
import argparse
import hashlib
import json
import time
from pathlib import Path
from importlib.metadata import version

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("fixtures", nargs="?", default="benchmarks/generated")
    parser.add_argument("--ids", nargs="+", required=True)
    args = parser.parse_args()
    root = Path(args.fixtures)
    manifest = json.loads((root / "manifest.json").read_text())
    selected = [e for e in manifest if e["id"] in args.ids]
    if len(selected) != len(set(args.ids)):
        parser.error("Unknown fixture ID")
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption
    options = PdfPipelineOptions()
    options.do_ocr = False
    options.do_table_structure = True
    options.document_timeout = 180
    converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})
    out = root / "docling"
    out.mkdir(exist_ok=True)
    results = []
    for e in selected:
        src = root / Path(e["file"]).name
        if hashlib.sha256(src.read_bytes()).hexdigest() != e["sha256"]:
            raise ValueError("Fixture digest mismatch")
        md, js = out / (src.stem + ".md"), out / (src.stem + ".json")
        md.unlink(missing_ok=True)
        js.unlink(missing_ok=True)
        started = time.monotonic()
        row = {"id": e["id"], "doclingVersion": version("docling"), "sha256": e["sha256"]}
        try:
            result = converter.convert(src)
            document = result.document
            md.write_text(document.export_to_markdown(), encoding="utf-8")
            js.write_text(json.dumps(document.export_to_dict(), ensure_ascii=False), encoding="utf-8")
            status = getattr(result.status, "value", str(result.status))
            row.update(exit=0 if status == "success" else 1, status=status, markdown=True, json=True)
        except Exception as error:
            row.update(exit=1, error=str(error)[:1000], markdown=False, json=False)
        row["seconds"] = round(time.monotonic() - started, 2)
        results.append(row)
        (out / "trial-report.json").write_text(json.dumps(results, indent=2) + "\n")
        print(json.dumps(row), flush=True)
    if any(r["exit"] for r in results):
        raise SystemExit("Some advanced conversions failed; inspect the report")

if __name__ == "__main__":
    main()
