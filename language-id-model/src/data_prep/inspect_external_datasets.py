"""Inspect downloaded Phase 5C datasets, compute overlap, and write manifests.

Reads strictly from:
  - data/external/raw/dravidian_codemix/
  - data/external/raw/bhasha_abhijnaanam/
and compares read-only against existing local datasets without altering any split.
Writes manifests to:
  - data/external/manifests/dravidian_codemix_manifest.json
  - data/external/manifests/bhasha_abhijnaanam_manifest.json
  - data/external/manifests/indicvoices_feasibility_manifest.json
"""

from __future__ import annotations

import collections
import difflib
import hashlib
import json
import re
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

ML_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = ML_ROOT.parent
APP_DATA_DIR = REPO_ROOT / "Smart-citizen-greivance-management-system-main" / "server" / "data"
EXT_RAW_DIR = ML_ROOT / "data" / "external" / "raw"
MANIFEST_DIR = ML_ROOT / "data" / "external" / "manifests"

TAMIL_UNICODE_RE = re.compile(r"[\u0B80-\u0BFF]")
LATIN_LETTER_RE = re.compile(r"[A-Za-z]")
ALPHA_RE = re.compile(r"[A-Za-z\u0B80-\u0BFF]")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def normalize_text(text: str) -> str:
    cleaned = re.sub(r"[^\w\s\u0B80-\u0BFF]", " ", (text or "").strip().lower())
    return " ".join(cleaned.split())


def classify_script(text: str) -> str:
    has_ta = bool(TAMIL_UNICODE_RE.search(text))
    has_lat = bool(LATIN_LETTER_RE.search(text))
    if has_ta and has_lat:
        return "dual_script_tamil_and_latin"
    if has_ta:
        return "tamil_unicode_only"
    if has_lat:
        return "latin_only"
    return "non_alphabetic_or_symbols"


def read_smart_citizen_xlsx(path: Path) -> List[Tuple[str, str]]:
    ns_main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    ns_rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    with zipfile.ZipFile(path, "r") as zf:
        shared_strings = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sst = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sst.findall(f"{{{ns_main}}}si"):
                shared_strings.append(
                    "".join(t.text or "" for t in si.iter(f"{{{ns_main}}}t"))
                )
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}
        sh = wb.findall(f".//{{{ns_main}}}sheet")[0]
        target = rel_map[sh.attrib[f"{{{ns_rel}}}id"]].lstrip("/")
        if not target.startswith("xl/"):
            target = "xl/" + target
        root = ET.fromstring(zf.read(target))
        rows = []
        for row_el in root.findall(f".//{{{ns_main}}}sheetData/{{{ns_main}}}row"):
            row_vals = {}
            for c in row_el.findall(f"{{{ns_main}}}c"):
                col_letters = re.match(r"[A-Z]+", c.attrib.get("r", "")).group(0)
                col_idx = 0
                for ch in col_letters:
                    col_idx = col_idx * 26 + (ord(ch) - ord("A") + 1)
                col_idx -= 1
                ctype = c.attrib.get("t", "")
                v_el = c.find(f"{{{ns_main}}}v")
                val = (
                    shared_strings[int(v_el.text)]
                    if (ctype == "s" and v_el is not None and v_el.text is not None)
                    else (v_el.text if v_el is not None else None)
                )
                row_vals[col_idx] = val
            if row_vals:
                rows.append([row_vals.get(i) for i in range(max(row_vals.keys()) + 1)])
    headers = rows[0]
    idx_id = headers.index("id")
    idx_txt = headers.index("complaint_text")
    return [(str(r[idx_id]), str(r[idx_txt])) for r in rows[1:] if len(r) > idx_txt and r[idx_txt]]


def load_local_reference_sets() -> Dict[str, List[Tuple[str, str]]]:
    refs: Dict[str, List[Tuple[str, str]]] = {}
    for key, rel in [
        ("language_id_train", "data/processed/language_id_train.jsonl"),
        ("language_id_validation", "data/processed/language_id_validation.jsonl"),
        ("language_id_excluded", "data/processed/language_id_excluded.jsonl"),
    ]:
        rows = [
            json.loads(l)
            for l in (ML_ROOT / rel).read_text(encoding="utf-8").splitlines()
            if l.strip()
        ]
        refs[key] = [(r["utterance_id"], r["text"]) for r in rows]

    d14 = json.loads(
        (APP_DATA_DIR / "intakeTrainingDataset.json").read_text(encoding="utf-8")
    )["examples"]
    f14 = []
    for ex in d14:
        f14.append((f"{ex['id']}__msg", ex["citizen_message"]))
        for idx, c in enumerate(ex.get("conversation_context", [])):
            if isinstance(c, dict) and c.get("citizen_message"):
                f14.append((f"{ex['id']}__ctx{idx}", c["citizen_message"]))
    refs["frozen_intakeTrainingDataset"] = f14

    d12 = json.loads(
        (APP_DATA_DIR / "intakeIndependentEvalSet.json").read_text(encoding="utf-8")
    )["examples"]
    f12 = []
    for ex in d12:
        for idx, t in enumerate(ex.get("turns", []), start=1):
            f12.append((f"{ex['id']}__t{idx}", t["citizen_message"]))
    refs["frozen_intakeIndependentEvalSet"] = f12

    refs["smart_citizen_xlsx"] = read_smart_citizen_xlsx(
        ML_ROOT / "data" / "raw" / "Smart_citizen_dataset.xlsx"
    )
    return refs


def parse_dc_file(path: Path, fmt: str) -> Tuple[List[Tuple[str, str]], int]:
    """Parse DravidianCodeMix Tamil files handling known per-file formats."""
    rows: List[Tuple[str, str]] = []
    malformed = 0
    for raw_line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not raw_line.strip():
            malformed += 1
            continue
        if fmt == "tab_label_text":
            parts = raw_line.split("\t", 1)
            if len(parts) != 2 or not parts[1].strip():
                malformed += 1
                continue
            rows.append((parts[1].strip(), parts[0].strip()))
        elif fmt == "tab_text_label":
            parts = [p for p in raw_line.rstrip("\t").split("\t")]
            if len(parts) < 2 or not parts[0].strip():
                malformed += 1
                continue
            text = " ".join(parts[:-1]).strip()
            label = parts[-1].strip()
            if not text or not label:
                malformed += 1
                continue
            rows.append((text, label))
        elif fmt == "semi_text_label":
            stripped = raw_line.rstrip(";")
            if ";" not in stripped:
                malformed += 1
                continue
            text, label = stripped.rsplit(";", 1)
            text, label = text.strip(), label.strip()
            if not text or not label:
                malformed += 1
                continue
            rows.append((text, label))
    return rows, malformed


def compute_overlap_against_refs(
    ext_items: List[Tuple[str, str]], refs: Dict[str, List[Tuple[str, str]]], near_threshold: float = 0.85
) -> Dict[str, Any]:
    ext_exact: Dict[str, List[str]] = collections.defaultdict(list)
    ext_norm: Dict[str, List[Tuple[str, str]]] = collections.defaultdict(list)
    # Inverted word index on ext normalized texts for fast exact/near candidate lookup
    ext_token_index: Dict[str, List[int]] = collections.defaultdict(list)
    ext_norms_list: List[str] = []

    for idx, (eid, text) in enumerate(ext_items):
        ext_exact[text.strip()].append(eid)
        nt = normalize_text(text)
        ext_norms_list.append(nt)
        ext_norm[nt].append((eid, text))
        for tok in set(nt.split()):
            if len(tok) >= 3:
                ext_token_index[tok].append(idx)

    out: Dict[str, Any] = {}
    for ref_name, ref_rows in refs.items():
        exact_matches = []
        norm_matches = []
        near_matches = []

        for rid, rtext in ref_rows:
            r_strip = rtext.strip()
            r_norm = normalize_text(rtext)
            if r_strip in ext_exact:
                exact_matches.append({"ref_id": rid, "ext_ids": ext_exact[r_strip][:5], "text": r_strip})
            if r_norm and r_norm in ext_norm:
                norm_matches.append({"ref_id": rid, "ext_ids": [x[0] for x in ext_norm[r_norm][:5]], "ref_text": r_strip})

            # Candidate near-duplicates using shared >=3-char tokens and length similarity
            r_toks = {t for t in r_norm.split() if len(t) >= 3}
            cand_counts: collections.Counter = collections.Counter()
            for tok in r_toks:
                for eidx in ext_token_index.get(tok, []):
                    cand_counts[eidx] += 1

            best_sim = 0.0
            best_cand = None
            # Check top 30 token-overlapping candidates
            for eidx, _ in cand_counts.most_common(30):
                en = ext_norms_list[eidx]
                if not en or not r_norm:
                    continue
                len_ratio = min(len(en), len(r_norm)) / max(len(en), len(r_norm))
                if len_ratio < near_threshold - 0.1:
                    continue
                sim = difflib.SequenceMatcher(None, r_norm, en).ratio()
                if sim >= near_threshold and sim > best_sim:
                    best_sim = sim
                    best_cand = (ext_items[eidx][0], ext_items[eidx][1], round(sim, 4))
            if best_cand and r_norm not in ext_norm:
                near_matches.append(
                    {
                        "ref_id": rid,
                        "ext_id": best_cand[0],
                        "similarity": best_cand[2],
                        "ref_text": r_strip,
                        "ext_text": best_cand[1],
                    }
                )

        out[ref_name] = {
            "ref_count": len(ref_rows),
            "exact_count": len(exact_matches),
            "normalized_count": len(norm_matches),
            "near_duplicate_count": len(near_matches),
            "exact_examples": exact_matches[:10],
            "normalized_examples": norm_matches[:10],
            "near_examples": near_matches[:10],
        }
    return out


def main() -> None:
    MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    refs = load_local_reference_sets()

    # =========================================================================
    # 1. Inspect Bhasha-Abhijnaanam
    # =========================================================================
    ba_raw_dir = EXT_RAW_DIR / "bhasha_abhijnaanam"
    ba_json_path = ba_raw_dir / "extracted" / "bhasha-abhijnaanam.json"
    ba_zip_path = ba_raw_dir / "bhasha-abhijnaanam.zip"
    ba_rows = json.loads(ba_json_path.read_text(encoding="utf-8"))["data"]

    ba_lang_counts = collections.Counter(r.get("language") for r in ba_rows)
    ba_script_counts = collections.Counter(r.get("script") for r in ba_rows)
    ba_source_counts = collections.Counter(r.get("source") for r in ba_rows)

    ba_tamil_rows = [r for r in ba_rows if r.get("language") == "Tamil"]
    ba_english_rows = [r for r in ba_rows if r.get("language") == "English"]

    ba_ta_native = []
    ba_ta_roman = []
    ba_ta_missing_native = 0
    ba_ta_missing_roman = 0
    ba_ta_sources = collections.Counter()

    for r in ba_tamil_rows:
        uid = str(r.get("unique_identifier"))
        nat = (r.get("native sentence") or "").strip()
        rom = (r.get("romanized sentence") or "").strip()
        ba_ta_sources[r.get("source")] += 1
        if nat:
            ba_ta_native.append((f"BA_TAM_NAT::{uid}", nat))
        else:
            ba_ta_missing_native += 1
        if rom:
            ba_ta_roman.append((f"BA_TAM_ROM::{uid}", rom))
        else:
            ba_ta_missing_roman += 1

    ba_ta_nat_exact_dups = len(ba_ta_native) - len({t for _, t in ba_ta_native})
    ba_ta_nat_norm_dups = len(ba_ta_native) - len({normalize_text(t) for _, t in ba_ta_native})
    ba_ta_rom_exact_dups = len(ba_ta_roman) - len({t for _, t in ba_ta_roman})
    ba_ta_rom_norm_dups = len(ba_ta_roman) - len({normalize_text(t) for _, t in ba_ta_roman})

    ba_ta_nat_scripts = collections.Counter(classify_script(t) for _, t in ba_ta_native)
    ba_ta_rom_scripts = collections.Counter(classify_script(t) for _, t in ba_ta_roman)

    ba_ta_all_items = ba_ta_native + ba_ta_roman
    ba_overlap = compute_overlap_against_refs(ba_ta_all_items, refs, near_threshold=0.85)

    ba_manifest = {
        "dataset_name": "AI4Bharat Bhasha-Abhijnaanam",
        "original_source": "https://huggingface.co/datasets/ai4bharat/Bhasha-Abhijnaanam",
        "companion_repo": "https://github.com/AI4Bharat/IndicLID",
        "download_location": "data/external/raw/bhasha_abhijnaanam/",
        "archive_file": "bhasha-abhijnaanam.zip",
        "archive_sha256": sha256_file(ba_zip_path),
        "extracted_json_sha256": sha256_file(ba_json_path),
        "licence": "CC0-1.0",
        "version_or_commit": "c54a95d9b9d62c891a03bd5da60715df7176b097",
        "download_date_utc": "2026-12-16",
        "granularity": "sentence-level (paired native + romanized sentences)",
        "total_records_all_languages": len(ba_rows),
        "unique_languages_count": len(ba_lang_counts),
        "language_distribution_all": dict(ba_lang_counts),
        "source_distribution_all": dict(ba_source_counts),
        "relevant_fields": ["unique_identifier", "native sentence", "romanized sentence", "language", "script", "source"],
        "english_records_present": len(ba_english_rows),
        "tamil_subset": {
            "total_tamil_records": len(ba_tamil_rows),
            "non_empty_native_tamil": len(ba_ta_native),
            "missing_native_tamil": ba_ta_missing_native,
            "non_empty_romanized_tamil": len(ba_ta_roman),
            "missing_romanized_tamil": ba_ta_missing_roman,
            "sources": dict(ba_ta_sources),
            "native_exact_duplicates": ba_ta_nat_exact_dups,
            "native_normalized_duplicates": ba_ta_nat_norm_dups,
            "romanized_exact_duplicates": ba_ta_rom_exact_dups,
            "romanized_normalized_duplicates": ba_ta_rom_norm_dups,
            "native_script_distribution": dict(ba_ta_nat_scripts),
            "romanized_script_distribution": dict(ba_ta_rom_scripts),
        },
        "original_label_information": (
            "Monolingual Indian language + script tag. Every Tamil record provides both a Tamil Unicode sentence "
            "and a Romanized Tamil transliteration. English is NOT present in this JSON (0 records)."
        ),
        "known_limitations": [
            "No English subset in the downloaded Hugging Face JSON (0 English records).",
            "No Tamil-English Code-Mixed class.",
            "Romanized Tamil subset represents clean transliterated Wikipedia/FLORES/manual pairs, not colloquial Tanglish or code-mixed civic chat.",
        ],
        "overlap_statistics": ba_overlap,
    }
    (MANIFEST_DIR / "bhasha_abhijnaanam_manifest.json").write_text(
        json.dumps(ba_manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # =========================================================================
    # 2. Inspect DravidianCodeMix (all files + Tamil deep inspection)
    # =========================================================================
    dc_raw_dir = EXT_RAW_DIR / "dravidian_codemix"
    dc_zip_path = dc_raw_dir / "DravidianCodeMix-2020.zip"
    dc_ext_dir = dc_raw_dir / "extracted" / "DravidianCodeMix"

    dc_tamil_specs = [
        ("tamil_sentiment_full.csv", "tab_label_text", "sentiment"),
        ("tamil_sentiment_full_train.csv", "tab_text_label", "sentiment"),
        ("tamil_sentiment_full_dev.csv", "semi_text_label", "sentiment"),
        ("tamil_sentiment_full_test.csv", "semi_text_label", "sentiment"),
        ("tamil_offensive_full.csv", "tab_label_text", "offensive"),
        ("tamil_offensive_full_train.csv", "tab_text_label", "offensive"),
        ("tamil_offensive_full_dev.csv", "tab_text_label", "offensive"),
        ("tamil_offensive_full_test.csv", "tab_text_label", "offensive"),
    ]

    file_stats = {}
    sentiment_split_items: List[Tuple[str, str, str, str]] = []  # (id, split, text, label)
    offensive_split_items: List[Tuple[str, str, str, str]] = []
    all_dc_tamil_items: List[Tuple[str, str]] = []

    for fname, fmt, task in dc_tamil_specs:
        fpath = dc_ext_dir / fname
        parsed, malformed = parse_dc_file(fpath, fmt)
        lbl_counts = collections.Counter(lbl for _, lbl in parsed)
        exact_dups = len(parsed) - len({t for t, _ in parsed})
        norm_dups = len(parsed) - len({normalize_text(t) for t, _ in parsed})
        script_counts = collections.Counter(classify_script(t) for t, _ in parsed)

        file_stats[fname] = {
            "format": fmt,
            "task": task,
            "parsed_records": len(parsed),
            "malformed_or_blank_lines": malformed,
            "exact_text_duplicates": exact_dups,
            "normalized_text_duplicates": norm_dups,
            "label_distribution": dict(lbl_counts),
            "script_distribution": dict(script_counts),
        }

        if task == "sentiment" and fname != "tamil_sentiment_full.csv":
            split_tag = fname.replace("tamil_sentiment_full_", "").replace(".csv", "")
            for idx, (t, lbl) in enumerate(parsed, start=1):
                uid = f"DC_SENT_{split_tag}::{idx}"
                sentiment_split_items.append((uid, split_tag, t, lbl))
                all_dc_tamil_items.append((uid, t))
        elif task == "offensive" and fname != "tamil_offensive_full.csv":
            split_tag = fname.replace("tamil_offensive_full_", "").replace(".csv", "")
            for idx, (t, lbl) in enumerate(parsed, start=1):
                uid = f"DC_OFF_{split_tag}::{idx}"
                offensive_split_items.append((uid, split_tag, t, lbl))
                all_dc_tamil_items.append((uid, t))

    sent_norms = {normalize_text(x[2]) for x in sentiment_split_items}
    off_norms = {normalize_text(x[2]) for x in offensive_split_items}
    combined_unique_norm = sent_norms | off_norms

    # Deduplicated representative list of all unique normalized Tamil texts across DravidianCodeMix splits
    dc_unique_items: List[Tuple[str, str]] = []
    seen_dc_norms: Set[str] = set()
    dc_unique_scripts = collections.Counter()
    for uid, text in all_dc_tamil_items:
        nt = normalize_text(text)
        if nt and nt not in seen_dc_norms:
            seen_dc_norms.add(nt)
            dc_unique_items.append((uid, text))
            dc_unique_scripts[classify_script(text)] += 1

    # Check overlap between Sentiment and Offensive sets & internal cross-split overlap
    sent_split_norms = {
        sp: {normalize_text(x[2]) for x in sentiment_split_items if x[1] == sp}
        for sp in ("train", "dev", "test")
    }
    sent_cross_split = {
        "train_vs_dev_norm_overlap": len(sent_split_norms["train"] & sent_split_norms["dev"]),
        "train_vs_test_norm_overlap": len(sent_split_norms["train"] & sent_split_norms["test"]),
        "dev_vs_test_norm_overlap": len(sent_split_norms["dev"] & sent_split_norms["test"]),
    }

    refs_with_bhasha = {
        **refs,
        "bhasha_abhijnaanam_tamil": ba_ta_all_items,
    }
    dc_overlap = compute_overlap_against_refs(dc_unique_items, refs_with_bhasha, near_threshold=0.85)

    # Also summarize non-Tamil files inside zip for completeness
    other_files = sorted(
        f.name for f in dc_ext_dir.iterdir() if f.is_file() and not f.name.startswith("tamil")
    )

    dc_manifest = {
        "dataset_name": "DravidianCodeMix (Tamil-English focus)",
        "original_source": "https://github.com/bharathichezhiyan/DravidianCodeMix-Dataset",
        "archival_doi_record": "https://zenodo.org/records/4750858",
        "download_location": "data/external/raw/dravidian_codemix/",
        "archive_file": "DravidianCodeMix-2020.zip",
        "archive_sha256": sha256_file(dc_zip_path),
        "licence": "CC BY 4.0 (per Zenodo record 4750858)",
        "version_or_commit": "ee359bb86c4f1141a9eb8a4b5e6297bf9266d3ab",
        "download_date_utc": "2026-12-16",
        "granularity": "comment/sentence-level (YouTube comments)",
        "relevant_fields": ["comment_text (headerless CSV/TSV; column order varies by file)", "sentiment_or_offensive_label"],
        "tamil_files_summary": file_stats,
        "other_language_files_in_zip": other_files,
        "tamil_corpus_totals": {
            "sentiment_train_dev_test_total_rows": len(sentiment_split_items),
            "offensive_train_dev_test_total_rows": len(offensive_split_items),
            "sentiment_unique_normalized_texts": len(sent_norms),
            "offensive_unique_normalized_texts": len(off_norms),
            "overlap_sentiment_vs_offensive_normalized": len(sent_norms & off_norms),
            "combined_unique_normalized_tamil_comments": len(combined_unique_norm),
            "combined_unique_script_distribution": dict(dc_unique_scripts),
            "sentiment_cross_split_norm_overlap": sent_cross_split,
        },
        "original_label_information": (
            "Task labels are Sentiment Analysis (Positive, Negative, Mixed_feelings, unknown_state, not-Tamil) "
            "and Offensive Language Identification (Not_offensive, Offensive_Untargetede, Offensive_Targeted_Insult_*, not-Tamil). "
            "They are NOT 4-class LID labels and cannot be directly mapped to Tamil/English/Tanglish/Code-Mixed."
        ),
        "known_limitations": [
            "Headerless files with inconsistent column order (label\\ttext vs text\\tlabel) and inconsistent delimiters (\\t vs ';').",
            "High overlap between Sentiment and Offensive files (same underlying YouTube comment pool).",
            "Contains duplicate/repeated comments within and across train/dev/test splits.",
            "Social-media movie-trailer domain (not municipal civic grievances); requires human relabeling into 4 LID classes.",
        ],
        "overlap_statistics": dc_overlap,
    }
    (MANIFEST_DIR / "dravidian_codemix_manifest.json").write_text(
        json.dumps(dc_manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # =========================================================================
    # 3. IndicVoices Feasibility Manifest (NO DOWNLOAD)
    # =========================================================================
    iv_manifest = {
        "dataset_name": "AI4Bharat IndicVoices (Feasibility Check Only — NOT Downloaded)",
        "original_source": "https://huggingface.co/datasets/ai4bharat/IndicVoices",
        "download_location": None,
        "downloaded": False,
        "licence": "CC BY 4.0",
        "version_or_commit": "c96f9088f138cf89d419da7e8e643e1f05c00a87",
        "checked_date_utc": "2026-12-16",
        "access_gating": "gated: auto (requires authenticated Hugging Face account & HF_TOKEN after accepting dataset terms)",
        "tamil_config_stats": {
            "train_rows": 422963,
            "valid_rows": 5276,
            "parquet_files_count": 120,
            "total_tamil_parquet_gb": 46.38,
            "unpacked_dataset_bytes": 59159737708,
        },
        "relevant_fields": [
            "text",
            "verbatim",
            "normalized",
            "unsanitized_verbatim",
            "unsanitized_normalized",
            "scenario",
            "task_name",
            "duration",
            "lang",
        ],
        "feasibility_notes": (
            "Full Tamil config is 46.38 GB because Parquet files bundle audio arrays alongside transcripts. "
            "Feasible for text-LID / ASR-robustness evaluation ONLY via authenticated HF streaming or selective column-only "
            "sampling once HF_TOKEN terms are accepted by the user."
        ),
    }
    (MANIFEST_DIR / "indicvoices_feasibility_manifest.json").write_text(
        json.dumps(iv_manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("BA Tamil native:", len(ba_ta_native), "roman:", len(ba_ta_roman), "english:", len(ba_english_rows))
    print("BA overlap summary:", {k: (v["exact_count"], v["normalized_count"], v["near_duplicate_count"]) for k, v in ba_overlap.items()})
    print("DC unique combined Tamil comments:", len(combined_unique_norm))
    print("DC overlap summary:", {k: (v["exact_count"], v["normalized_count"], v["near_duplicate_count"]) for k, v in dc_overlap.items()})


if __name__ == "__main__":
    main()
