"""Reproducible CLI inference for Phase 4 custom 4-class LID models.

Supports:
  - Model A: models/logistic_regression/tfidf_logreg_pipeline.joblib
  - Model B: models/indicbertv2/ (IndicBERTv2 + 4-class linear head)

Runs single-sentence inference (--text "...") or manually authored sanity-check
utterances (--sanity-check, none copied from train or validation splits).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer

ML_ROOT = Path(__file__).resolve().parents[2]
LOGREG_DIR = ML_ROOT / "models" / "logistic_regression"
INDICBERT_DIR = ML_ROOT / "models" / "indicbertv2"

# Manually authored sanity-check utterances (none from train, validation, or frozen sets)
MANUAL_SANITY_CASES: List[Tuple[str, str]] = [
    ("Tamil", "எங்கள் வார்டு தெருவில் காலை முதல் குடிநீர் குழாயில் உடைப்பு ஏற்பட்டுள்ளது."),
    ("Tamil", "நேற்று இரவு முதல் தெருவிளக்கு எரியவில்லை."),
    ("English", "Please clear the fallen electric wire near Velachery main bus stand."),
    ("English", "Water stagnant."),
    ("Tanglish", "Annanagar illa, Mogappair pakkathula thanni pipe udanjiduchu konjam vanthu paarunga."),
    ("Tanglish", "Enga theru la kuppai allave illa moonu naala naatham thaanga mudiyala."),
    ("Tamil-English (Code-Mixed)", "எங்கள் street corner-ல garbage bin full aagi overflow ஆகுது since yesterday."),
    ("Tamil-English (Code-Mixed)", "Streetlight last three days ah work aagala, please technician anuppunga sir."),
    ("Short/Uncertain Boundary", "yes okay"),
    ("Short/Uncertain Boundary", "theriyala"),
]


class LogisticRegressionLID:
    def __init__(self, model_dir: Path = LOGREG_DIR) -> None:
        self.pipeline = joblib.load(model_dir / "tfidf_logreg_pipeline.joblib")
        mapping = json.loads((model_dir / "label_mapping.json").read_text(encoding="utf-8"))
        self.id_to_label = {int(k): v for k, v in mapping["id_to_label"].items()}

    def predict(self, text: str) -> Dict[str, Any]:
        t0 = time.perf_counter()
        probs = self.pipeline.predict_proba([text])[0]
        latency_ms = (time.perf_counter() - t0) * 1000.0
        pred_id = int(np.argmax(probs))
        return {
            "model": "logistic_regression",
            "predicted_label": self.id_to_label[pred_id],
            "confidence": round(float(probs[pred_id]), 4),
            "probabilities": {
                self.id_to_label[i]: round(float(probs[i]), 4)
                for i in range(len(self.id_to_label))
            },
            "latency_ms": round(latency_ms, 3),
        }


class IndicBERTv2LID:
    def __init__(self, model_dir: Path = INDICBERT_DIR) -> None:
        self.device = torch.device("cpu")
        self.tokenizer = AutoTokenizer.from_pretrained(str(model_dir), local_files_only=True)
        self.model = AutoModelForSequenceClassification.from_pretrained(
            str(model_dir), local_files_only=True
        )
        self.model.to(self.device)
        self.model.eval()
        mapping = json.loads((model_dir / "label_mapping.json").read_text(encoding="utf-8"))
        self.id_to_label = {int(k): v for k, v in mapping["id_to_label"].items()}
        cfg = json.loads((model_dir / "training_config.json").read_text(encoding="utf-8"))
        self.max_length = int(cfg.get("max_length", 128))

    def predict(self, text: str) -> Dict[str, Any]:
        t0 = time.perf_counter()
        with torch.no_grad():
            enc = self.tokenizer(
                text,
                return_tensors="pt",
                truncation=True,
                max_length=self.max_length,
            )
            enc = {k: v.to(self.device) for k, v in enc.items()}
            logits = self.model(**enc).logits[0]
            probs = torch.softmax(logits, dim=-1).cpu().numpy()
        latency_ms = (time.perf_counter() - t0) * 1000.0
        pred_id = int(np.argmax(probs))
        return {
            "model": "indicbertv2",
            "predicted_label": self.id_to_label[pred_id],
            "confidence": round(float(probs[pred_id]), 4),
            "probabilities": {
                self.id_to_label[i]: round(float(probs[i]), 4)
                for i in range(len(self.id_to_label))
            },
            "latency_ms": round(latency_ms, 3),
        }


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Run Phase 4 custom 4-class LID inference.")
    parser.add_argument("positional_text", nargs="?", help="Optional single utterance.")
    parser.add_argument("--text", type=str, help="Single utterance to classify.")
    parser.add_argument(
        "--model",
        choices=("logreg", "indicbertv2", "both"),
        default="both",
        help="Which model(s) to run.",
    )
    parser.add_argument(
        "--sanity-check",
        action="store_true",
        help="Run manually written sanity-check sentences across all 4 classes.",
    )
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args()

    single_text = args.text or args.positional_text
    if not single_text and not args.sanity_check:
        args.sanity_check = True

    runners = []
    if args.model in ("logreg", "both"):
        runners.append(LogisticRegressionLID())
    if args.model in ("indicbertv2", "both"):
        runners.append(IndicBERTv2LID())

    if single_text:
        outputs = [runner.predict(single_text) for runner in runners]
        for out in outputs:
            prob_sum = sum(out["probabilities"].values())
            assert 0.99 <= prob_sum <= 1.01, f"Invalid probability sum: {prob_sum}"
        if args.json:
            print(json.dumps({"text": single_text, "predictions": outputs}, ensure_ascii=False, indent=2))
        else:
            print(f"Input: {single_text}")
            for out in outputs:
                print(
                    f"  [{out['model']}] {out['predicted_label']} "
                    f"(conf={out['confidence']:.4f}, {out['latency_ms']:.2f} ms) | probs={out['probabilities']}"
                )
        return 0

    all_results = []
    for note, text in MANUAL_SANITY_CASES:
        preds = [runner.predict(text) for runner in runners]
        for out in preds:
            prob_sum = sum(out["probabilities"].values())
            assert 0.99 <= prob_sum <= 1.01, f"Invalid probability sum: {prob_sum}"
        all_results.append({"case_type": note, "text": text, "predictions": preds})

    if args.json:
        print(json.dumps(all_results, ensure_ascii=False, indent=2))
    else:
        for item in all_results:
            print(f"[{item['case_type']}] {item['text']}")
            for out in item["predictions"]:
                print(
                    f"  -> {out['model']:12s}: {out['predicted_label']:26s} "
                    f"(conf={out['confidence']:.4f}, {out['latency_ms']:.2f} ms)"
                )
            print("-" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
