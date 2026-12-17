# Smart Citizen Grievance Management System

Full-stack municipal civic grievance portal using React, TypeScript, Vite, Node.js, Express, and MongoDB Atlas, with unified multilingual language identification and grievance understanding across manual text, voice transcripts, and optional AI conversational intake.

---

## 1. Prerequisites & Node.js Setup

- **Node.js** (v18+ / v20+ LTS recommended) and **npm**
- **MongoDB** / MongoDB Atlas connection string (or in-memory test mode when disconnected for isolated script checks)
- **Optional:** Python 3.10–3.13 environment if enabling the local scikit-learn TF-IDF + Logistic Regression language identification worker

### Install Dependencies

From the repository root:

```bash
# Install frontend dependencies
npm install

# Install backend dependencies
cd server
npm install
cd ..
```

### Environment Configuration

Copy `.env.example` or `server/.env.example` to `server/.env` (never commit `.env` files):

```env
PORT=5000
CLIENT_URL=http://localhost:5173
NODE_ENV=development
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-host>/<options>
DATABASE_NAME=<database_name>
JWT_SECRET=<strong_random_secret>
JWT_EXPIRES_IN=7d
```

Optional external LLM enrichment variables (when unset, the system uses deterministic multilingual NLU):

```env
LLM_PROVIDER=gemini   # or openai
LLM_API_KEY=<your_provider_api_key>
```

### Build & Startup

```bash
# Start backend Express server (from server/)
cd server
npm start        # or: npm run dev

# In a second terminal from repository root:
npm run dev      # Frontend Vite dev server (http://localhost:5173)
npm run build    # TypeScript check + Vite production bundle (tsc -b && vite build)
```

---

## 2. Unified Language Identification & Grievance Understanding

All three citizen input methods (manual text, browser voice-transcribed text, and AI conversational intake) route through `understandGrievance()` (`server/services/grievanceUnderstandingService.js`):

- **Supported Languages:** English, Tamil (Unicode), Tanglish (Romanized Tamil), and Tamil-English (Code-Mixed).
- **Disabled / Unsupported Languages:** Hindi, Telugu, Kannada, and Malayalam language packs remain disabled (`enabled: false`), and unsupported scripts or unrecognized gibberish are labeled `Unknown` (`isUncertain: true`) rather than defaulting to `English`.
- **Pipeline Behavior:** Preserves `originalText` and `inputModality`, normalizes spelling/STT noise and spoken Tamil/Tanglish forms, extracts location/duration/impact, detects multi-issue reports and vague inputs requiring clarification, handles explicit corrections/contradictions, and prevents background workflow orchestration (`server/services/workflowOrchestrator.js`) from overwriting richer pre-resolved intake understanding.

### Deterministic Fallback (Default Safe Mode)

`server/utils/languageDetector.js` runs script ratios, unsupported-script guards, and lexicons/suffix rules deterministically. **Whenever the optional Python ML worker is unavailable, disabled, unprovisioned on a fresh clone, times out on startup/inference, or returns low-confidence/narrow-margin scores, language detection automatically falls back to this deterministic engine without crashing or blocking Node startup.**

---

## 3. Optional Python ML Language Identification Worker

To enable local ML enhancement (`Model A`: word + character TF-IDF + Logistic Regression) alongside deterministic script/lexicon guards, configure the isolated Python stdio worker (`server/scripts/lid_worker.py` via `server/services/lidModelService.js`).

> **Note on Fresh Clones:** Trained model checkpoints (`models/`), datasets (`data/`), and `.venv/` are gitignored under `language-id-model/.gitignore`. On a clean clone without those artifacts provisioned locally, the backend runs cleanly using deterministic fallback mode.

### Required Python Packages & Verified Versions

Runtime inference imports **only** the lightweight linear pipeline (no PyTorch or Transformers needed):

- **Python:** `3.13` (tested on `3.13.15`, CPU-only; isolated `.venv` recommended)
- **`scikit-learn==1.6.1`** *(verified compatible on Windows; newer builds such as `1.10.0` triggered Windows Application Control DLL blocking on `sparsefuncs_fast` in local testing)*
- **`joblib==1.6.0`**
- **`numpy==2.5.5`**
- **`scipy==1.18.1`**

Example isolated setup at repository root:

```bash
python -m venv language-id-model/.venv
# Windows PowerShell:
language-id-model\.venv\Scripts\python.exe -m pip install scikit-learn==1.6.1 joblib==1.6.0 numpy==2.5.5 scipy==1.18.1
```

### Required Model Artifacts

The lightweight trained Model A runtime artifacts are included directly in the repository under `language-id-model/models/logistic_regression/`:

- `language-id-model/models/logistic_regression/tfidf_logreg_pipeline.joblib` (`~2.36 MB`)
- `language-id-model/models/logistic_regression/label_mapping.json`

On a fresh clone, installing Python `3.13` plus `scikit-learn==1.6.1`, `joblib==1.6.0`, `numpy==2.5.5`, and `scipy==1.18.1` into `language-id-model/.venv` enables Model A inference automatically. Without Python configured, the Node backend still runs seamlessly via deterministic fallback.

### ML Worker Environment Variables

| Variable | Purpose | Default / Behavior |
|---|---|---|
| `DISABLE_ML_LID` | Set to `1` to disable spawning the Python ML worker completely and force deterministic mode. | Unset (auto-detects worker/artifacts) |
| `LID_PYTHON_EXECUTABLE` | Path to Python executable containing `scikit-learn`, `joblib`, and `numpy`. | `language-id-model/.venv/Scripts/python.exe` (Windows) or `language-id-model/.venv/bin/python` (Unix) |
| `LID_MODEL_ARTIFACT` | Path to the serialized scikit-learn TF-IDF + Logistic Regression pipeline (`.joblib`). | `language-id-model/models/logistic_regression/tfidf_logreg_pipeline.joblib` |
| `LID_LABEL_MAPPING` | Path to JSON label mapping (`id_to_label`) matching the trained pipeline classes. | `language-id-model/models/logistic_regression/label_mapping.json` |
| `LID_STARTUP_TIMEOUT_MS` | Cold-start timeout (ms) before treating worker boot as a transient timeout and falling back cleanly (never permanently disables ML on transient slow boot). | `15000` (minimum `50`) |

---

## 4. Language Identification Research, Datasets & Attribution (`language-id-model/` & `server/data/`)

### Included Project Datasets & Scripts

All included datasets are synthetically authored (`human_reviewed: false` in metadata) for grievance intake & 4-class LID development/benchmarking:

- `server/data/datasetSchema.json` & `server/data/DATASET_ENGINEERING_PLAN_AND_GUIDELINES.md` — Dataset schema and annotation rules
- `server/data/intakePilot50Dataset.json` (50 synthetic conversations) & `server/data/intake500Dataset.json` (500 synthetic conversations)
- `server/data/intakeTrainingDataset.json` (14 frozen NLU base test cases) & `server/data/intakeIndependentEvalSet.json` (12 frozen multi-turn NLU evaluation cases)
- `language-id-model/data/processed/` — Derived synthetic 4-class utterance splits (`language_id_train.jsonl`: 648, `language_id_validation.jsonl`: 122, `language_id_excluded.jsonl`: 22), manifest, and annotation guidelines
- `language-id-model/src/` — Data preparation, baseline evaluation (`evaluate_indiclid_baseline.py`), custom training (`train_logreg.py`, `train_indicbertv2.py`), and CLI inference (`predict_custom_lid.py`)
- `language-id-model/reports/` — Phase 3–5 evaluation, error analysis, and audit reports

### Excluded Third-Party Models & External Datasets (Official Links)

Large third-party/heavy weights (`>100 MB` IndicBERTv2/IndicLID checkpoints), virtual environments (`language-id-model/.venv/`), raw third-party corpora (`language-id-model/data/external/raw/`), unverified workbooks (`Smart_citizen_dataset.xlsx`), and annotation `.xlsx` pilots are intentionally excluded. See [language-id-model/THIRD_PARTY_NOTICES.md](language-id-model/THIRD_PARTY_NOTICES.md) for licenses, attribution, and download sources:

- **AI4Bharat IndicLID v1.0** (MIT): https://github.com/AI4Bharat/IndicLID
- **AI4Bharat IndicBERTv2** (`ai4bharat/IndicBERTv2-MLM-only`, MIT): https://huggingface.co/ai4bharat/IndicBERTv2-MLM-only *(reproducible via `language-id-model/src/training/train_indicbertv2.py`)*
- **DravidianCodeMix** (CC BY 4.0): https://github.com/bharathichezhiyan/DravidianCodeMix-Dataset & https://zenodo.org/records/4750858
- **AI4Bharat Bhasha-Abhijnaanam** (CC0-1.0): https://huggingface.co/datasets/ai4bharat/Bhasha-Abhijnaanam
- **AI4Bharat IndicVoices** (CC BY 4.0, gated access): https://huggingface.co/datasets/ai4bharat/IndicVoices
- Acquisition helper script (for external evaluation prep): `python language-id-model/src/data_prep/acquire_external_datasets.py`

---

## 5. Offline Verification Scripts & Current Limitations

```bash
# Isolated LID + NLU + cross-modality parity tests (in-memory, zero MongoDB writes)
node server/scripts/verify-unified-understanding.js

# Offline NLU benchmark (Base 14 + Independent 12 synthetic sets)
node server/scripts/eval-intake-benchmark.js

# Deterministic-only benchmark check (PowerShell)
$env:DISABLE_ML_LID='1'; node server/scripts/eval-intake-benchmark.js; Remove-Item Env:DISABLE_ML_LID
```

**Evaluation Limitations:**
- Existing benchmark and verification datasets are **synthetically authored** (`human_reviewed: false`); no human-validated ground-truth evaluation has been completed yet.
- Audio file upload and server-side ASR/STT remain deferred to the Voice ASR phase; voice input currently relies on browser Web Speech API transcripts (`en-IN` / `ta-IN`).
