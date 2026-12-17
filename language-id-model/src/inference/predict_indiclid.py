"""CLI baseline inference script for official AI4Bharat IndicLID."""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict
from pathlib import Path
from typing import List, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from indiclid_wrapper import IndicLIDBaseline, IndicLIDPrediction

REPRESENTATIVE_SAMPLES: List[Tuple[str, str]] = [
    ("Tamil Unicode", "எங்கள் தெருவில் இரண்டு நாட்களாக குடிநீர் வரவில்லை."),
    ("Tamil Unicode", "சாலை நடுவே பெரிய பள்ளம் இருப்பதால் வாகன ஓட்டிகள் சிரமப்படுகிறார்கள்."),
    ("English", "There is a severe water leakage near the Tambaram bus stand since yesterday night."),
    ("English", "Streetlights on Gandhi Main Road have not been working for three days."),
    ("Tanglish", "Anna enga street la rendu naala thanni varala konjam parunga."),
    ("Tanglish", "Moulivakkam bus stop pakkam road romba damage aagi iruku."),
    ("Tamil-English Code-Mixed", "Anna, enga area la drainage water overflow aaguthu since morning."),
    ("Tamil-English Code-Mixed", "எங்கள் street-ல streetlight work ஆகல, please check pannunga."),
]


def format_prediction(pred: IndicLIDPrediction, category: str | None = None) -> str:
    header = f"[{category}] " if category else ""
    extra = ""
    if pred.model_used == "IndicLID-BERT":
        extra = (
            f" | softmax={pred.bert_softmax_prob:.4f}"
            f" | raw_logit={pred.bert_raw_logit:.4f}"
            f" (FTR fallback from {pred.ftr_candidate_label}={pred.ftr_candidate_prob:.4f})"
        )
    else:
        extra = f" | prob={pred.confidence_or_score:.4f}"
    return (
        f"{header}Label: {pred.predicted_label} | Model: {pred.model_used}"
        f" | latin_ratio={pred.latin_char_ratio:.2f}{extra}\n"
        f"  Input: {pred.text}"
    )


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(
        description="Run official AI4Bharat IndicLID baseline inference."
    )
    parser.add_argument(
        "positional_text",
        nargs="?",
        help="Optional single sentence to classify.",
    )
    parser.add_argument("--text", type=str, help="Single sentence to classify.")
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Run representative Tamil, English, Tanglish, and Code-Mixed samples.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print JSON output.",
    )
    args = parser.parse_args()

    single_text = args.text or args.positional_text
    if not single_text and not args.demo:
        args.demo = True

    model = IndicLIDBaseline()

    if single_text:
        pred = model.predict(single_text)
        if args.json:
            print(json.dumps(asdict(pred), ensure_ascii=False, indent=2))
        else:
            print(format_prediction(pred))
        return 0

    preds = model.batch_predict([t for _, t in REPRESENTATIVE_SAMPLES], batch_size=4)
    if args.json:
        payload = [
            {"expected_group": cat, **asdict(pred)}
            for (cat, _), pred in zip(REPRESENTATIVE_SAMPLES, preds)
        ]
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        for (cat, _), pred in zip(REPRESENTATIVE_SAMPLES, preds):
            print(format_prediction(pred, category=cat))
            print("-" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
