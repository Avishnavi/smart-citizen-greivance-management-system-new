"""Evaluate official AI4Bharat IndicLID v1.0 baseline on clean Phase 3 splits.

Evaluates:
  1. Clean utterance pool derived from intake500Dataset.json (train + validation).
  2. Validation split separately (122 utterances).
  3. Frozen 14-example and 12-example intake evaluation benchmarks (strictly read-only).

Never modifies source datasets and never tunes any thresholds on frozen benchmarks.
Saves per-utterance predictions to reports/phase3_baseline_predictions.jsonl and
summary metrics to reports/phase3_baseline_metrics.json.
"""

from __future__ import annotations

import collections
import json
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any, Dict, List

ML_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = ML_ROOT.parent
APP_DATA_DIR = REPO_ROOT / "Smart-citizen-greivance-management-system-main" / "server" / "data"
PROCESSED_DIR = ML_ROOT / "data" / "processed"
REPORTS_DIR = ML_ROOT / "reports"
INFERENCE_DIR = ML_ROOT / "src" / "inference"

if str(INFERENCE_DIR) not in sys.path:
    sys.path.insert(0, str(INFERENCE_DIR))

from indiclid_wrapper import IndicLIDBaseline

TARGET_CLASSES = [
    "Tamil",
    "English",
    "Tanglish",
    "Tamil-English (Code-Mixed)",
]

PRED_COLUMNS = TARGET_CLASSES + ["Unmapped_NonTarget"]


def map_indiclid_to_4class(indiclid_label: str) -> str:
    """Explicit documented mapping from IndicLID labels to our 4-class taxonomy.

    - tam_Tamil -> Tamil
    - eng_Latn  -> English
    - tam_Latn  -> Tanglish (candidate Romanized Tamil; IndicLID lacks Code-Mixed)
    - All other Indic labels and 'other' -> Unmapped_NonTarget
    """
    if indiclid_label == "tam_Tamil":
        return "Tamil"
    if indiclid_label == "eng_Latn":
        return "English"
    if indiclid_label == "tam_Latn":
        return "Tanglish"
    return "Unmapped_NonTarget"


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def compute_classification_metrics(
    records: List[Dict[str, Any]], classes: List[str]
) -> Dict[str, Any]:
    total = len(records)
    correct = sum(1 for r in records if r["expected_label"] == r["mapped_4class_prediction"])
    accuracy = correct / total if total else 0.0

    per_class: Dict[str, Dict[str, Any]] = {}
    macro_p = []
    macro_r = []
    macro_f1 = []

    for cls in classes:
        tp = sum(
            1
            for r in records
            if r["expected_label"] == cls and r["mapped_4class_prediction"] == cls
        )
        fp = sum(
            1
            for r in records
            if r["expected_label"] != cls and r["mapped_4class_prediction"] == cls
        )
        fn = sum(
            1
            for r in records
            if r["expected_label"] == cls and r["mapped_4class_prediction"] != cls
        )
        support = tp + fn
        precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        recall = tp / support if support > 0 else 0.0
        f1 = (
            2 * precision * recall / (precision + recall)
            if (precision + recall) > 0
            else 0.0
        )
        per_class[cls] = {
            "support": support,
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "f1": round(f1, 4),
        }
        macro_p.append(precision)
        macro_r.append(recall)
        macro_f1.append(f1)

    n_cls = len(classes) if classes else 1
    confusion_4class = {
        true_cls: {
            pred_cls: sum(
                1
                for r in records
                if r["expected_label"] == true_cls
                and r["mapped_4class_prediction"] == pred_cls
            )
            for pred_cls in PRED_COLUMNS
        }
        for true_cls in classes
    }

    raw_label_breakdown = {
        true_cls: dict(
            collections.Counter(
                r["indiclid_raw_label"]
                for r in records
                if r["expected_label"] == true_cls
            ).most_common()
        )
        for true_cls in classes
    }

    stage_counts = dict(collections.Counter(r["model_stage"] for r in records))

    native_records = [r for r in records if r["expected_label"] == "Tamil"]
    roman_records = [r for r in records if r["expected_label"] != "Tamil"]
    native_acc = (
        sum(1 for r in native_records if r["is_correct_4class"]) / len(native_records)
        if native_records
        else 0.0
    )
    roman_acc = (
        sum(1 for r in roman_records if r["is_correct_4class"]) / len(roman_records)
        if roman_records
        else 0.0
    )

    return {
        "evaluated_samples": total,
        "correct_4class": correct,
        "accuracy_4class": round(accuracy, 4),
        "macro_precision": round(sum(macro_p) / n_cls, 4),
        "macro_recall": round(sum(macro_r) / n_cls, 4),
        "macro_f1": round(sum(macro_f1) / n_cls, 4),
        "per_class": per_class,
        "native_script_breakdown": {
            "samples": len(native_records),
            "correct": sum(1 for r in native_records if r["is_correct_4class"]),
            "accuracy": round(native_acc, 4),
        },
        "roman_and_mixed_breakdown": {
            "samples": len(roman_records),
            "correct_4class": sum(1 for r in roman_records if r["is_correct_4class"]),
            "accuracy_4class": round(roman_acc, 4),
        },
        "model_stage_counts": stage_counts,
        "confusion_matrix_4class": confusion_4class,
        "raw_indiclid_label_breakdown": raw_label_breakdown,
    }


def evaluate_records(
    model: IndicLIDBaseline, items: List[Dict[str, Any]], dataset_group: str
) -> List[Dict[str, Any]]:
    preds = model.batch_predict([x["text"] for x in items], batch_size=16)
    evaluated: List[Dict[str, Any]] = []
    for item, pred in zip(items, preds):
        mapped = map_indiclid_to_4class(pred.predicted_label)
        expected = item["label"]
        is_correct = mapped == expected
        evaluated.append(
            {
                "dataset_group": dataset_group,
                "utterance_id": item["utterance_id"],
                "conversation_id": item["conversation_id"],
                "turn_index": item["turn_index"],
                "split": item.get("split", dataset_group),
                "text": item["text"],
                "expected_label": expected,
                "indiclid_raw_label": pred.predicted_label,
                "mapped_4class_prediction": mapped,
                "is_correct_4class": is_correct,
                "model_stage": pred.model_used,
                "confidence_or_score": round(pred.confidence_or_score, 4),
                "score_type": pred.score_type,
                "latin_char_ratio": round(pred.latin_char_ratio, 4),
                "ftr_candidate_label": pred.ftr_candidate_label,
                "ftr_candidate_prob": (
                    round(pred.ftr_candidate_prob, 4)
                    if pred.ftr_candidate_prob is not None
                    else None
                ),
                "bert_raw_logit": (
                    round(pred.bert_raw_logit, 4)
                    if pred.bert_raw_logit is not None
                    else None
                ),
                "bert_softmax_prob": (
                    round(pred.bert_softmax_prob, 4)
                    if pred.bert_softmax_prob is not None
                    else None
                ),
                "scenario_type": item.get("scenario_type"),
                "input_modality": item.get("input_modality"),
            }
        )
    return evaluated


def load_frozen_benchmarks() -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    d14 = json.loads(
        (APP_DATA_DIR / "intakeTrainingDataset.json").read_text(encoding="utf-8")
    )["examples"]
    frozen_14 = [
        {
            "utterance_id": f"{ex['id']}__msg",
            "conversation_id": ex["id"],
            "turn_index": 1,
            "text": ex["citizen_message"],
            "label": ex["language"],
            "split": "frozen_base14",
            "scenario_type": ex.get("scenario_type"),
            "input_modality": "text",
        }
        for ex in d14
    ]

    d12 = json.loads(
        (APP_DATA_DIR / "intakeIndependentEvalSet.json").read_text(encoding="utf-8")
    )["examples"]
    frozen_12_turns = []
    for ex in d12:
        for idx, t in enumerate(ex.get("turns", []), start=1):
            frozen_12_turns.append(
                {
                    "utterance_id": f"{ex['id']}__t{idx}",
                    "conversation_id": ex["id"],
                    "turn_index": idx,
                    "text": t["citizen_message"],
                    "label": ex["expected_language"],
                    "split": "frozen_independent12",
                    "scenario_type": ex.get("scenario_type"),
                    "input_modality": "text",
                }
            )
    return frozen_14, frozen_12_turns


def main() -> None:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    train_rows = load_jsonl(PROCESSED_DIR / "language_id_train.jsonl")
    val_rows = load_jsonl(PROCESSED_DIR / "language_id_validation.jsonl")
    manifest = json.loads(
        (PROCESSED_DIR / "dataset_manifest.json").read_text(encoding="utf-8")
    )
    frozen_14, frozen_12_turns = load_frozen_benchmarks()

    print("Loading IndicLIDBaseline models...", flush=True)
    model = IndicLIDBaseline()

    print(f"Evaluating clean train ({len(train_rows)}) + validation ({len(val_rows)})...", flush=True)
    eval_train = evaluate_records(model, train_rows, "clean_train")
    eval_val = evaluate_records(model, val_rows, "clean_validation")
    eval_clean_all = eval_train + eval_val

    print(f"Evaluating frozen base14 ({len(frozen_14)}) + independent12 ({len(frozen_12_turns)})...", flush=True)
    eval_f14 = evaluate_records(model, frozen_14, "frozen_base14")
    eval_f12 = evaluate_records(model, frozen_12_turns, "frozen_independent12")

    all_preds = eval_clean_all + eval_f14 + eval_f12
    preds_path = REPORTS_DIR / "phase3_baseline_predictions.jsonl"
    with preds_path.open("w", encoding="utf-8", newline="\n") as f:
        for row in all_preds:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    non_codemix_all = [
        r for r in eval_clean_all if r["expected_label"] != "Tamil-English (Code-Mixed)"
    ]
    non_codemix_val = [
        r for r in eval_val if r["expected_label"] != "Tamil-English (Code-Mixed)"
    ]

    metrics = {
        "evaluation_notes": {
            "baseline_model": "AI4Bharat IndicLID v1.0 (IndicLID-FTN + IndicLID-FTR + IndicLID-BERT)",
            "thresholds": {"input_threshold": 0.5, "roman_lid_threshold": 0.6},
            "excluded_from_intake500": manifest["counts"]["excluded_utterances"],
            "exclusion_reasons": manifest["counts"]["excluded_by_reason"],
            "no_tuning_on_frozen_sets": True,
        },
        "clean_all_770": compute_classification_metrics(eval_clean_all, TARGET_CLASSES),
        "clean_validation_122": compute_classification_metrics(eval_val, TARGET_CLASSES),
        "clean_train_648": compute_classification_metrics(eval_train, TARGET_CLASSES),
        "diagnostic_3class_without_codemixed": {
            "clean_non_codemix_all": compute_classification_metrics(
                non_codemix_all, ["Tamil", "English", "Tanglish"]
            ),
            "clean_non_codemix_validation": compute_classification_metrics(
                non_codemix_val, ["Tamil", "English", "Tanglish"]
            ),
        },
        "frozen_base14": compute_classification_metrics(eval_f14, TARGET_CLASSES),
        "frozen_independent12_turns": compute_classification_metrics(
            eval_f12, TARGET_CLASSES
        ),
    }

    metrics_path = REPORTS_DIR / "phase3_baseline_metrics.json"
    metrics_path.write_text(
        json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(metrics["clean_all_770"], indent=2))
    print("Saved:", preds_path)
    print("Saved:", metrics_path)


if __name__ == "__main__":
    main()
