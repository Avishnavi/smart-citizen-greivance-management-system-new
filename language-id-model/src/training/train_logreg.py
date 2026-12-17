"""Model A: Word + Character TF-IDF + Logistic Regression 4-class LID baseline.

Uses 5-fold StratifiedGroupKFold (grouped by conversation_id) strictly inside the
648-utterance training split to compare TF-IDF n-gram, feature-limit, and C
regularization configurations without peeking at validation. After selecting the
best CV config, refits on all 648 train utterances and evaluates once on the
122 validation utterances.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

import joblib
import numpy as np
import psutil
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import FeatureUnion, Pipeline

TRAINING_DIR = Path(__file__).resolve().parent
if str(TRAINING_DIR) not in sys.path:
    sys.path.insert(0, str(TRAINING_DIR))

from common import (
    ID_TO_LABEL,
    LABEL_TO_ID,
    MODELS_DIR,
    TARGET_CLASSES,
    compute_metrics_dict,
    dir_size_bytes,
    load_and_verify_splits,
    write_jsonl,
)

SEED = 42
ARTIFACT_DIR = MODELS_DIR / "logistic_regression"

EXPERIMENTS: List[Dict[str, Any]] = [
    {
        "name": "exp1_word12_charwb35_C1",
        "word_ngram_range": (1, 2),
        "word_max_features": 5000,
        "char_analyzer": "char_wb",
        "char_ngram_range": (3, 5),
        "char_max_features": 15000,
        "min_df": 1,
        "C": 1.0,
    },
    {
        "name": "exp2_word12_charwb35_C3",
        "word_ngram_range": (1, 2),
        "word_max_features": 8000,
        "char_analyzer": "char_wb",
        "char_ngram_range": (3, 5),
        "char_max_features": 20000,
        "min_df": 1,
        "C": 3.0,
    },
    {
        "name": "exp3_word13_charwb25_C3",
        "word_ngram_range": (1, 3),
        "word_max_features": 10000,
        "char_analyzer": "char_wb",
        "char_ngram_range": (2, 5),
        "char_max_features": 25000,
        "min_df": 1,
        "C": 3.0,
    },
    {
        "name": "exp4_word13_char25_C3",
        "word_ngram_range": (1, 3),
        "word_max_features": 10000,
        "char_analyzer": "char",
        "char_ngram_range": (2, 5),
        "char_max_features": 25000,
        "min_df": 1,
        "C": 3.0,
    },
    {
        "name": "exp5_word12_charwb36_C5_mindf2",
        "word_ngram_range": (1, 2),
        "word_max_features": 10000,
        "char_analyzer": "char_wb",
        "char_ngram_range": (3, 6),
        "char_max_features": 25000,
        "min_df": 2,
        "C": 5.0,
    },
    {
        "name": "exp6_word12_charwb25_C10",
        "word_ngram_range": (1, 2),
        "word_max_features": 12000,
        "char_analyzer": "char_wb",
        "char_ngram_range": (2, 5),
        "char_max_features": 30000,
        "min_df": 1,
        "C": 10.0,
    },
]


def build_pipeline(cfg: Dict[str, Any]) -> Pipeline:
    word_vec = TfidfVectorizer(
        analyzer="word",
        token_pattern=r"(?u)\b\w+\b|[\u0B80-\u0BFF]+",
        ngram_range=tuple(cfg["word_ngram_range"]),
        max_features=cfg["word_max_features"],
        min_df=cfg["min_df"],
        sublinear_tf=True,
        lowercase=True,
    )
    char_vec = TfidfVectorizer(
        analyzer=cfg["char_analyzer"],
        ngram_range=tuple(cfg["char_ngram_range"]),
        max_features=cfg["char_max_features"],
        min_df=cfg["min_df"],
        sublinear_tf=True,
        lowercase=True,
    )
    features = FeatureUnion(
        [
            ("word_tfidf", word_vec),
            ("char_tfidf", char_vec),
        ]
    )
    clf = LogisticRegression(
        C=cfg["C"],
        max_iter=2000,
        random_state=SEED,
        solver="lbfgs",
    )
    return Pipeline([("features", features), ("classifier", clf)])


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    proc = psutil.Process()
    rss_start_mb = proc.memory_info().rss / (1024**2)

    train_rows, val_rows = load_and_verify_splits()
    X_train = [r["text"] for r in train_rows]
    y_train = np.array([LABEL_TO_ID[r["label"]] for r in train_rows])
    groups_train = np.array([r["conversation_id"] for r in train_rows])

    X_val = [r["text"] for r in val_rows]
    y_val = [LABEL_TO_ID[r["label"]] for r in val_rows]

    cv = StratifiedGroupKFold(n_splits=5)
    cv_results: List[Dict[str, Any]] = []

    t_cv_start = time.perf_counter()
    for cfg in EXPERIMENTS:
        fold_f1s = []
        fold_accs = []
        for tr_idx, dev_idx in cv.split(X_train, y_train, groups_train):
            pipe = build_pipeline(cfg)
            pipe.fit([X_train[i] for i in tr_idx], y_train[tr_idx])
            preds = pipe.predict([X_train[i] for i in dev_idx])
            fold_f1s.append(float(f1_score(y_train[dev_idx], preds, average="macro")))
            fold_accs.append(float(accuracy_score(y_train[dev_idx], preds)))

        cv_results.append(
            {
                **cfg,
                "cv5_mean_macro_f1": round(float(np.mean(fold_f1s)), 4),
                "cv5_std_macro_f1": round(float(np.std(fold_f1s)), 4),
                "cv5_mean_accuracy": round(float(np.mean(fold_accs)), 4),
            }
        )

    cv_sorted = sorted(
        cv_results,
        key=lambda x: (x["cv5_mean_macro_f1"], x["cv5_mean_accuracy"]),
        reverse=True,
    )
    best_cfg = cv_sorted[0]

    # Refit best configuration on full training split
    t_fit_start = time.perf_counter()
    best_pipe = build_pipeline(best_cfg)
    best_pipe.fit(X_train, y_train)
    fit_seconds = time.perf_counter() - t_fit_start
    total_seconds = time.perf_counter() - t_cv_start

    # Evaluate on training set (sanity check) and single held-out validation evaluation
    train_pred_ids = best_pipe.predict(X_train).tolist()
    train_metrics = compute_metrics_dict(y_train.tolist(), train_pred_ids)

    t_inf_start = time.perf_counter()
    val_probs = best_pipe.predict_proba(X_val)
    val_batch_ms = (time.perf_counter() - t_inf_start) * 1000.0
    val_pred_ids = np.argmax(val_probs, axis=1).tolist()
    val_metrics = compute_metrics_dict(y_val, val_pred_ids)

    # Measure single-utterance latency cleanly across all 122 validation texts
    per_sample_latencies_ms = []
    for text in X_val:
        t0 = time.perf_counter()
        _ = best_pipe.predict_proba([text])
        per_sample_latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    rss_peak_mb = proc.memory_info().rss / (1024**2)

    # Save fitted pipeline + separate vectorizers/classifier for full transparency
    pipeline_path = ARTIFACT_DIR / "tfidf_logreg_pipeline.joblib"
    word_vec_path = ARTIFACT_DIR / "word_tfidf_vectorizer.joblib"
    char_vec_path = ARTIFACT_DIR / "char_tfidf_vectorizer.joblib"
    clf_path = ARTIFACT_DIR / "logreg_classifier.joblib"

    joblib.dump(best_pipe, pipeline_path)
    feature_union = best_pipe.named_steps["features"]
    word_vec_fitted = dict(feature_union.transformer_list)["word_tfidf"]
    char_vec_fitted = dict(feature_union.transformer_list)["char_tfidf"]
    joblib.dump(word_vec_fitted, word_vec_path)
    joblib.dump(char_vec_fitted, char_vec_path)
    joblib.dump(best_pipe.named_steps["classifier"], clf_path)

    label_mapping = {
        "target_classes": TARGET_CLASSES,
        "label_to_id": LABEL_TO_ID,
        "id_to_label": {str(k): v for k, v in ID_TO_LABEL.items()},
    }
    (ARTIFACT_DIR / "label_mapping.json").write_text(
        json.dumps(label_mapping, indent=2), encoding="utf-8"
    )

    val_prediction_rows = []
    for row, pred_id, prob_vec in zip(val_rows, val_pred_ids, val_probs):
        pred_label = ID_TO_LABEL[pred_id]
        val_prediction_rows.append(
            {
                "utterance_id": row["utterance_id"],
                "conversation_id": row["conversation_id"],
                "turn_index": row["turn_index"],
                "text": row["text"],
                "expected_label": row["label"],
                "predicted_label": pred_label,
                "is_correct": pred_label == row["label"],
                "confidence": round(float(np.max(prob_vec)), 4),
                "probabilities": {
                    ID_TO_LABEL[i]: round(float(prob_vec[i]), 4)
                    for i in range(len(TARGET_CLASSES))
                },
                "scenario_type": row.get("scenario_type"),
                "input_modality": row.get("input_modality"),
            }
        )
    write_jsonl(ARTIFACT_DIR / "validation_predictions.jsonl", val_prediction_rows)

    summary = {
        "model_name": "Model A: Word+Char TF-IDF + Logistic Regression",
        "random_seed": SEED,
        "selected_config": best_cfg,
        "cv_experiments": cv_results,
        "feature_dimensions": {
            "word_vocab_size": len(word_vec_fitted.vocabulary_),
            "char_vocab_size": len(char_vec_fitted.vocabulary_),
            "total_features": len(word_vec_fitted.vocabulary_)
            + len(char_vec_fitted.vocabulary_),
        },
        "training_metrics": train_metrics,
        "validation_metrics": val_metrics,
        "resource_and_latency": {
            "cv_and_train_total_seconds": round(total_seconds, 3),
            "final_fit_seconds": round(fit_seconds, 4),
            "validation_batch_122_ms": round(val_batch_ms, 3),
            "single_utterance_mean_ms": round(float(np.mean(per_sample_latencies_ms)), 3),
            "single_utterance_p95_ms": round(
                float(np.percentile(per_sample_latencies_ms, 95)), 3
            ),
            "process_rss_start_mb": round(rss_start_mb, 2),
            "process_rss_after_train_mb": round(rss_peak_mb, 2),
            "pipeline_joblib_kb": round(pipeline_path.stat().st_size / 1024.0, 2),
            "artifact_dir_total_mb": round(dir_size_bytes(ARTIFACT_DIR) / (1024**2), 3),
        },
        "provenance": {
            "train_split": "data/processed/language_id_train.jsonl (648 synthetic, human_reviewed=false)",
            "validation_split": "data/processed/language_id_validation.jsonl (122 synthetic, human_reviewed=false)",
        },
    }
    (ARTIFACT_DIR / "metrics.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (ARTIFACT_DIR / "training_config.json").write_text(
        json.dumps(
            {
                "random_seed": SEED,
                "cv_strategy": "StratifiedGroupKFold(n_splits=5, group=conversation_id)",
                "selected_experiment": best_cfg,
                "all_experiments": EXPERIMENTS,
                "solver": "lbfgs",
                "max_iter": 2000,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print("Selected CV config:", best_cfg["name"], "CV5 Macro F1:", best_cfg["cv5_mean_macro_f1"])
    print("Train Acc/MacroF1:", train_metrics["accuracy"], train_metrics["macro_f1"])
    print("Val Acc/MacroF1:", val_metrics["accuracy"], val_metrics["macro_f1"])
    print(json.dumps(val_metrics, indent=2))


if __name__ == "__main__":
    main()
