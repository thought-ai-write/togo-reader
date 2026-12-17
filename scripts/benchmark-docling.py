"""Optional local Docling trial; not part of the deployed reader."""
import argparse
import hashlib
import json
import pathlib
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument("fixtures", nargs="?", default="benchmarks/generated")
parser.add_argument("--timeout", type=int, default=180)
parser.add_argument("--ids", nargs="+", help="Optional subset of document IDs for a smaller local trial")
args = parser.parse_args()
root = pathlib.Path(args.fixtures).resolve()
manifest = json.loads((root / "manifest.json").read_text())
if args.ids:
    unknown = set(args.ids) - {entry["id"] for entry in manifest}
    if unknown:
        parser.error("Unknown document IDs: " + ", ".join(sorted(unknown)))
    manifest = [entry for entry in manifest if entry["id"] in args.ids]
output = root / "docling"
output.mkdir(exist_ok=True)
results = []
for entry in manifest:
    source = root / pathlib.Path(entry["file"]).name
    if hashlib.sha256(source.read_bytes()).hexdigest() != entry["sha256"]:
        raise ValueError("Fixture digest mismatch")
    # Stale files must not be counted as a successful conversion.
    for suffix in (".md", ".json"):
        (output / (source.stem + suffix)).unlink(missing_ok=True)
    started = time.monotonic()
    try:
        run = subprocess.run(
            ["docling", str(source), "--to", "md", "--to", "json", "--output", str(output)],
            capture_output=True, text=True, timeout=args.timeout, check=False,
        )
        results.append({"id": entry["id"], "exit": run.returncode,
                        "markdown": (output / (source.stem + ".md")).exists(),
                        "json": (output / (source.stem + ".json")).exists(),
                        "seconds": round(time.monotonic() - started, 2),
                        "error": run.stderr[-1000:] if run.returncode else ""})
    except (FileNotFoundError, subprocess.TimeoutExpired) as error:
        results.append({"id": entry["id"], "error": str(error),
                        "seconds": round(time.monotonic() - started, 2)})
        if isinstance(error, FileNotFoundError):
            break
(output / "trial-report.json").write_text(json.dumps(results, indent=2) + "\n")
print("Trial output:", output)
print("Successful exports:", sum(r.get("exit") == 0 and r.get("markdown") and r.get("json") for r in results), "/", len(manifest))
