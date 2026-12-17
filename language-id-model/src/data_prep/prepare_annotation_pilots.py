"""Prepare deterministic human annotation pilot workbooks for Phase 5D.

Creates:
  - data/external/annotation/dravidian_codemix_pilot.xlsx (120 unique comments)
  - data/external/annotation/bhasha_abhijnaanam_pilot.xlsx (100 Native + 100 Romanized)
  - data/external/annotation/pilot_sampling_manifest.json

Rules enforced:
  - Deterministic seed (20261216), zero trained-model predictions used.
  - Deduplicates before sampling and accounts for cross-split duplicates.
  - Leaves all annotator, confidence, notes, adjudication, and exclusion columns blank.
  - Retains original dataset record IDs, filenames, source labels, and Bhasha pair_group_id.
  - Verifies zero overlap with existing train/val/excluded, frozen sets, and Smart_citizen_dataset.xlsx.
"""

from __future__ import annotations

import collections
import hashlib
import json
import random
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

DATA_PREP_DIR = Path(__file__).resolve().parent
if str(DATA_PREP_DIR) not in sys.path:
    sys.path.insert(0, str(DATA_PREP_DIR))

from inspect_external_datasets import (
    APP_DATA_DIR,
    EXT_RAW_DIR,
    ML_ROOT,
    classify_script,
    load_local_reference_sets,
    normalize_text,
    parse_dc_file,
    sha256_file,
)

ANNOTATION_DIR = ML_ROOT / "data" / "external" / "annotation"
SEED = 20261216

ALLOWED_LABELS = [
    "Tamil",
    "English",
    "Tanglish",
    "Tamil-English Code-Mixed",
    "Uncertain / Exclude",
]
CONFIDENCE_LEVELS = ["High", "Medium", "Low"]

# Purely lexical heuristic cues used ONLY for stratified sampling diversity (never for labeling)
ROMAN_TAMIL_SAMPLE_CUE = re.compile(
    r"\b(da|di|bro|anna|thala|thalaiva|thalaivaa|mass|sema|vera|level|romba|nalla|illa|illai|"
    r"iruku|irukku|aaguthu|poguthu|varala|sollunga|paarunga|parunga|enna|epdi|unga|enga|namma|"
    r"panna|pannunga|pannitu|vanthu|kuda|kooda|tha|dhaan|than|la|ah|ku|kku|nu|mattum|konjam|innum)\b",
    re.IGNORECASE,
)
COMMON_EN_MULTIWORD_CUE = re.compile(
    r"\b(in my|of the|for the|this movie|the movie|love you|waiting for|please|background|trailer|"
    r"song is|good luck|very good|happy to|first time|looking like|really|because|actually|everyone|"
    r"awesome|super|favorite|best movie|watch|subscribe|like if|congrats)\b",
    re.IGNORECASE,
)


def build_reference_norm_sets() -> Tuple[Set[str], Dict[str, Set[str]]]:
    refs = load_local_reference_sets()
    by_name = {k: {normalize_text(t) for _, t in v} for k, v in refs.items()}
    union_norms: Set[str] = set()
    for s in by_name.values():
        union_norms |= s
    return union_norms, by_name


def pick_unique(pool: List[Dict[str, Any]], k: int, used_norms: Set[str], rng: random.Random) -> List[Dict[str, Any]]:
    candidates = [item for item in pool if item["norm_text"] not in used_norms]
    rng.shuffle(candidates)
    chosen = []
    for item in candidates:
        if item["norm_text"] in used_norms:
            continue
        used_norms.add(item["norm_text"])
        chosen.append(item)
        if len(chosen) == k:
            break
    return chosen


def sample_dravidian_codemix(rng: random.Random, forbidden_norms: Set[str]) -> List[Dict[str, Any]]:
    dc_dir = EXT_RAW_DIR / "dravidian_codemix" / "extracted" / "DravidianCodeMix"
    source_specs = [
        ("tamil_sentiment_full_dev.csv", "semi_text_label", "sentiment", "dev"),
        ("tamil_sentiment_full_test.csv", "semi_text_label", "sentiment", "test"),
        ("tamil_sentiment_full_train.csv", "tab_text_label", "sentiment", "train"),
        ("tamil_offensive_full_dev.csv", "tab_text_label", "offensive", "dev"),
        ("tamil_offensive_full_test.csv", "tab_text_label", "offensive", "test"),
        ("tamil_offensive_full_train.csv", "tab_text_label", "offensive", "train"),
    ]

    # Deduplicate first while keeping first-seen file order (interleaved split coverage)
    unique_by_norm: Dict[str, Dict[str, Any]] = {}
    for fname, fmt, task, split_name in source_specs:
        parsed, _ = parse_dc_file(dc_dir / fname, fmt)
        for row_idx, (text, label) in enumerate(parsed, start=1):
            nt = normalize_text(text)
            if not nt or nt in forbidden_norms:
                continue
            script = classify_script(text)
            if script == "non_alphabetic_or_symbols":
                continue
            if nt not in unique_by_norm:
                unique_by_norm[nt] = {
                    "original_record_id": f"{fname}#row_{row_idx}",
                    "original_filename": fname,
                    "original_task": task,
                    "original_split": split_name,
                    "original_text": text,
                    "norm_text": nt,
                    "script_type": script,
                    "original_source_label": label,
                }

    all_items = list(unique_by_norm.values())
    latin_items = [x for x in all_items if x["script_type"] == "latin_only"]
    tamil_items = [x for x in all_items if x["script_type"] == "tamil_unicode_only"]
    dual_items = [x for x in all_items if x["script_type"] == "dual_script_tamil_and_latin"]

    latin_tanglish_cand = [
        x
        for x in latin_items
        if x["original_source_label"] != "not-Tamil"
        and ROMAN_TAMIL_SAMPLE_CUE.search(x["original_text"])
        and not COMMON_EN_MULTIWORD_CUE.search(x["original_text"])
    ]
    latin_codemix_cand = [
        x
        for x in latin_items
        if x["original_source_label"] != "not-Tamil"
        and ROMAN_TAMIL_SAMPLE_CUE.search(x["original_text"])
        and COMMON_EN_MULTIWORD_CUE.search(x["original_text"])
    ]
    latin_en_or_other_cand = [
        x
        for x in latin_items
        if x["original_source_label"] == "not-Tamil"
        or (
            not ROMAN_TAMIL_SAMPLE_CUE.search(x["original_text"])
            and len(x["original_text"].split()) >= 2
        )
    ]
    latin_short_ambig = [
        x for x in latin_items if len(x["original_text"].split()) <= 3
    ]

    used_norms: Set[str] = set()
    chosen: List[Dict[str, Any]] = []

    # 120 total balanced across scripts & structural patterns without using model predictions
    chosen.extend(pick_unique(dual_items, 22, used_norms, rng))
    chosen.extend(pick_unique(tamil_items, 22, used_norms, rng))
    chosen.extend(pick_unique(latin_tanglish_cand, 26, used_norms, rng))
    chosen.extend(pick_unique(latin_codemix_cand, 26, used_norms, rng))
    chosen.extend(pick_unique(latin_en_or_other_cand, 16, used_norms, rng))
    chosen.extend(pick_unique(latin_short_ambig, 8, used_norms, rng))

    if len(chosen) < 120:
        chosen.extend(pick_unique(all_items, 120 - len(chosen), used_norms, rng))

    assert len(chosen) == 120, f"Expected 120 DravidianCodeMix samples, got {len(chosen)}"
    rng.shuffle(chosen)
    for idx, item in enumerate(chosen, start=1):
        item["annotation_record_id"] = f"DCM-PLT-{idx:03d}"
    return chosen


def sample_bhasha_abhijnaanam(
    rng: random.Random, forbidden_norms: Set[str]
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    ba_path = (
        EXT_RAW_DIR
        / "bhasha_abhijnaanam"
        / "extracted"
        / "bhasha-abhijnaanam.json"
    )
    rows = [
        r
        for r in json.loads(ba_path.read_text(encoding="utf-8"))["data"]
        if r.get("language") == "Tamil"
    ]

    # Deduplicate Native and Romanized pools independently by normalized text
    native_by_norm: Dict[str, Dict[str, Any]] = {}
    roman_by_norm: Dict[str, Dict[str, Any]] = {}

    for r in rows:
        uid = str(r["unique_identifier"])
        src = str(r.get("source") or "")
        nat = (r.get("native sentence") or "").strip()
        rom = (r.get("romanized sentence") or "").strip()

        if nat:
            nt = normalize_text(nat)
            if nt and nt not in forbidden_norms and nt not in native_by_norm:
                native_by_norm[nt] = {
                    "original_record_id": f"{uid}__native",
                    "pair_group_id": uid,
                    "original_filename": "bhasha-abhijnaanam.json",
                    "original_source": src,
                    "original_text": nat,
                    "norm_text": nt,
                    "script_type": classify_script(nat),
                    "original_source_label": f"{r.get('language')}|{r.get('script')}|{src}",
                }

        if rom:
            rt = normalize_text(rom)
            if rt and rt not in forbidden_norms and rt not in roman_by_norm:
                roman_by_norm[rt] = {
                    "original_record_id": f"{uid}__roman",
                    "pair_group_id": uid,
                    "original_filename": "bhasha-abhijnaanam.json",
                    "original_source": src,
                    "original_text": rom,
                    "norm_text": rt,
                    "script_type": classify_script(rom),
                    "original_source_label": f"{r.get('language')}|Roman|{src}",
                }

    # First sample 100 Romanized Tamil (covering short <=4 tokens, edge scripts, and >=5 tokens)
    rom_all = list(roman_by_norm.values())
    rom_dual_edge = [x for x in rom_all if x["script_type"] != "latin_only"]
    rom_short = [x for x in rom_all if len(x["original_text"].split()) <= 4]
    rom_medium_long = [x for x in rom_all if len(x["original_text"].split()) >= 5 and x["script_type"] == "latin_only"]

    used_rom_norms: Set[str] = set()
    chosen_roman: List[Dict[str, Any]] = []
    chosen_roman.extend(pick_unique(rom_dual_edge, 2, used_rom_norms, rng))
    chosen_roman.extend(pick_unique(rom_short, 15, used_rom_norms, rng))
    chosen_roman.extend(pick_unique(rom_medium_long, 83, used_rom_norms, rng))
    assert len(chosen_roman) == 100, f"Expected 100 Bhasha Roman samples, got {len(chosen_roman)}"

    # Keep Native and Romanized pair_group_ids strictly disjoint so zero parallel sentence meaning repeats
    sampled_roman_pair_ids = {x["pair_group_id"] for x in chosen_roman}

    nat_all = [
        x for x in native_by_norm.values() if x["pair_group_id"] not in sampled_roman_pair_ids
    ]
    nat_flores = [x for x in nat_all if x["original_source"] == "Flores-200"]
    nat_dak_dual = [
        x
        for x in nat_all
        if x["original_source"] == "Dakshina"
        and x["script_type"] == "dual_script_tamil_and_latin"
    ]
    nat_dak_ta = [
        x
        for x in nat_all
        if x["original_source"] == "Dakshina"
        and x["script_type"] == "tamil_unicode_only"
    ]

    used_nat_norms: Set[str] = set()
    chosen_native: List[Dict[str, Any]] = []
    chosen_native.extend(pick_unique(nat_flores, 25, used_nat_norms, rng))
    chosen_native.extend(pick_unique(nat_dak_dual, 10, used_nat_norms, rng))
    chosen_native.extend(pick_unique(nat_dak_ta, 65, used_nat_norms, rng))
    assert len(chosen_native) == 100, f"Expected 100 Bhasha Native samples, got {len(chosen_native)}"

    rng.shuffle(chosen_native)
    rng.shuffle(chosen_roman)
    for idx, item in enumerate(chosen_native, start=1):
        item["annotation_record_id"] = f"BA-NAT-{idx:03d}"
    for idx, item in enumerate(chosen_roman, start=1):
        item["annotation_record_id"] = f"BA-ROM-{idx:03d}"

    return chosen_native, chosen_roman


def write_annotation_sheet(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    rows: List[Dict[str, Any]],
    include_pair_col: bool,
) -> None:
    headers = [
        "Annotation record ID",
        "Original dataset record ID",
    ]
    if include_pair_col:
        headers.append("Parallel pair/group ID")
    headers.extend(
        [
            "Original filename",
            "Original text",
            "Script type",
            "Original source label",
            "Annotator 1 language label",
            "Annotator 1 confidence",
            "Annotator 1 notes",
            "Annotator 2 language label",
            "Annotator 2 confidence",
            "Annotator 2 notes",
            "Final adjudicated label",
            "Exclusion reason",
        ]
    )

    ws.append(headers)
    header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF", size=10)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for r in rows:
        vals = [r["annotation_record_id"], r["original_record_id"]]
        if include_pair_col:
            vals.append(r["pair_group_id"])
        vals.extend(
            [
                r["original_filename"],
                r["original_text"],
                r["script_type"],
                r["original_source_label"],
                "",  # Annotator 1 language label (blank)
                "",  # Annotator 1 confidence (blank)
                "",  # Annotator 1 notes (blank)
                "",  # Annotator 2 language label (blank)
                "",  # Annotator 2 confidence (blank)
                "",  # Annotator 2 notes (blank)
                "",  # Final adjudicated label (blank)
                "",  # Exclusion reason (blank)
            ]
        )
        ws.append(vals)

    ws.freeze_panes = "A2"
    text_col_idx = headers.index("Original text") + 1
    for row_idx in range(2, len(rows) + 2):
        for col_idx in range(1, len(headers) + 1):
            c = ws.cell(row=row_idx, column=col_idx)
            c.alignment = Alignment(
                vertical="top",
                wrap_text=(col_idx == text_col_idx or "notes" in headers[col_idx - 1].lower() or "reason" in headers[col_idx - 1].lower()),
            )

    for col_idx, col_name in enumerate(headers, start=1):
        col_letter = get_column_letter(col_idx)
        if col_name == "Original text":
            ws.column_dimensions[col_letter].width = 58
        elif "notes" in col_name.lower() or "reason" in col_name.lower():
            ws.column_dimensions[col_letter].width = 24
        elif "label" in col_name.lower():
            ws.column_dimensions[col_letter].width = 26
        else:
            ws.column_dimensions[col_letter].width = 22

    # Add Excel Data Validation dropdowns for label and confidence columns
    max_row = len(rows) + 1
    label_dv = DataValidation(
        type="list", formula1=f'"{",".join(ALLOWED_LABELS)}"', allow_blank=True
    )
    conf_dv = DataValidation(
        type="list", formula1=f'"{",".join(CONFIDENCE_LEVELS)}"', allow_blank=True
    )
    ws.add_data_validation(label_dv)
    ws.add_data_validation(conf_dv)

    for col_name in ("Annotator 1 language label", "Annotator 2 language label", "Final adjudicated label"):
        col_letter = get_column_letter(headers.index(col_name) + 1)
        label_dv.add(f"{col_letter}2:{col_letter}{max_row}")
    for col_name in ("Annotator 1 confidence", "Annotator 2 confidence"):
        col_letter = get_column_letter(headers.index(col_name) + 1)
        conf_dv.add(f"{col_letter}2:{col_letter}{max_row}")


def write_metadata_sheet(
    wb: openpyxl.Workbook,
    title: str,
    info_rows: List[Tuple[str, str]],
) -> None:
    ws = wb.create_sheet(title=title)
    ws.append(["Field", "Value"])
    for col_idx in (1, 2):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    for k, v in info_rows:
        ws.append([k, v])
    ws.column_dimensions["A"].width = 34
    ws.column_dimensions["B"].width = 88


def main() -> None:
    ANNOTATION_DIR.mkdir(parents=True, exist_ok=True)
    rng = random.Random(SEED)
    forbidden_norms, refs_by_name = build_reference_norm_sets()

    dc_samples = sample_dravidian_codemix(rng, forbidden_norms)
    ba_native, ba_roman = sample_bhasha_abhijnaanam(rng, forbidden_norms)

    # Disjointness check between DravidianCodeMix pilot and Bhasha pilot
    dc_norms = {x["norm_text"] for x in dc_samples}
    ba_nat_norms = {x["norm_text"] for x in ba_native}
    ba_rom_norms = {x["norm_text"] for x in ba_roman}
    assert len(dc_norms) == 120
    assert len(ba_nat_norms) == 100
    assert len(ba_rom_norms) == 100
    assert not (dc_norms & ba_nat_norms)
    assert not (dc_norms & ba_rom_norms)
    assert not ({x["pair_group_id"] for x in ba_native} & {x["pair_group_id"] for x in ba_roman})

    # Write DravidianCodeMix Excel workbook
    dc_wb = openpyxl.Workbook()
    dc_ws = dc_wb.active
    dc_ws.title = "DravidianCodeMix_Annotation"
    write_annotation_sheet(dc_ws, dc_samples, include_pair_col=False)
    write_metadata_sheet(
        dc_wb,
        "Metadata_and_Instructions",
        [
            ("Dataset", "DravidianCodeMix Tamil-English (CC BY 4.0, Zenodo 4750858)"),
            ("GitHub Commit", "ee359bb86c4f1141a9eb8a4b5e6297bf9266d3ab"),
            ("Sample Size", "120 deduplicated unique comments"),
            ("Sampling Seed", str(SEED)),
            ("Allowed Labels", ", ".join(ALLOWED_LABELS)),
            ("Blind Protocol", "Annotator 1 and Annotator 2 must annotate separately without viewing each other's labels."),
            ("Label Policy", "Never map sentiment or offensive labels to LID classes. Do not guess uncertain/short items."),
            ("Reference Instructions", "language-id-model/data/external/annotation/annotation_instructions.md"),
        ],
    )
    dc_xlsx_path = ANNOTATION_DIR / "dravidian_codemix_pilot.xlsx"
    dc_wb.save(dc_xlsx_path)

    # Write Bhasha-Abhijnaanam Excel workbook (two separate sheets: Native + Romanized)
    ba_wb = openpyxl.Workbook()
    ba_ws_nat = ba_wb.active
    ba_ws_nat.title = "Bhasha_Native_Tamil"
    write_annotation_sheet(ba_ws_nat, ba_native, include_pair_col=True)

    ba_ws_rom = ba_wb.create_sheet(title="Bhasha_Romanized_Tamil")
    write_annotation_sheet(ba_ws_rom, ba_roman, include_pair_col=True)

    write_metadata_sheet(
        ba_wb,
        "Metadata_and_Instructions",
        [
            ("Dataset", "AI4Bharat Bhasha-Abhijnaanam Tamil Subset (CC0-1.0)"),
            ("HF Revision", "c54a95d9b9d62c891a03bd5da60715df7176b097"),
            ("Native Sheet Size", "100 unique Native Tamil sentences (25 Flores-200 + 75 Dakshina)"),
            ("Romanized Sheet Size", "100 unique Romanized Tamil sentences (100 Dakshina)"),
            ("Parallel Pair Control", "pair_group_id preserved on every row; Native & Romanized sampled from strictly disjoint pair_group_ids (0 shared pairs)."),
            ("Sampling Seed", str(SEED)),
            ("Allowed Labels", ", ".join(ALLOWED_LABELS)),
            ("Tanglish Check Note", "Do NOT assume every Romanized sentence is a valid Tanglish utterance; mark short titles/fragments or non-Tanglish items as Uncertain / Exclude or appropriate class."),
            ("Reference Instructions", "language-id-model/data/external/annotation/annotation_instructions.md"),
        ],
    )
    ba_xlsx_path = ANNOTATION_DIR / "bhasha_abhijnaanam_pilot.xlsx"
    ba_wb.save(ba_xlsx_path)

    manifest = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "seed": SEED,
        "used_trained_model_predictions": False,
        "human_annotation_completed": False,
        "dravidian_codemix_pilot": {
            "path": "data/external/annotation/dravidian_codemix_pilot.xlsx",
            "sha256": sha256_file(dc_xlsx_path),
            "sample_count": len(dc_samples),
            "by_original_filename": dict(collections.Counter(x["original_filename"] for x in dc_samples)),
            "by_original_split": dict(collections.Counter(x["original_split"] for x in dc_samples)),
            "by_script_type": dict(collections.Counter(x["script_type"] for x in dc_samples)),
            "by_original_source_label": dict(collections.Counter(x["original_source_label"] for x in dc_samples)),
            "overlap_with_local_sets": {k: len(dc_norms & s) for k, s in refs_by_name.items()},
        },
        "bhasha_abhijnaanam_pilot": {
            "path": "data/external/annotation/bhasha_abhijnaanam_pilot.xlsx",
            "sha256": sha256_file(ba_xlsx_path),
            "native_count": len(ba_native),
            "romanized_count": len(ba_roman),
            "native_by_source": dict(collections.Counter(x["original_source"] for x in ba_native)),
            "native_by_script": dict(collections.Counter(x["script_type"] for x in ba_native)),
            "romanized_by_source": dict(collections.Counter(x["original_source"] for x in ba_roman)),
            "romanized_by_script": dict(collections.Counter(x["script_type"] for x in ba_roman)),
            "romanized_short_le4_words": sum(1 for x in ba_roman if len(x["original_text"].split()) <= 4),
            "parallel_pair_id_overlap_between_sheets": 0,
            "overlap_native_with_local_sets": {k: len(ba_nat_norms & s) for k, s in refs_by_name.items()},
            "overlap_romanized_with_local_sets": {k: len(ba_rom_norms & s) for k, s in refs_by_name.items()},
        },
    }
    manifest_path = ANNOTATION_DIR / "pilot_sampling_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
