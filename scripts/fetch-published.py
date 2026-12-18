"""Fetch only the checked-in, hash-pinned seed PDFs; never upload documents.
Source files stay ignored by Git. The strict release benchmark is separate.
"""
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent / "benchmarks" / "published"
ALLOWED = {"tile.loc.gov", "www.census.gov", "nvlpubs.nist.gov", "www.federalreserve.gov"}
LIMIT = 80 * 1024 * 1024

def verify(path, entry):
    if path.stat().st_size != entry["bytes"]:
        raise ValueError(f"Size mismatch: {entry['id']}")
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != entry["sha256"]:
            raise ValueError(f"Digest mismatch: {entry['id']}")

def main():
    entries = json.loads((ROOT / "seed-manifest.json").read_text())
    local = ROOT / "local"
    local.mkdir(exist_ok=True)
    if local.resolve() != local:
        raise ValueError("Corpus directory must not be a symlink")
    for entry in entries:
        url = urlsplit(entry["downloadUrl"])
        name = entry["file"]
        if (url.scheme != "https" or url.netloc not in ALLOWED or
                not re.fullmatch(r"local/[a-z0-9-]+\.pdf", name) or
                not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]) or
                not isinstance(entry["bytes"], int) or not 0 < entry["bytes"] <= LIMIT):
            raise ValueError(f"Invalid seed provenance: {entry['id']}")
        target = ROOT / name
        if target.is_symlink():
            raise ValueError("Refusing symlinked corpus file")
        if target.exists():
            verify(target, entry)
            print(f"{entry['id']}: verified existing PDF", flush=True)
            continue
        with tempfile.TemporaryDirectory(dir=local) as scratch:
            downloaded = Path(scratch) / "source.pdf"
            # No automatic redirects; publisher changes require a reviewed manifest update.
            subprocess.run(["curl", "--fail", "--silent", "--show-error",
                            "--proto", "=https", "--max-time", "180",
                            "--max-filesize", str(LIMIT), "--output", str(downloaded),
                            entry["downloadUrl"]], check=True)
            verify(downloaded, entry)
            downloaded.rename(target)
        print(f"{entry['id']}: verified downloaded PDF", flush=True)

if __name__ == "__main__":
    main()
