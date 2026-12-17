"""Controlled Phase 5C download of DravidianCodeMix and Bhasha-Abhijnaanam.

Preserves original downloaded archives untouched under:
  - data/external/raw/dravidian_codemix/
  - data/external/raw/bhasha_abhijnaanam/
and extracts them into `extracted/` subdirectories for inspection.
Does NOT download IndicVoices.
"""

from __future__ import annotations

import hashlib
import json
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from huggingface_hub import hf_hub_download

ML_ROOT = Path(__file__).resolve().parents[2]
EXTERNAL_RAW_DIR = ML_ROOT / "data" / "external" / "raw"

DRAVIDIAN_COMMIT = "ee359bb86c4f1141a9eb8a4b5e6297bf9266d3ab"
DRAVIDIAN_ZIP_URL = (
    f"https://raw.githubusercontent.com/bharathichezhiyan/DravidianCodeMix-Dataset/{DRAVIDIAN_COMMIT}/DravidianCodeMix-2020.zip"
)
DRAVIDIAN_README_URL = (
    f"https://raw.githubusercontent.com/bharathichezhiyan/DravidianCodeMix-Dataset/{DRAVIDIAN_COMMIT}/README.md"
)

BHASHA_REPO = "ai4bharat/Bhasha-Abhijnaanam"
BHASHA_REVISION = "c54a95d9b9d62c891a03bd5da60715df7176b097"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download_url(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120) as resp, dest.open("wb") as f:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            f.write(chunk)


def main() -> None:
    # 1. DravidianCodeMix
    dc_dir = EXTERNAL_RAW_DIR / "dravidian_codemix"
    dc_extract = dc_dir / "extracted"
    dc_zip = dc_dir / "DravidianCodeMix-2020.zip"
    dc_readme = dc_dir / "README.md"

    download_url(DRAVIDIAN_README_URL, dc_readme)
    download_url(DRAVIDIAN_ZIP_URL, dc_zip)
    dc_extract.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dc_zip, "r") as zf:
        zf.extractall(dc_extract)
        dc_entries = zf.namelist()

    # 2. Bhasha-Abhijnaanam (pinned HF revision)
    ba_dir = EXTERNAL_RAW_DIR / "bhasha_abhijnaanam"
    ba_extract = ba_dir / "extracted"
    ba_dir.mkdir(parents=True, exist_ok=True)
    ba_extract.mkdir(parents=True, exist_ok=True)

    hf_hub_download(
        repo_id=BHASHA_REPO,
        repo_type="dataset",
        revision=BHASHA_REVISION,
        filename="README.md",
        local_dir=str(ba_dir),
    )
    hf_hub_download(
        repo_id=BHASHA_REPO,
        repo_type="dataset",
        revision=BHASHA_REVISION,
        filename="bhasha-abhijnaanam.zip",
        local_dir=str(ba_dir),
    )
    ba_zip = ba_dir / "bhasha-abhijnaanam.zip"
    with zipfile.ZipFile(ba_zip, "r") as zf:
        zf.extractall(ba_extract)
        ba_entries = zf.namelist()

    summary = {
        "downloaded_at_utc": datetime.now(timezone.utc).isoformat(),
        "dravidian_codemix": {
            "commit": DRAVIDIAN_COMMIT,
            "zip_file": str(dc_zip.relative_to(ML_ROOT)),
            "zip_bytes": dc_zip.stat().st_size,
            "zip_sha256": sha256_file(dc_zip),
            "zip_entries": dc_entries,
        },
        "bhasha_abhijnaanam": {
            "revision": BHASHA_REVISION,
            "zip_file": str(ba_zip.relative_to(ML_ROOT)),
            "zip_bytes": ba_zip.stat().st_size,
            "zip_sha256": sha256_file(ba_zip),
            "zip_entries": ba_entries,
        },
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
