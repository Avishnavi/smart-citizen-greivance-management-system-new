# Multilingual Grievance Language Identification (`language-id-model`)

Standalone Python machine-learning subproject for developing a **4-class Language Identification (LID) model** for citizen civic grievances:

1. **Tamil** (Tamil Unicode script)
2. **English**
3. **Tanglish** (Tamil written using Latin script)
4. **Tamil-English (Code-Mixed)**

Built on top of insights and baseline benchmarking from the official [AI4Bharat IndicLID](https://github.com/AI4Bharat/IndicLID) project, kept completely decoupled from the React/Vite frontend and Node.js/Express backend.

---

## Directory Structure

```text
language-id-model/
├── data/
│   ├── raw/            # Temporary staging for external/public LID corpora or read-only dataset exports (gitignored)
│   └── processed/      # Cleaned train/validation/test splits formatted for modeling (gitignored)
├── src/
│   ├── data_prep/      # Scripts for label normalization, utterance extraction, and leakage checks
│   ├── evaluation/     # Zero-shot IndicLID baselines, heuristic comparisons, confusion matrices, and per-class F1 scripts
│   ├── inference/      # Standalone prediction utilities and optional local inference wrappers
│   └── training/       # Model training and fine-tuning scripts for the 4-class classifier
├── models/             # Downloaded pretrained backbones, checkpoints, and fine-tuned weights (gitignored)
├── reports/            # Experiment summaries, evaluation metrics tables, and error-analysis markdown/JSON reports
├── .venv/              # Isolated Python virtual environment (gitignored)
├── .gitignore          # Excludes virtual envs, Python caches, weights, datasets, and temporary outputs
├── requirements.txt    # Verified Python dependencies (pinned only after installation)
└── README.md           # Project overview and folder documentation
```

---

## Current Phase Status

- **Phases 1–4 Complete (Synthetic Splits):** Evaluated pretrained IndicLID baseline (`reports/phase3_*`), prepared clean synthetic 4-class splits (`data/processed/`, 648 train / 122 validation), and trained custom Model A (`models/logistic_regression/tfidf_logreg_pipeline.joblib`, tracked in Git) and Model B (`models/indicbertv2/`, >1 GB checkpoint excluded from Git; reproducible via `src/training/train_indicbertv2.py`).
- **Phase 5C–5D Prepared (Annotation Pending):** External dataset manifests, instructions, and `THIRD_PARTY_NOTICES.md` are included; raw external archives (`data/external/raw/`), unverified workbooks (`Smart_citizen_dataset.xlsx`), and `.xlsx` annotation pilots remain excluded from Git. Human annotation has not yet been completed.
