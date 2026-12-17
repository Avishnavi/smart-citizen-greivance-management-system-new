"""Lightweight stdin/stdout JSON-lines inference worker for Model A (TF-IDF + Logistic Regression).

Loads ONLY joblib/numpy/scikit-learn from language-id-model/.venv without importing
heavy PyTorch/Transformers libraries so Node.js can query 4-class LID in ~3ms warm.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np


def main() -> int:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    repo_root = Path(__file__).resolve().parents[2]
    model_dir = repo_root / "language-id-model" / "models" / "logistic_regression"
    pipeline_path = model_dir / "tfidf_logreg_pipeline.joblib"
    mapping_path = model_dir / "label_mapping.json"

    if not pipeline_path.exists() or not mapping_path.exists():
        sys.stdout.write(json.dumps({"ready": False, "error": "LID model artifacts missing"}) + "\n")
        sys.stdout.flush()
        return 1

    pipeline = joblib.load(pipeline_path)
    mapping = json.loads(mapping_path.read_text(encoding="utf-8"))
    id_to_label = {int(k): v for k, v in mapping["id_to_label"].items()}

    sys.stdout.write(json.dumps({"ready": True, "model": "logistic_regression"}) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            req_id = req.get("id")
            text = req.get("text", "")
            if not isinstance(text, str) or not text.strip():
                resp = {
                    "id": req_id,
                    "ok": False,
                    "error": "Empty text",
                }
            else:
                t0 = time.perf_counter()
                probs = pipeline.predict_proba([text])[0]
                latency_ms = (time.perf_counter() - t0) * 1000.0
                sorted_indices = np.argsort(probs)[::-1]
                top_id = int(sorted_indices[0])
                second_id = int(sorted_indices[1]) if len(sorted_indices) > 1 else top_id
                top_conf = float(probs[top_id])
                second_conf = float(probs[second_id]) if second_id != top_id else 0.0

                resp = {
                    "id": req_id,
                    "ok": True,
                    "model": "logistic_regression",
                    "predicted_label": id_to_label[top_id],
                    "confidence": round(top_conf, 4),
                    "margin": round(top_conf - second_conf, 4),
                    "probabilities": {
                        id_to_label[i]: round(float(probs[i]), 4)
                        for i in range(len(id_to_label))
                    },
                    "latency_ms": round(latency_ms, 3),
                }
        except Exception as exc:
            resp = {"id": None, "ok": False, "error": str(exc)}

        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
