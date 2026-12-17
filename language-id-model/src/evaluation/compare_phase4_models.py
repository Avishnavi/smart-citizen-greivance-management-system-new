"""Compare Phase 3 IndicLID baseline vs. Model A (TF-IDF + LogReg) vs. Model B (IndicBERTv2)
on the identical 122 clean validation utterances and inspect misclassifications.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict, List

ML_ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = ML_ROOT / "models"
REPORTS_DIR = ML_ROOT / "reports"
TRAINING_DIR = ML_ROOT / "src" / "training"

if str(TRAINING_DIR) not in sys.path:
    sys.path.insert(0, str(TRAINING_DIR))

from common import TARGET_CLASSES, load_jsonl


def main() -> None:
    p3_metrics = json.loads(
        (REPORTS_DIR / "phase3_baseline_metrics.json").read_text(encoding="utf-8")
    )["clean_validation_122"]
    lr_summary = json.loads(
        (MODELS_DIR / "logistic_regression" / "metrics.json").read_text(encoding="utf-8")
    )
    bert_summary = json.loads(
        (MODELS_DIR / "indicbertv2" / "metrics.json").read_text(encoding="utf-8")
    )

    lr_preds = load_jsonl(MODELS_DIR / "logistic_regression" / "validation_predictions.jsonl")
    bert_preds = load_jsonl(MODELS_DIR / "indicbertv2" / "validation_predictions.jsonl")

    assert len(lr_preds) == len(bert_preds) == 122
    assert [r["utterance_id"] for r in lr_preds] == [r["utterance_id"] for r in bert_preds]

    lr_errors = [r for r in lr_preds if not r["is_correct"]]
    bert_errors = [r for r in bert_preds if not r["is_correct"]]

    # Cross-model agreement / complementarity
    both_wrong = []
    lr_only_wrong = []
    bert_only_wrong = []
    for a, b in zip(lr_preds, bert_preds):
        if not a["is_correct"] and not b["is_correct"]:
            both_wrong.append((a, b))
        elif not a["is_correct"] and b["is_correct"]:
            lr_only_wrong.append((a, b))
        elif a["is_correct"] and not b["is_correct"]:
            bert_only_wrong.append((a, b))

    comparison = {
        "validation_samples": 122,
        "indiclid_baseline": {
            "accuracy": p3_metrics["accuracy_4class"],
            "macro_f1": p3_metrics["macro_f1"],
            "per_class_f1": {k: v["f1"] for k, v in p3_metrics["per_class"].items()},
        },
        "model_a_logreg": {
            "accuracy": lr_summary["validation_metrics"]["accuracy"],
            "macro_precision": lr_summary["validation_metrics"]["macro_precision"],
            "macro_recall": lr_summary["validation_metrics"]["macro_recall"],
            "macro_f1": lr_summary["validation_metrics"]["macro_f1"],
            "per_class": lr_summary["validation_metrics"]["per_class"],
            "confusion_matrix": lr_summary["validation_metrics"]["confusion_matrix"],
            "latency_mean_ms": lr_summary["resource_and_latency"]["single_utterance_mean_ms"],
            "latency_p95_ms": lr_summary["resource_and_latency"]["single_utterance_p95_ms"],
            "artifact_mb": lr_summary["resource_and_latency"]["artifact_dir_total_mb"],
            "peak_rss_mb": lr_summary["resource_and_latency"]["process_rss_after_train_mb"],
        },
        "model_b_indicbertv2": {
            "accuracy": bert_summary["validation_metrics"]["accuracy"],
            "macro_precision": bert_summary["validation_metrics"]["macro_precision"],
            "macro_recall": bert_summary["validation_metrics"]["macro_recall"],
            "macro_f1": bert_summary["validation_metrics"]["macro_f1"],
            "per_class": bert_summary["validation_metrics"]["per_class"],
            "confusion_matrix": bert_summary["validation_metrics"]["confusion_matrix"],
            "latency_mean_ms": bert_summary["resource_and_latency"]["single_utterance_mean_ms"],
            "latency_p95_ms": bert_summary["resource_and_latency"]["single_utterance_p95_ms"],
            "artifact_mb": bert_summary["resource_and_latency"]["artifact_dir_total_mb"],
            "peak_rss_mb": bert_summary["resource_and_latency"]["process_rss_peak_mb"],
            "train_seconds": bert_summary["resource_and_latency"]["total_train_seconds"],
            "best_epoch": bert_summary["training_config"]["best_epoch"],
        },
        "error_overlap": {
            "both_wrong": len(both_wrong),
            "logreg_only_wrong": len(lr_only_wrong),
            "indicbertv2_only_wrong": len(bert_only_wrong),
        },
    }

    (REPORTS_DIR / "phase4_comparison_summary.json").write_text(
        json.dumps(comparison, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(comparison, indent=2))
    print("\n--- Model A (LogReg) Errors ---")
    for r in lr_errors:
        print(f"  {r['utterance_id']} | exp={r['expected_label']} pred={r['predicted_label']} ({r['confidence']}) | {r['text']}")
    print("\n--- Model B (IndicBERTv2) Errors ---")
    for r in bert_errors:
        print(f"  {r['utterance_id']} | exp={r['expected_label']} pred={r['predicted_label']} ({r['confidence']}) | {r['text']}")


if __name__ == "__main__":
    main()
