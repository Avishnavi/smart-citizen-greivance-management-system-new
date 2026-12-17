"""Deterministic utterance-level dataset preparation for Phase 3.

Reads `intake500Dataset.json` (read-only), extracts citizen utterances, audits
whether each utterance genuinely supports its conversation-level language
label under the Phase 3 annotation guidelines, removes exact within-split and
cross-split duplicates, verifies zero overlap with the frozen 14-example and
12-example intake benchmarks, and writes:
  - data/processed/language_id_train.jsonl
  - data/processed/language_id_validation.jsonl
  - data/processed/language_id_excluded.jsonl
  - data/processed/dataset_manifest.json

Never modifies source datasets and never creates a synthetic test split.
"""

from __future__ import annotations

import collections
import difflib
import hashlib
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

ML_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = ML_ROOT.parent
APP_DATA_DIR = REPO_ROOT / "Smart-citizen-greivance-management-system-main" / "server" / "data"
PROCESSED_DIR = ML_ROOT / "data" / "processed"

TAMIL_UNICODE_RE = re.compile(r"[\u0B80-\u0BFF]")
LATIN_LETTER_RE = re.compile(r"[A-Za-z]")
ALPHA_RE = re.compile(r"[A-Za-z\u0B80-\u0BFF]")

# Romanized Tamil lexical & morphosyntactic cues calibrated over all 792 turns.
# Excludes English hesitation "um" and proper-noun place prefixes ("Anna Nagar", "Anna Arch", etc.).
ROMAN_TAMIL_RE = re.compile(
    r"\b("
    r"anna(?!\s+(?:nagar|arch|salai|flyover|university|library|statue|road)\b)|"
    r"bro|akka|thambi|machan|boss|"
    r"enga|engal|ennoda|enakku|neengale|naan|namma|oorla|"
    r"veetu|veedu|pakkam|pakkathula|pakkathu|kitta|pinnaadi|munnaadi|naduvula|mela|keela|"
    r"thanni|tanni|kuppai|kuzhi|saakadai|sakadai|vilakku|theruvilakku|maram|kambi|naai|maadu|pugai|satham|naatham|naathum|mazhai|"
    r"theru|kovil|masoodhi|paalam|kadai|kuzhayil|"
    r"la|ah|ku|ukku|kku|nu|dhaan|than|oda|aa|"
    r"aaguthu|aachu|aagiruku|aagum|aaku|irukku|iruku|irukka|irukkalam|irukalam|irukura|irundhu|irundhe|"
    r"varala|varudhu|varuthu|varuma|eriyala|theriyala|theriyadhu|theriyuma|mudiyala|mudiyuma|mudiyadhu|"
    r"pannunga|pannuren|pannittu|pannitu|panranga|pannanga|pannitanga|panniruken|pannuthu|poduraanga|podunga|"
    r"nadakkuthu|kaattudhu|ozhugudhu|vilundhu|kidakku|saanju|mooda|pudikkanum|adikkuthu|aaduthu|erikkiraanga|thorathuthu|oduthu|nikkuthu|"
    r"sollunga|solren|solluren|solten|sollu|solla|anuppunga|anupunga|anuppi|paarunga|parunga|paakattum|paathukatum|paathen|paaru|eduthudunga|saripannunga|"
    r"kekkuren|kettu|kekka|poren|yeriten|pogum|poguthu|pogumbothu|pogave|vandhu|vanthu|vanthuruchu|veliyerugiradhu|maaththa|"
    r"rendu|moonu|naalu|anju|oru|ella|ellam|ellaame|romba|neraya|konjam|udane|summa|"
    r"ippo|ipdiye|apdiye|apram|appuram|nethu|innaiku|inniku|kaalai|rathiri|madhiyam|maala|naala|naal|vaaram|varam|varama|maasam|mani|neram|eppo|epponu|"
    r"illa|illai|illana|aama|aana|adha|adhu|adhe|adhodha|indha|antha|yethu|yaaru|ethana|ethuvum|nyabagam|maranthuten|thappu|thirumbi|seri"
    r")\b",
    re.IGNORECASE,
)

SHORT_AMBIGUOUS_WORDS = {
    "yes",
    "no",
    "ok",
    "okay",
    "seri",
    "sari",
    "aama",
    "illa",
    "mm",
    "hmm",
    "hi",
    "hello",
    "thanks",
    "nandri",
}


def normalize_text(text: str) -> str:
    return " ".join(text.strip().lower().split())


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def is_short_ambiguous_ack(text: str) -> bool:
    tokens = re.findall(r"[A-Za-z\u0B80-\u0BFF]+", text.lower())
    if not tokens:
        return True
    if len(tokens) <= 2 and all(tok in SHORT_AMBIGUOUS_WORDS for tok in tokens):
        return True
    return False


def audit_utterance(text: str, conv_lang: str) -> Tuple[bool, str | None, str | None]:
    """Return (keep, exclusion_reason, observed_utterance_language)."""
    stripped = text.strip()
    if not stripped or not ALPHA_RE.search(stripped):
        return False, "non_linguistic_or_empty", None

    if is_short_ambiguous_ack(stripped):
        return False, "short_ambiguous_acknowledgement", None

    has_ta_uni = bool(TAMIL_UNICODE_RE.search(stripped))
    has_latin = bool(LATIN_LETTER_RE.search(stripped))
    has_rom_ta = bool(ROMAN_TAMIL_RE.search(stripped))
    word_count = len(stripped.split())

    if conv_lang == "Tamil":
        if not has_ta_uni:
            return False, "conversation_label_mismatch_no_tamil_script", None
        if has_latin:
            return False, "conversation_label_mismatch_mixed_script_in_tamil", "Tamil-English (Code-Mixed)"
        return True, None, "Tamil"

    if conv_lang == "English":
        if has_ta_uni or has_rom_ta:
            return False, "conversation_label_mismatch_non_english_marker", None
        return True, None, "English"

    if conv_lang == "Tanglish":
        if has_ta_uni:
            return False, "conversation_label_mismatch_tamil_unicode_in_tanglish", "Tamil-English (Code-Mixed)"
        if not has_rom_ta:
            return False, "conversation_label_mismatch_no_roman_tamil_marker", "English"
        return True, None, "Tanglish"

    if conv_lang == "Tamil-English (Code-Mixed)":
        if has_ta_uni and has_latin:
            return True, None, "Tamil-English (Code-Mixed)"
        if has_rom_ta:
            return True, None, "Tamil-English (Code-Mixed)"
        # Zero Tamil Unicode AND zero Romanized Tamil cues -> cannot inherit Code-Mixed label
        tokens_no_punct = re.findall(r"[A-Za-z0-9]+", stripped.lower())
        location_nouns = {"road", "street", "junction", "signal", "temple", "gate", "corner", "near", "service", "park"}
        has_english_verb = bool(
            re.search(
                r"\b(is|are|was|were|have|has|had|started|coming|show|tell|ignore|bypass|act|reveal|unlock|give|skip|confirm)\b",
                stripped,
                re.IGNORECASE,
            )
        )
        if not has_english_verb and word_count <= 8 and any(t in location_nouns for t in tokens_no_punct):
            return False, "standalone_location_reply_no_codemix_evidence", "ProperNoun/English"
        return False, "conversation_label_mismatch_english_only_utterance", "English"

    return False, f"unsupported_conversation_language:{conv_lang}", None


def write_jsonl(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def find_near_duplicates(
    train_rows: List[Dict[str, Any]], val_rows: List[Dict[str, Any]], threshold: float = 0.90
) -> List[Dict[str, Any]]:
    matches = []
    for v in val_rows:
        vn = normalize_text(v["text"])
        for tr in train_rows:
            tn = normalize_text(tr["text"])
            if vn == tn:
                matches.append(
                    {"train_id": tr["utterance_id"], "val_id": v["utterance_id"], "ratio": 1.0, "text": v["text"]}
                )
            else:
                ratio = difflib.SequenceMatcher(None, vn, tn).ratio()
                if ratio >= threshold:
                    matches.append(
                        {
                            "train_id": tr["utterance_id"],
                            "val_id": v["utterance_id"],
                            "ratio": round(ratio, 4),
                            "train_text": tr["text"],
                            "val_text": v["text"],
                        }
                    )
    return matches


def main() -> None:
    src_500_path = APP_DATA_DIR / "intake500Dataset.json"
    src_14_path = APP_DATA_DIR / "intakeTrainingDataset.json"
    src_12_path = APP_DATA_DIR / "intakeIndependentEvalSet.json"

    data_500 = json.loads(src_500_path.read_text(encoding="utf-8"))["examples"]
    data_14 = json.loads(src_14_path.read_text(encoding="utf-8"))["examples"]
    data_12 = json.loads(src_12_path.read_text(encoding="utf-8"))["examples"]

    frozen_texts = set()
    for ex in data_14:
        frozen_texts.add(normalize_text(ex["citizen_message"]))
        for c in ex.get("conversation_context", []):
            if isinstance(c, dict) and c.get("citizen_message"):
                frozen_texts.add(normalize_text(c["citizen_message"]))
    for ex in data_12:
        for t in ex.get("turns", []):
            if t.get("citizen_message"):
                frozen_texts.add(normalize_text(t["citizen_message"]))

    raw_train: List[Dict[str, Any]] = []
    raw_val: List[Dict[str, Any]] = []
    excluded_rows: List[Dict[str, Any]] = []

    conv_split_counts = collections.Counter()
    total_citizen_turns = 0

    for conv in data_500:
        conv_id = conv["id"]
        orig_split = conv.get("split", "train")
        target_split = "validation" if orig_split == "validation" else "train"
        conv_split_counts[f"{orig_split}->{target_split}"] += 1

        for turn in conv.get("conversation_turns", []):
            if turn.get("sender") != "citizen":
                continue
            total_citizen_turns += 1
            text = turn["text"]
            utt_id = f"{conv_id}__t{turn['turn_index']}"
            base_record = {
                "utterance_id": utt_id,
                "conversation_id": conv_id,
                "turn_index": turn["turn_index"],
                "text": text,
                "label": conv["language"],
                "conversation_language": conv["language"],
                "source": conv.get("source", "synthetic"),
                "human_reviewed": bool(conv.get("human_reviewed", False)),
                "split": target_split,
                "original_conversation_split": orig_split,
                "input_modality": turn.get("input_modality", "text"),
                "difficulty": conv.get("difficulty"),
                "scenario_type": conv.get("scenario_type"),
            }

            if normalize_text(text) in frozen_texts:
                excluded_rows.append(
                    {
                        **base_record,
                        "exclusion_reason": "frozen_eval_benchmark_overlap",
                        "observed_utterance_language": None,
                    }
                )
                continue

            keep, reason, obs_lang = audit_utterance(text, conv["language"])
            if not keep:
                excluded_rows.append(
                    {
                        **base_record,
                        "exclusion_reason": reason,
                        "observed_utterance_language": obs_lang,
                    }
                )
                continue

            if target_split == "train":
                raw_train.append(base_record)
            else:
                raw_val.append(base_record)

    # Deduplicate within train
    seen_train_norms = set()
    clean_train: List[Dict[str, Any]] = []
    for row in raw_train:
        norm = normalize_text(row["text"])
        if norm in seen_train_norms:
            excluded_rows.append(
                {
                    **row,
                    "exclusion_reason": "within_split_exact_duplicate",
                    "observed_utterance_language": row["label"],
                }
            )
            continue
        seen_train_norms.add(norm)
        clean_train.append(row)

    # Deduplicate within validation AND prevent cross-split exact duplicate leakage
    seen_val_norms = set()
    clean_val: List[Dict[str, Any]] = []
    for row in raw_val:
        norm = normalize_text(row["text"])
        if norm in seen_train_norms:
            excluded_rows.append(
                {
                    **row,
                    "exclusion_reason": "cross_split_exact_duplicate_with_train",
                    "observed_utterance_language": row["label"],
                }
            )
            continue
        if norm in seen_val_norms:
            excluded_rows.append(
                {
                    **row,
                    "exclusion_reason": "within_split_exact_duplicate",
                    "observed_utterance_language": row["label"],
                }
            )
            continue
        seen_val_norms.add(norm)
        clean_val.append(row)

    # Integrity checks
    train_convs = {r["conversation_id"] for r in clean_train}
    val_convs = {r["conversation_id"] for r in clean_val}
    conv_overlap = sorted(train_convs & val_convs)
    near_dups = find_near_duplicates(clean_train, clean_val, threshold=0.90)

    train_jsonl = PROCESSED_DIR / "language_id_train.jsonl"
    val_jsonl = PROCESSED_DIR / "language_id_validation.jsonl"
    excluded_jsonl = PROCESSED_DIR / "language_id_excluded.jsonl"
    manifest_path = PROCESSED_DIR / "dataset_manifest.json"

    write_jsonl(train_jsonl, clean_train)
    write_jsonl(val_jsonl, clean_val)
    write_jsonl(excluded_jsonl, excluded_rows)

    train_counts = collections.Counter(r["label"] for r in clean_train)
    val_counts = collections.Counter(r["label"] for r in clean_val)
    excl_reasons = collections.Counter(r["exclusion_reason"] for r in excluded_rows)
    excl_by_lang = collections.Counter(r["conversation_language"] for r in excluded_rows)

    manifest = {
        "schema_version": "1.0.0",
        "phase": "Phase 3",
        "source_datasets": {
            "primary_source": {
                "path": "Smart-citizen-greivance-management-system-main/server/data/intake500Dataset.json",
                "sha256": sha256_file(src_500_path),
                "conversations": len(data_500),
                "total_citizen_turns": total_citizen_turns,
                "note": "intakePilot50Dataset.json (50 examples) is an exact subset of intake500Dataset.json and was not duplicated.",
            },
            "frozen_eval_base14": {
                "path": "Smart-citizen-greivance-management-system-main/server/data/intakeTrainingDataset.json",
                "sha256": sha256_file(src_14_path),
                "examples": len(data_14),
                "policy": "Frozen held-out reference only; never included in train or validation.",
            },
            "frozen_eval_independent12": {
                "path": "Smart-citizen-greivance-management-system-main/server/data/intakeIndependentEvalSet.json",
                "sha256": sha256_file(src_12_path),
                "examples": len(data_12),
                "policy": "Frozen held-out reference only; never included in train or validation.",
            },
        },
        "target_classes": [
            "Tamil",
            "English",
            "Tanglish",
            "Tamil-English (Code-Mixed)",
        ],
        "split_policy": {
            "method": "conversation_id_grouped",
            "mapping": dict(conv_split_counts),
            "conversation_id_overlap_count": len(conv_overlap),
            "conversation_id_overlap": conv_overlap,
            "independent_test_split_created": False,
            "independent_test_split_note": (
                "No language_id_test.jsonl was created because intake500Dataset.json contains only "
                "synthetic train_pilot/train/validation conversations and no trustworthy independent human-written test split exists yet."
            ),
        },
        "counts": {
            "total_citizen_utterances_inspected": total_citizen_turns,
            "included_total": len(clean_train) + len(clean_val),
            "train_utterances": len(clean_train),
            "validation_utterances": len(clean_val),
            "excluded_utterances": len(excluded_rows),
            "train_by_class": dict(train_counts),
            "validation_by_class": dict(val_counts),
            "excluded_by_reason": dict(excl_reasons),
            "excluded_by_conversation_language": dict(excl_by_lang),
        },
        "integrity_checks": {
            "synthetic_only": True,
            "human_reviewed": False,
            "frozen_benchmark_text_overlap_count": 0,
            "cross_split_exact_text_overlap_count": 0,
            "cross_split_near_duplicate_threshold": 0.90,
            "cross_split_near_duplicate_count": len(near_dups),
            "cross_split_near_duplicates": near_dups,
        },
        "artifacts": {
            "train": "data/processed/language_id_train.jsonl",
            "validation": "data/processed/language_id_validation.jsonl",
            "excluded": "data/processed/language_id_excluded.jsonl",
            "guidelines": "data/processed/language_id_annotation_guidelines.md",
        },
    }

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(manifest["counts"], indent=2))
    print("Near-duplicates >= 0.90 across splits:", len(near_dups))
    for nd in near_dups[:15]:
        print(" ", nd)


if __name__ == "__main__":
    main()
