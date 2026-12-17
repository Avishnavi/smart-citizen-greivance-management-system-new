"""Phase 2 baseline wrapper for official AI4Bharat IndicLID v1.0 models.

Preserves the exact two-stage algorithm, script threshold, FTR confidence
threshold, and label vocabulary from `AI4Bharat/IndicLID`
(`Inference/ai4bharat/IndicLID.py`, MIT License), while applying minimal runtime
compatibility fixes verified on Windows + Python 3.13.15:
  1. Single-string `.predict()` calls instead of list-based `multilinePredict`
     (which drops probability scores in `fasttext-predict==0.9.2.4`).
  2. Newline normalization before FastText `.predict()` to avoid ValueError.
  3. Clean `BertConfig.from_dict` + `load_state_dict(..., strict=True)`
     reconstruction of `basline_nn_simple.pt` (omitting only the legacy constant
     `bert.embeddings.position_ids` buffer) for `transformers==4.57.6`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, List, Optional

import fasttext
import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer, BertConfig

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MODELS_DIR = PROJECT_ROOT / "models"

# Exact label dictionary from AI4Bharat/IndicLID/Inference/ai4bharat/IndicLID.py (indices 0..45)
INDICLID_ID_TO_LABEL = {
    0: "asm_Latn",
    1: "ben_Latn",
    2: "brx_Latn",
    3: "guj_Latn",
    4: "hin_Latn",
    5: "kan_Latn",
    6: "kas_Latn",
    7: "kok_Latn",
    8: "mai_Latn",
    9: "mal_Latn",
    10: "mni_Latn",
    11: "mar_Latn",
    12: "nep_Latn",
    13: "ori_Latn",
    14: "pan_Latn",
    15: "san_Latn",
    16: "snd_Latn",
    17: "tam_Latn",
    18: "tel_Latn",
    19: "urd_Latn",
    20: "eng_Latn",
    21: "other",
    22: "asm_Beng",
    23: "ben_Beng",
    24: "brx_Deva",
    25: "doi_Deva",
    26: "guj_Gujr",
    27: "hin_Deva",
    28: "kan_Knda",
    29: "kas_Arab",
    30: "kas_Deva",
    31: "kok_Deva",
    32: "mai_Deva",
    33: "mal_Mlym",
    34: "mni_Beng",
    35: "mni_Meti",
    36: "mar_Deva",
    37: "nep_Deva",
    38: "ori_Orya",
    39: "pan_Guru",
    40: "san_Deva",
    41: "sat_Olch",
    42: "snd_Arab",
    43: "tam_Tamil",
    44: "tel_Telu",
    45: "urd_Arab",
}

_SPECIAL_CHAR_RE = re.compile(r"[@_!#$%^&*()<>?/\\|}{~:]")
_SPACE_RE = re.compile(r"\s")
_NEWLINE_RE = re.compile(r"\n")
_LATIN_ALNUM_RE = re.compile(r"[a-zA-Z0-9]")


@dataclass
class IndicLIDPrediction:
    text: str
    predicted_label: str
    confidence_or_score: float
    score_type: str
    model_used: str
    latin_char_ratio: float
    ftr_candidate_label: Optional[str] = None
    ftr_candidate_prob: Optional[float] = None
    bert_raw_logit: Optional[float] = None
    bert_softmax_prob: Optional[float] = None


class IndicLIDBaseline:
    """Offline-capable wrapper over official IndicLID-FTN, IndicLID-FTR, and IndicLID-BERT."""

    def __init__(
        self,
        models_dir: Path | str = DEFAULT_MODELS_DIR,
        input_threshold: float = 0.5,
        roman_lid_threshold: float = 0.6,
        device: Optional[str] = None,
    ) -> None:
        self.models_dir = Path(models_dir)
        self.input_threshold = input_threshold
        self.roman_lid_threshold = roman_lid_threshold
        self.device = torch.device(
            device if device else ("cuda:0" if torch.cuda.is_available() else "cpu")
        )

        self.ftn_path = self.models_dir / "indiclid-ftn" / "model_baseline_roman.bin"
        self.ftr_path = self.models_dir / "indiclid-ftr" / "model_baseline_roman.bin"
        self.bert_path = self.models_dir / "indiclid-bert" / "basline_nn_simple.pt"
        self.tokenizer_dir = self.models_dir / "indicbertv2-tokenizer"

        for required in (self.ftn_path, self.ftr_path, self.bert_path):
            if not required.exists():
                raise FileNotFoundError(f"Missing IndicLID model file: {required}")

        self.ftn_model = fasttext.load_model(str(self.ftn_path))
        self.ftr_model = fasttext.load_model(str(self.ftr_path))
        self.bert_model = self._load_indicbert_compatible(self.bert_path)

        if self.tokenizer_dir.exists():
            self.tokenizer = AutoTokenizer.from_pretrained(
                str(self.tokenizer_dir), local_files_only=True
            )
        else:
            self.tokenizer = AutoTokenizer.from_pretrained(
                "ai4bharat/IndicBERTv2-MLM-only"
            )

    def _load_indicbert_compatible(self, checkpoint_path: Path) -> torch.nn.Module:
        legacy_model = torch.load(
            str(checkpoint_path), map_location=self.device, weights_only=False
        )
        cfg = BertConfig.from_dict(legacy_model.config.to_dict())
        model = AutoModelForSequenceClassification.from_config(cfg)
        clean_state_dict = {
            k: v
            for k, v in legacy_model.state_dict().items()
            if k != "bert.embeddings.position_ids"
        }
        model.load_state_dict(clean_state_dict, strict=True)
        model.to(self.device)
        model.eval()
        return model

    @staticmethod
    def char_percent_check(text: str) -> float:
        """Replicates upstream IndicLID Latin-character fraction heuristic."""
        input_len = len(text)
        special_chars = len(_SPECIAL_CHAR_RE.findall(text))
        spaces = len(_SPACE_RE.findall(text))
        newlines = len(_NEWLINE_RE.findall(text))
        total_chars = input_len - (special_chars + spaces + newlines)
        if total_chars <= 0:
            return 0.0
        en_chars = len(_LATIN_ALNUM_RE.findall(text))
        return en_chars / total_chars

    @staticmethod
    def _sanitize_fasttext_line(text: str) -> str:
        return " ".join(text.replace("\r", " ").replace("\n", " ").split())

    def _predict_fasttext_single(self, model, text: str) -> tuple[str, float]:
        clean = self._sanitize_fasttext_line(text)
        labels, probs = model.predict(clean)
        label = labels[0].removeprefix("__label__") if labels else "other"
        prob = float(probs[0]) if probs else 0.0
        return label, prob

    def _predict_bert_batch(
        self, texts: List[str], batch_size: int = 8
    ) -> List[tuple[str, float, float]]:
        outputs: List[tuple[str, float, float]] = []
        with torch.no_grad():
            for start in range(0, len(texts), batch_size):
                chunk = texts[start : start + batch_size]
                enc = self.tokenizer(
                    chunk,
                    return_tensors="pt",
                    padding=True,
                    truncation=True,
                    max_length=512,
                )
                enc = {k: v.to(self.device) for k, v in enc.items()}
                logits = self.bert_model(**enc).logits
                probs = torch.softmax(logits, dim=1)
                pred_indices = torch.argmax(logits, dim=1)
                for row_idx, class_idx_tensor in enumerate(pred_indices):
                    class_idx = int(class_idx_tensor.item())
                    label = INDICLID_ID_TO_LABEL.get(class_idx, f"class_{class_idx}")
                    raw_logit = float(logits[row_idx, class_idx].item())
                    softmax_prob = float(probs[row_idx, class_idx].item())
                    outputs.append((label, raw_logit, softmax_prob))
        return outputs

    def predict(self, text: str) -> IndicLIDPrediction:
        return self.batch_predict([text], batch_size=1)[0]

    def batch_predict(
        self, texts: Iterable[str], batch_size: int = 8
    ) -> List[IndicLIDPrediction]:
        items = list(texts)
        results: List[Optional[IndicLIDPrediction]] = [None] * len(items)
        bert_queue: List[tuple[int, str, float, str, float]] = []

        for idx, text in enumerate(items):
            latin_ratio = self.char_percent_check(text)
            if latin_ratio <= self.input_threshold:
                label, prob = self._predict_fasttext_single(self.ftn_model, text)
                results[idx] = IndicLIDPrediction(
                    text=text,
                    predicted_label=label,
                    confidence_or_score=prob,
                    score_type="fasttext_prob",
                    model_used="IndicLID-FTN",
                    latin_char_ratio=latin_ratio,
                )
            else:
                ftr_label, ftr_prob = self._predict_fasttext_single(
                    self.ftr_model, text
                )
                if ftr_prob > self.roman_lid_threshold:
                    results[idx] = IndicLIDPrediction(
                        text=text,
                        predicted_label=ftr_label,
                        confidence_or_score=ftr_prob,
                        score_type="fasttext_prob",
                        model_used="IndicLID-FTR",
                        latin_char_ratio=latin_ratio,
                        ftr_candidate_label=ftr_label,
                        ftr_candidate_prob=ftr_prob,
                    )
                else:
                    bert_queue.append((idx, text, latin_ratio, ftr_label, ftr_prob))

        if bert_queue:
            bert_preds = self._predict_bert_batch(
                [entry[1] for entry in bert_queue], batch_size=batch_size
            )
            for (idx, text, latin_ratio, ftr_label, ftr_prob), (
                bert_label,
                raw_logit,
                softmax_prob,
            ) in zip(bert_queue, bert_preds):
                results[idx] = IndicLIDPrediction(
                    text=text,
                    predicted_label=bert_label,
                    confidence_or_score=softmax_prob,
                    score_type="bert_softmax_prob",
                    model_used="IndicLID-BERT",
                    latin_char_ratio=latin_ratio,
                    ftr_candidate_label=ftr_label,
                    ftr_candidate_prob=ftr_prob,
                    bert_raw_logit=raw_logit,
                    bert_softmax_prob=softmax_prob,
                )

        return [r for r in results if r is not None]
