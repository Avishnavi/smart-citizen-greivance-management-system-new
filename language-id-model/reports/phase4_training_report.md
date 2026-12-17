# Phase 4 Training Report: Custom 4-Class Language Identification Models

**Project Directory:** `language-id-model/`  
**Target Classes (4):** `Tamil`, `English`, `Tanglish`, `Tamil-English (Code-Mixed)`  
**Data Provenance:** Derived strictly from Phase 3 prepared splits ([dataset_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/processed/dataset_manifest.json)):  
- `data/processed/language_id_train.jsonl`: **648** synthetic utterances (`Tamil: 174`, `English: 183`, `Tanglish: 156`, `Tamil-English (Code-Mixed): 135`)  
- `data/processed/language_id_validation.jsonl`: **122** synthetic utterances (`Tamil: 21`, `English: 21`, `Tanglish: 42`, `Tamil-English (Code-Mixed): 38`)  
- `source: "synthetic"`, `human_reviewed: false`; zero conversation-ID or duplicate-text overlap between train and validation; frozen 14-example and 12-dialogue benchmarks untouched.

---

## 1. Environment & Dependency Diagnosis

- **Python / Runtime:** `Python 3.13.15` (isolated `language-id-model/.venv`, CPU-only host with `15.70 GB` total RAM, `3.62 GB` available RAM at pre-training check, `12` logical CPUs).
- **Library Compatibility Fix (`scikit-learn`):** Installing `scikit-learn==1.10.0` initially triggered `WinError 4551: An Application Control policy has blocked this file` on `sparsefuncs_fast.cp313-win_amd64.pyd` (which also blocked `transformers` via its optional `sklearn.metrics` import). Downgrading inside `.venv` to **`scikit-learn==1.6.1`** (`scipy==1.18.1`, `numpy==2.5.5`, `joblib==1.6.0`, `psutil==7.2.2`) resolved the DLL load cleanly without altering global Python.
- **Verified `.venv` Core Stack (`requirements.txt`):** `torch==2.15.0+cpu`, `transformers==4.57.6`, `scikit-learn==1.6.1`, `scipy==1.18.1`, `joblib==1.6.0`, `psutil==7.2.2`, `numpy==2.5.5`.

---

## 2. Model A: Word + Character TF-IDF + Logistic Regression

- **Training Script:** [train_logreg.py](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/src/training/train_logreg.py)
- **Validation Prevention:** Six candidate configurations were compared solely using **5-fold `StratifiedGroupKFold(n_splits=5)` grouped by `conversation_id`** on the `648` training utterances before refitting the winner once and evaluating on `122` validation utterances.
- **Random Seed:** `42`; **Solver:** `LogisticRegression(solver="lbfgs", max_iter=2000)`.

### 5-Fold Group CV Experiments (on Training Split Only)

| Experiment | Word n-grams / Max | Char Analyzer / n-grams / Max | `min_df` | `C` | CV5 Macro F1 (Mean ± Std) | CV5 Accuracy |
|---|---|---|---:|---:|---:|---:|
| `exp1_word12_charwb35_C1` | `(1,2)` / 5k | `char_wb` `(3,5)` / 15k | 1 | 1.0 | `0.9461 ± 0.0255` | `0.9521` |
| `exp2_word12_charwb35_C3` | `(1,2)` / 8k | `char_wb` `(3,5)` / 20k | 1 | 3.0 | `0.9411 ± 0.0211` | `0.9475` |
| `exp3_word13_charwb25_C3` | `(1,3)` / 10k | `char_wb` `(2,5)` / 25k | 1 | 3.0 | `0.9449 ± 0.0229` | `0.9506` |
| **`exp4_word13_char25_C3` *(selected)*** | `(1,3)` / 10k | `char` `(2,5)` / 25k | 1 | 3.0 | **`0.9483 ± 0.0186`** | **`0.9537`** |
| `exp5_word12_charwb36_C5_mindf2` | `(1,2)` / 10k | `char_wb` `(3,6)` / 25k | 2 | 5.0 | `0.9428 ± 0.0251` | `0.9491` |
| `exp6_word12_charwb25_C10` | `(1,2)` / 12k | `char_wb` `(2,5)` / 30k | 1 | 10.0 | `0.9467 ± 0.0203` | `0.9522` |

### Model A Final Metrics & Artifacts (`models/logistic_regression/`)
- **Features:** `10,000` word features + `25,000` character features = `35,000` total sparse dimensions (`sublinear_tf=True`, regex token pattern preserving both Tamil Unicode `\u0B80-\u0BFF` and Latin `\b\w+\b`).
- **Training Fit:** `1.0000` accuracy (`648/648`), `1.0000` Macro F1; `final_fit_seconds = 0.9576 s` (`22.10 s` total including 30 CV fits).
- **Validation Performance (`N = 122`):** **Accuracy = `0.9508` (`116/122`)**, **Macro Precision = `0.9577`**, **Macro Recall = `0.9637`**, **Macro F1 = `0.9596`**.
- **Resource & Latency:** Peak RSS = `160.11 MB`; `tfidf_logreg_pipeline.joblib` = `2.35 MB` (`4.77 MB` total artifact directory); single-utterance CPU latency = `3.037 ms` mean (`4.646 ms` p95); batch-122 latency = `33.25 ms`.

---

## 3. Model B: Fine-Tuned `ai4bharat/IndicBERTv2-MLM-only` (4-Class Sequence Classifier)

- **Backbone Verification:** Verified on Hugging Face Hub (`ai4bharat/IndicBERTv2-MLM-only`, **MIT License**, `BertForMaskedLM`, `12` layers, `hidden_size=768`, `12` heads, `vocab_size=250,000`, `278,044,420` parameters).
- **Architecture:** Single-pass `AutoModelForSequenceClassification(..., num_labels=4)` directly mapping subword representations of Tamil Unicode + Latin script jointly into `[Tamil, English, Tanglish, Tamil-English (Code-Mixed)]` **without IndicLID's FastText routing gate**.
- **CPU / Memory Strategy (`train_indicbertv2.py`):**
  - Frozen `bert.embeddings` (~`192M` vocab params) and `encoder.layer.0..9`.
  - Unfrozen top 2 encoder layers (`encoder.layer.10..11`) + `bert.pooler` + fresh `classifier` head = **`14,769,412` trainable parameters (`5.31%`)**.
  - Dynamic batch padding (`DataCollatorWithPadding`), `max_length = 128` (`max_observed_token_length = 78`), `batch_size = 16`, `AdamW` (`encoder_lr = 5e-5`, `head_lr = 2e-4`, `weight_decay = 0.01`, 10% linear warmup), gradient clipping `1.0`, `max_epochs = 8`, validation Macro-F1 early stopping (`patience = 3`).

### Epoch History

| Epoch | Train Loss | Val Loss | Val Accuracy | Val Macro F1 | Epoch Time (s) | Process RSS (MB) |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1.2022 | 0.7507 | 0.7459 | 0.7500 | 49.97 | 1359.26 |
| 2 | 0.3390 | 0.2567 | 0.9098 | 0.9251 | 48.71 | 2054.29 |
| 3 | 0.1519 | 0.1619 | 0.9262 | 0.9370 | 48.21 | 2057.86 |
| 4 | 0.1089 | 0.1249 | 0.9508 | 0.9625 | 48.22 | 2054.85 |
| 5 | 0.0762 | 0.1026 | 0.9590 | 0.9686 | 47.19 | 2055.04 |
| **6 *(best)*** | **0.0685** | **0.1251** | **0.9672** | **0.9750** | **51.29** | **2076.07** |
| 7 | 0.0526 | 0.0959 | 0.9590 | 0.9687 | 49.03 | 2052.56 |
| 8 | 0.0526 | 0.1088 | 0.9590 | 0.9687 | 47.86 | 2057.89 |

### Model B Final Metrics & Artifacts (`models/indicbertv2/`)
- **Best Checkpoint:** Saved from **Epoch 6** (`models/indicbertv2/`).
- **Training Fit (`N = 648`):** `0.9861` accuracy (`639/648`), `0.9845` Macro F1.
- **Validation Performance (`N = 122`):** **Accuracy = `0.9672` (`118/122`)**, **Macro Precision = `0.9762`**, **Macro Recall = `0.9762`**, **Macro F1 = `0.9750`**.
- **Resource & Latency:** Total training time = `400.25 s` (~`6.7 min`); Peak RSS = `2,148.55 MB` (`~2.10 GB`); `artifact_dir_total_mb = 1,068.13 MB`; single-utterance CPU latency = `43.52 ms` mean (`55.05 ms` p95); batch-122 latency = `4,124.88 ms`.
