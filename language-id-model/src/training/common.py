"""Shared constants, data integrity checks, and metrics for Phase 4 LID models."""

from __future__ import annotations

import collections
import json
from pathlib import Path
from typing import Any, Dict, List, Tuple

from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    precision_recall_fscore_support,
)

ML_ROOT = Path(__file__).resolve().parents[2]
PROCESSED_DIR = ML_ROOT / "data" / "processed"
MODELS_DIR = ML_ROOT / "models"
REPORTS_DIR = ML_ROOT / "reports"

TARGET_CLASSES = [
    "Tamil",
    "English",
    "Tanglish",
    "Tamil-English (Code-Mixed)",
]

LABEL_TO_ID = {label: idx for idx, label in enumerate(TARGET_CLASSES)}
ID_TO_LABEL = {idx: label for idx, label in enumerate(TARGET_CLASSES)}


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def load_and_verify_splits(
    train_path: Path = PROCESSED_DIR / "language_id_train.jsonl",
    val_path: Path = PROCESSED_DIR / "language_id_validation.jsonl",
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Load train and validation splits and enforce strict split/label invariants."""
    train_rows = load_jsonl(train_path)
    val_rows = load_jsonl(val_path)

    for split_name, rows in (("train", train_rows), ("validation", val_rows)):
        for row in rows:
            if not isinstance(row.get("text"), str) or not row["text"].strip():
                raise ValueError(f"Invalid empty text in {split_name}: {row}")
            if row.get("label") not in LABEL_TO_ID:
                raise ValueError(
                    f"Unexpected label {row.get('label')!r} in {split_name}: {row}"
                )
            if not row.get("conversation_id"):
                raise ValueError(f"Missing conversation_id in {split_name}: {row}")
            if row.get("split") != split_name:
                raise ValueError(
                    f"Split mismatch in {split_name}: got {row.get('split')!r}"
                )

    train_convs = {r["conversation_id"] for r in train_rows}
    val_convs = {r["conversation_id"] for r in val_rows}
    if train_convs & val_convs:
        raise RuntimeError(
            f"Conversation leakage between train and validation: {train_convs & val_convs}"
        )

    train_texts = {" ".join(r["text"].strip().lower().split()) for r in train_rows}
    val_texts = {" ".join(r["text"].strip().lower().split()) for r in val_rows}
    if train_texts & val_texts:
        raise RuntimeError(
            f"Text duplicate leakage between train and validation: {train_texts & val_texts}"
        )

    return train_rows, val_rows


def compute_metrics_dict(
    y_true_ids: List[int], y_pred_ids: List[int]
) -> Dict[str, Any]:
    labels_idx = list(range(len(TARGET_CLASSES)))
    acc = float(accuracy_score(y_true_ids, y_pred_ids))
    p, r, f1, sup = precision_recall_fscore_support(
        y_true_ids, y_pred_ids, labels=labels_idx, average=None, zero_division=0
    )
    macro_p, macro_r, macro_f1, _ = precision_recall_fscore_support(
        y_true_ids, y_pred_ids, labels=labels_idx, average="macro", zero_division=0
    )
    cm = confusion_matrix(y_true_ids, y_pred_ids, labels=labels_idx)

    per_class = {}
    cm_dict = {}
    for idx, cls_name in enumerate(TARGET_CLASSES):
        per_class[cls_name] = {
            "support": int(sup[idx]),
            "correct": int(cm[idx, idx]),
            "incorrect": int(sup[idx] - cm[idx, idx]),
            "precision": round(float(p[idx]), 4),
            "recall": round(float(r[idx]), 4),
            "f1": round(float(f1[idx]), 4),
        }
        cm_dict[cls_name] = {
            TARGET_CLASSES[j]: int(cm[idx, j]) for j in labels_idx
        }

    total = len(y_true_ids)
    correct_total = sum(int(t == pr) for t, pr in zip(y_true_ids, y_pred_ids))

    return {
        "evaluated_samples": total,
        "correct": correct_total,
        "incorrect": total - correct_total,
        "accuracy": round(acc, 4),
        "macro_precision": round(float(macro_p), 4),
        "macro_recall": round(float(macro_r), 4),
        "macro_f1": round(float(macro_f1), 4),
        "per_class": per_class,
        "confusion_matrix": cm_dict,
    }


def dir_size_bytes(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


def write_jsonl(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
