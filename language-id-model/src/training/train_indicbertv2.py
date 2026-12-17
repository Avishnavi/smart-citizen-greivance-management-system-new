"""Model B: CPU-safe fine-tuning of ai4bharat/IndicBERTv2-MLM-only for 4-class LID.

Architecture:
  - Single-pass subword Transformer encoder (ai4bharat/IndicBERTv2-MLM-only,
    12 layers, 768 hidden, 250k vocabulary, MIT License) + fresh 4-class linear
    classification head.
  - Processes Tamil Unicode and Latin script jointly (no FastText routing gate).

Memory & CPU Discipline (~16 GB total RAM / ~3.6 GB free, CPU-only PyTorch):
  - Freezes embedding table (~192M params) and lower encoder layers 0..9.
  - Unfreezes top 2 transformer layers (layers 10..11) + pooler + fresh 4-class
    classifier head (~14.8M trainable params) so AdamW states stay compact.
  - Uses dynamic padding per batch (max_length=128), conservative batch_size=16,
    max_epochs=8, validation Macro-F1 early stopping (patience=3), and saves only
    the single best checkpoint to models/indicbertv2/.
"""

from __future__ import annotations

import json
import random
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import psutil
import torch
from torch.utils.data import DataLoader, Dataset
from transformers import (
    AutoModelForSequenceClassification,
    AutoTokenizer,
    DataCollatorWithPadding,
    get_linear_schedule_with_warmup,
)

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
BASE_MODEL_NAME = "ai4bharat/IndicBERTv2-MLM-only"
LOCAL_TOKENIZER_DIR = MODELS_DIR / "indicbertv2-tokenizer"
ARTIFACT_DIR = MODELS_DIR / "indicbertv2"

CONFIG: Dict[str, Any] = {
    "base_model": BASE_MODEL_NAME,
    "random_seed": SEED,
    "max_length": 128,
    "batch_size": 16,
    "eval_batch_size": 32,
    "max_epochs": 8,
    "early_stopping_patience": 3,
    "unfrozen_top_layers": 2,
    "encoder_lr": 5e-5,
    "head_lr": 2e-4,
    "weight_decay": 0.01,
    "warmup_ratio": 0.1,
}


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


class EncodedTextDataset(Dataset):
    def __init__(self, encodings: List[Dict[str, Any]], labels: List[int]) -> None:
        self.encodings = encodings
        self.labels = labels

    def __len__(self) -> int:
        return len(self.encodings)

    def __getitem__(self, idx: int) -> Dict[str, Any]:
        item = dict(self.encodings[idx])
        item["labels"] = self.labels[idx]
        return item


def evaluate_model(
    model: torch.nn.Module, dataloader: DataLoader, device: torch.device
) -> tuple[float, List[int], np.ndarray]:
    model.eval()
    total_loss = 0.0
    total_count = 0
    all_probs: List[np.ndarray] = []
    all_preds: List[int] = []

    with torch.no_grad():
        for batch in dataloader:
            batch = {k: v.to(device) for k, v in batch.items()}
            outputs = model(**batch)
            bs = batch["input_ids"].size(0)
            total_loss += float(outputs.loss.item()) * bs
            total_count += bs
            probs = torch.softmax(outputs.logits, dim=-1).cpu().numpy()
            preds = np.argmax(probs, axis=-1).tolist()
            all_probs.append(probs)
            all_preds.extend(preds)

    probs_mat = np.vstack(all_probs) if all_probs else np.empty((0, len(TARGET_CLASSES)))
    avg_loss = total_loss / total_count if total_count else 0.0
    return avg_loss, all_preds, probs_mat


def main() -> None:
    set_seed(SEED)
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    device = torch.device("cpu")
    proc = psutil.Process()
    rss_start_mb = proc.memory_info().rss / (1024**2)

    train_rows, val_rows = load_and_verify_splits()
    y_train = [LABEL_TO_ID[r["label"]] for r in train_rows]
    y_val = [LABEL_TO_ID[r["label"]] for r in val_rows]

    tokenizer = AutoTokenizer.from_pretrained(
        str(LOCAL_TOKENIZER_DIR) if LOCAL_TOKENIZER_DIR.exists() else BASE_MODEL_NAME,
        local_files_only=LOCAL_TOKENIZER_DIR.exists(),
    )

    train_enc = [
        tokenizer(r["text"], truncation=True, max_length=CONFIG["max_length"])
        for r in train_rows
    ]
    val_enc = [
        tokenizer(r["text"], truncation=True, max_length=CONFIG["max_length"])
        for r in val_rows
    ]
    max_observed_len = max(len(e["input_ids"]) for e in train_enc + val_enc)

    collator = DataCollatorWithPadding(tokenizer=tokenizer, return_tensors="pt")
    train_ds = EncodedTextDataset(train_enc, y_train)
    val_ds = EncodedTextDataset(val_enc, y_val)

    train_loader = DataLoader(
        train_ds,
        batch_size=CONFIG["batch_size"],
        shuffle=True,
        collate_fn=collator,
        generator=torch.Generator().manual_seed(SEED),
    )
    train_eval_loader = DataLoader(
        train_ds, batch_size=CONFIG["eval_batch_size"], shuffle=False, collate_fn=collator
    )
    val_loader = DataLoader(
        val_ds, batch_size=CONFIG["eval_batch_size"], shuffle=False, collate_fn=collator
    )

    model = AutoModelForSequenceClassification.from_pretrained(
        BASE_MODEL_NAME,
        num_labels=len(TARGET_CLASSES),
        id2label={idx: lbl for idx, lbl in enumerate(TARGET_CLASSES)},
        label2id=LABEL_TO_ID,
    )
    model.to(device)

    # Freeze embeddings and lower layers, unfreeze top N encoder layers + pooler + classifier
    for param in model.parameters():
        param.requires_grad = False

    total_layers = model.config.num_hidden_layers
    unfreeze_start = total_layers - CONFIG["unfrozen_top_layers"]
    for layer_idx in range(unfreeze_start, total_layers):
        for param in model.bert.encoder.layer[layer_idx].parameters():
            param.requires_grad = True
    if getattr(model.bert, "pooler", None) is not None:
        for param in model.bert.pooler.parameters():
            param.requires_grad = True
    for param in model.classifier.parameters():
        param.requires_grad = True

    total_params = sum(p.numel() for p in model.parameters())
    trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
    rss_after_load_mb = proc.memory_info().rss / (1024**2)

    encoder_params = [
        p
        for n, p in model.named_parameters()
        if p.requires_grad and not n.startswith("classifier.")
    ]
    head_params = [
        p
        for n, p in model.named_parameters()
        if p.requires_grad and n.startswith("classifier.")
    ]

    optimizer = torch.optim.AdamW(
        [
            {"params": encoder_params, "lr": CONFIG["encoder_lr"]},
            {"params": head_params, "lr": CONFIG["head_lr"]},
        ],
        weight_decay=CONFIG["weight_decay"],
    )
    total_steps = len(train_loader) * CONFIG["max_epochs"]
    warmup_steps = int(total_steps * CONFIG["warmup_ratio"])
    scheduler = get_linear_schedule_with_warmup(
        optimizer, num_warmup_steps=warmup_steps, num_training_steps=total_steps
    )

    best_macro_f1 = -1.0
    best_val_loss = float("inf")
    best_epoch = 0
    epochs_without_improvement = 0
    history: List[Dict[str, Any]] = []
    rss_peak_mb = rss_after_load_mb

    t_train_start = time.perf_counter()
    for epoch in range(1, CONFIG["max_epochs"] + 1):
        t_ep = time.perf_counter()
        model.train()
        running_loss = 0.0
        seen = 0

        for batch in train_loader:
            optimizer.zero_grad()
            batch = {k: v.to(device) for k, v in batch.items()}
            outputs = model(**batch)
            loss = outputs.loss
            loss.backward()
            torch.nn.utils.clip_grad_norm_(
                [p for p in model.parameters() if p.requires_grad], max_norm=1.0
            )
            optimizer.step()
            scheduler.step()

            bs = batch["input_ids"].size(0)
            running_loss += float(loss.item()) * bs
            seen += bs
            rss_now = proc.memory_info().rss / (1024**2)
            if rss_now > rss_peak_mb:
                rss_peak_mb = rss_now

        train_loss = running_loss / seen if seen else 0.0
        val_loss, val_preds, _ = evaluate_model(model, val_loader, device)
        val_ep_metrics = compute_metrics_dict(y_val, val_preds)
        ep_seconds = time.perf_counter() - t_ep

        ep_record = {
            "epoch": epoch,
            "train_loss": round(train_loss, 4),
            "val_loss": round(val_loss, 4),
            "val_accuracy": val_ep_metrics["accuracy"],
            "val_macro_f1": val_ep_metrics["macro_f1"],
            "epoch_seconds": round(ep_seconds, 2),
            "rss_mb": round(proc.memory_info().rss / (1024**2), 2),
        }
        history.append(ep_record)
        print(json.dumps(ep_record), flush=True)

        improved = (val_ep_metrics["macro_f1"] > best_macro_f1 + 1e-4) or (
            abs(val_ep_metrics["macro_f1"] - best_macro_f1) <= 1e-4
            and val_loss < best_val_loss - 1e-4
        )
        if improved:
            best_macro_f1 = val_ep_metrics["macro_f1"]
            best_val_loss = val_loss
            best_epoch = epoch
            epochs_without_improvement = 0
            model.save_pretrained(ARTIFACT_DIR)
            tokenizer.save_pretrained(ARTIFACT_DIR)
        else:
            epochs_without_improvement += 1
            if epochs_without_improvement >= CONFIG["early_stopping_patience"]:
                print(
                    f"Early stopping at epoch {epoch} (best_epoch={best_epoch}, best_macro_f1={best_macro_f1:.4f})",
                    flush=True,
                )
                break

    train_duration_seconds = time.perf_counter() - t_train_start

    # Reload single best saved checkpoint cleanly to generate final validation & train metrics + latency
    del model
    best_model = AutoModelForSequenceClassification.from_pretrained(ARTIFACT_DIR)
    best_model.to(device)
    best_model.eval()

    _, train_preds, _ = evaluate_model(best_model, train_eval_loader, device)
    train_metrics = compute_metrics_dict(y_train, train_preds)

    t_batch = time.perf_counter()
    _, val_preds, val_probs = evaluate_model(best_model, val_loader, device)
    val_batch_ms = (time.perf_counter() - t_batch) * 1000.0
    val_metrics = compute_metrics_dict(y_val, val_preds)

    # Single-utterance CPU latency across all 122 validation examples
    single_latencies_ms = []
    with torch.no_grad():
        for r in val_rows:
            t0 = time.perf_counter()
            enc = tokenizer(
                r["text"],
                return_tensors="pt",
                truncation=True,
                max_length=CONFIG["max_length"],
            )
            _ = best_model(**enc)
            single_latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    label_mapping = {
        "target_classes": TARGET_CLASSES,
        "label_to_id": LABEL_TO_ID,
        "id_to_label": {str(k): v for k, v in ID_TO_LABEL.items()},
    }
    (ARTIFACT_DIR / "label_mapping.json").write_text(
        json.dumps(label_mapping, indent=2), encoding="utf-8"
    )

    val_prediction_rows = []
    for row, pred_id, prob_vec in zip(val_rows, val_preds, val_probs):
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

    training_config_out = {
        **CONFIG,
        "backbone_license": "MIT (ai4bharat/IndicBERTv2-MLM-only)",
        "max_observed_token_length": max_observed_len,
        "total_parameters": total_params,
        "trainable_parameters": trainable_params,
        "trainable_percent": round(100.0 * trainable_params / total_params, 2),
        "frozen_scope": f"embeddings + encoder.layer.0..{unfreeze_start - 1}",
        "trainable_scope": f"encoder.layer.{unfreeze_start}..{total_layers - 1} + pooler + classifier",
        "best_epoch": best_epoch,
    }
    (ARTIFACT_DIR / "training_config.json").write_text(
        json.dumps(training_config_out, indent=2), encoding="utf-8"
    )

    summary = {
        "model_name": "Model B: IndicBERTv2 Fine-Tuned 4-Class Classifier",
        "training_config": training_config_out,
        "epoch_history": history,
        "training_metrics": train_metrics,
        "validation_metrics": val_metrics,
        "resource_and_latency": {
            "total_train_seconds": round(train_duration_seconds, 2),
            "validation_batch_122_ms": round(val_batch_ms, 2),
            "single_utterance_mean_ms": round(float(np.mean(single_latencies_ms)), 2),
            "single_utterance_p95_ms": round(
                float(np.percentile(single_latencies_ms, 95)), 2
            ),
            "process_rss_start_mb": round(rss_start_mb, 2),
            "process_rss_after_load_mb": round(rss_after_load_mb, 2),
            "process_rss_peak_mb": round(rss_peak_mb, 2),
            "artifact_dir_total_mb": round(dir_size_bytes(ARTIFACT_DIR) / (1024**2), 2),
        },
        "provenance": {
            "train_split": "data/processed/language_id_train.jsonl (648 synthetic, human_reviewed=false)",
            "validation_split": "data/processed/language_id_validation.jsonl (122 synthetic, human_reviewed=false)",
        },
    }
    (ARTIFACT_DIR / "metrics.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("Best Epoch:", best_epoch, "Train Acc/F1:", train_metrics["accuracy"], train_metrics["macro_f1"])
    print("Val Acc/F1:", val_metrics["accuracy"], val_metrics["macro_f1"])
    print(json.dumps(val_metrics, indent=2))


if __name__ == "__main__":
    main()
