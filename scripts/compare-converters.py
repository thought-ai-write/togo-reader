"""Compare PDF.js and Docling text on identical, reference-labelled prose.
This does not score figure fidelity, reading order of graphics, or OCR accuracy.
Run benchmark:pdf and benchmark-docling.py first.
"""
import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path

def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).split())

def distance(a, b):
    if len(a) * len(b) > 4_000_000:
        raise ValueError("Reference exceeds comparison budget; use representative page excerpts")
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        row = [i]
        for j, y in enumerate(b, 1):
            row.append(min(row[-1] + 1, previous[j] + 1, previous[j-1] + (x != y)))
        previous = row
    return previous[-1]

def score(reference, actual):
    a, b = normalize(reference), normalize(actual)
    aw, bw = a.split(), b.split()
    ce, we = distance(a, b), distance(aw, bw)
    return {"characterAccuracy": max(0, 1 - ce / max(1, len(a))),
            "wordAccuracy": max(0, 1 - we / max(1, len(aw))),
            "charErrors": ce, "wordErrors": we}

def prose_markdown(text):
    # Prose-only benchmark: normalize explicit Markdown presentation syntax,
    # not punctuation or wording. Complex layouts need independent inspection.
    return re.sub(r"(?m)^#{1,6}[ \t]+", "", text).replace("**", "").replace("__", "")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("fixtures", nargs="?", default="benchmarks/generated")
    args = parser.parse_args()
    root = Path(args.fixtures)
    manifest = json.loads((root / "manifest.json").read_text())
    pdfjs = {r["id"]: r for r in json.loads((root / "report.json").read_text())["results"]}
    trials = {r["id"]: r for r in json.loads((root / "docling/trial-report.json").read_text())}
    rows = []
    for e in manifest:
        if e.get("expected") != "prose" or not e.get("reference"):
            continue
        path = root / Path(e["file"]).name
        if hashlib.sha256(path.read_bytes()).hexdigest() != e["sha256"]:
            raise ValueError("Fixture digest mismatch: " + e["id"])
        p, d = pdfjs.get(e["id"], {}), trials.get(e["id"], {})
        row = {"id": e["id"], "pdfjs": p.get("metrics"), "docling": None,
               "doclingSeconds": d.get("seconds")}
        md = root / "docling" / (path.stem + ".md")
        if d.get("exit") == 0 and d.get("markdown") and md.is_file():
            row["docling"] = score(e["reference"], prose_markdown(md.read_text(encoding="utf-8")))
        else:
            row["note"] = "Docling export unavailable; not scored"
        rows.append(row)
    paired = [r for r in rows if r["pdfjs"] is not None and r["docling"] is not None]
    report = {"scope": "Reference-labelled ordinary prose only; no visual quality verdict",
              "paired": len(paired), "eligible": len(rows), "results": rows}
    (root / "comparison.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"Paired comparisons: {len(paired)}/{len(rows)}")
    for r in paired:
        print(r["id"], "PDF.js", r["pdfjs"]["characterAccuracy"], "Docling", r["docling"]["characterAccuracy"])
    if not paired:
        raise SystemExit("No paired results. Run both converters on the same fixtures.")

if __name__ == "__main__":
    main()
