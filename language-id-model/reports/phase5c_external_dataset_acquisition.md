# Phase 5C Report: Controlled External Dataset Acquisition & Inspection

**Execution Date:** `2026-12-16`  
**Scope:** Controlled download & inspection of **DravidianCodeMix** and **AI4Bharat Bhasha-Abhijnaanam**, plus metadata/access feasibility verification for **AI4Bharat IndicVoices** (not downloaded). Zero training, weight edits, or split additions were performed.

---

## 1. Download Verification, Licences, Versions & Storage

| Dataset | Official Source & Pinned Revision | Verified Licence | Downloaded Archives & SHA-256 | Local Storage Path |
|---|---|---|---|---|
| **DravidianCodeMix** | `github.com/bharathichezhiyan/DravidianCodeMix-Dataset` (`ee359bb86c4f1141a9eb8a4b5e6297bf9266d3ab`) & `zenodo.org/records/4750858` | **CC BY 4.0** *(per Zenodo record 4750858; attribution required)* | `DravidianCodeMix-2020.zip` (`10,793,728` B, SHA-256: `ec5c63e0a0f3122656680e46df6ed418849231a759758303efe0849441f1bd9c`) + `README.md` | `data/external/raw/dravidian_codemix/` |
| **AI4Bharat Bhasha-Abhijnaanam** | `huggingface.co/datasets/ai4bharat/Bhasha-Abhijnaanam` (`c54a95d9b9d62c891a03bd5da60715df7176b097`) | **CC0-1.0** *(Public Domain Dedication)* | `bhasha-abhijnaanam.zip` (`10,706,705` B, SHA-256: `be4bd82c5b9b54528393bcbf4542a4f7f2ac9ee4fc1a3609f0ed685a1d252c19`) + `README.md` | `data/external/raw/bhasha_abhijnaanam/` |
| **AI4Bharat IndicVoices** *(Feasibility only)* | `huggingface.co/datasets/ai4bharat/IndicVoices` (`c96f9088f138cf89d419da7e8e643e1f05c00a87`) | **CC BY 4.0** *(HF `gated: auto`)* | **NOT DOWNLOADED** (`46.38 GB` across 120 Tamil Parquet files bundling audio) | N/A *(manifest only)* |

**Generated Manifests (`data/external/manifests/`):**
- [dravidian_codemix_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/manifests/dravidian_codemix_manifest.json)
- [bhasha_abhijnaanam_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/manifests/bhasha_abhijnaanam_manifest.json)
- [indicvoices_feasibility_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/manifests/indicvoices_feasibility_manifest.json)

---

## 2. Detailed Inspection Findings

### 2.1 `DravidianCodeMix` (Tamil–English Subset)
- **Granularity & Domain:** Comment/sentence-level YouTube social-media comments (`24` files total across Tamil, Malayalam, and Kannada; Malayalam & Kannada untouched).
- **Schema & Parsing Irregularities (8 Tamil CSV files):** All files are **headerless** and vary across formats:
  - `tamil_sentiment_full.csv`: `tab_label_text` (`44,020` valid parsed rows + `141` malformed/blank lines).
  - `tamil_sentiment_full_train.csv`: `tab_text_label` (`35,220` rows).
  - `tamil_sentiment_full_dev.csv` (`4,398`) & `tamil_sentiment_full_test.csv` (`4,402`): **semicolon-delimited (`;`)** `text;label;`.
  - `tamil_offensive_full.csv` (`43,919`): `tab_label_text`; `tamil_offensive_full_{train,dev,test}.csv` (`35,139` / `4,388` / `4,392`): `tab_text_label`.
- **Internal Overlap & Deduplication:**
  - `43,373` normalized comments appear in **both** the Sentiment and Offensive collections.
  - Sentiment splits contain `73` normalized `train↔dev`, `73` `train↔test`, and `14` `dev↔test` duplicates (`535` normalized duplicates inside `tamil_sentiment_full.csv`).
  - **Combined Unique Normalized Tamil Comments:** **`43,499`**.
- **Script Distribution Across `43,499` Unique Comments:**
  - `latin_only`: **`35,176`** (`80.9%`)
  - `tamil_unicode_only`: **`6,284`** (`14.4%`)
  - `dual_script_tamil_and_latin`: **`1,971`** (`4.5%`)
  - `non_alphabetic_or_symbols`: **`67`** (`0.15%`)
- **4-Class Compatibility:** Original labels are **Sentiment** (`Positive: 24,873`, `unknown_state: 6,904`, `Negative: 5,228`, `Mixed_feelings: 4,928`, `not-Tamil: 2,087` in sentiment full) and **Offensive** (`Not_offensive: 31,808`, `Offensive_*: 10,325`, `not-Tamil: 1,786`). They **cannot** be mapped to `[Tamil, English, Tanglish, Code-Mixed]`; human relabeling is mandatory.

### 2.2 `AI4Bharat Bhasha-Abhijnaanam`
- **Granularity & Structure (`bhasha-abhijnaanam.json`):** Single JSON (`SHA-256: 7f3290c418c00306b3ba9d5abf41bb6dfec827b4ccc4438651b70fab1787b787`) containing **`88,014` sentence records across `22` Indian languages** (`Dakshina: 51,720`, `Flores-200: 20,240`, `Manually-Collected: 16,054`).
- **Fields:** `unique_identifier`, `native sentence`, `romanized sentence`, `language`, `script`, `source`.
- **Important Negative Finding (`English`):** **`0` English records exist** in `bhasha-abhijnaanam.json` (English appears in IndicLID's separate training/evaluation setup, not inside this Hugging Face JSON).
- **Separate Tamil Subsets (`5,814` Tamil records):**
  - **Native Tamil (`5,814` non-empty sentences):** `Dakshina: 4,802`, `Flores-200: 1,012` (`5,633` Tamil-Unicode-only, `181` dual-script Tamil Unicode + embedded Latin tokens; `35` exact / `36` normalized duplicates).
  - **Romanized Tamil (`4,802` non-empty sentences):** All `4,802` come from `Dakshina`; the `1,012` `Flores-200` rows have empty `""` `romanized sentence` (`4,799` Latin-only, `3` containing stray Tamil script; `35` exact / `36` normalized duplicates).
- **4-Class Compatibility:** Native Tamil (`tam_Tamil`) and Romanized Tamil (`tam_Latn`) must remain separate formal anchor subsets; it supplies **zero `English`** and **zero `Code-Mixed`**.

### 2.3 `AI4Bharat IndicVoices` Access & Feasibility
- Authenticated Hugging Face Hub inspection shows `gated: auto` (`CC BY 4.0`, commit `c96f9088f138cf89d419da7e8e643e1f05c00a87`).
- The Tamil config contains `422,963` train + `5,276` validation rows across **`120` Parquet files totaling `46.38 GB`** (`59.16 GB` unpacked) because audio bytes are embedded. Text fields (`text`, `verbatim`, `normalized`, `unsanitized_verbatim`, `unsanitized_normalized`, `scenario`, `task_name`) are ideal for spoken/ASR LID later **only** via authenticated streaming (`HF_TOKEN`) or selective column reads, not full download.

---

## 3. Cross-Dataset Overlap Results (`exact`, `normalized`, and `near >= 0.85`)

| Reference Dataset | Items Checked | Overlap w/ `Bhasha-Abhijnaanam` Tamil (`10,616`) | Overlap w/ `DravidianCodeMix` Unique (`43,499`) |
|---|---:|---|---|
| `language_id_train.jsonl` | 648 | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| `language_id_validation.jsonl` | 122 | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| `language_id_excluded.jsonl` | 22 | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| `intakeTrainingDataset.json` *(frozen)* | 14 | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| `intakeIndependentEvalSet.json` *(frozen)* | 18 turns | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| `Smart_citizen_dataset.xlsx` | 25 | `0` exact / `0` norm / `0` near | `0` exact / `0` norm / `0` near |
| **`Bhasha-Abhijnaanam` Tamil vs `DravidianCodeMix`** | `10,616` vs `43,499` | — | **`0` exact / `0` norm / `0` near** |

All downloaded external subsets are **100% disjoint** from our local datasets and from each other.

---

## 4. Recommendations for Annotation & Next Phase

1. **Deduplicate & Sample `DravidianCodeMix` Safely:** Work strictly from the `43,499` deduplicated Tamil comments (dropping `67` symbol-only lines and `not-Tamil` non-target languages unless mapped to `English`), then stratify across `latin_only` (`Tanglish` / `Code-Mixed` / `English`), `tamil_unicode_only`, and `dual_script_tamil_and_latin` (`1,971` high-value dual-script items!).
2. **Human Relabeling Under Rule 2B:** Relabel an initial curated sample (e.g., `400–600` comments across the 4 classes, keeping `source: "DravidianCodeMix_human_youtube"` and explicit annotation audit flags) to build an **independent external evaluation slice** (and optionally a separate human-grounded training augmentation slice after locking the test slice!).
3. **Use `Bhasha-Abhijnaanam` Only as a Deduplicated Formal Anchor:** Deduplicate the `36` internal duplicates in its `5,814` native + `4,802` Romanized Tamil sentences, and never merge it blindly with social code-mixed scores (also remember our Model B backbone `IndicBERTv2` did not train on `Bhasha-Abhijnaanam`, whereas Phase 2 IndicLID *was* evaluated on `Bhasha-Abhijnaanam`).
4. **Source English External Anchor Separately:** Because `Bhasha-Abhijnaanam` JSON has `0` English rows, if an external non-grievance `English` anchor is desired alongside `DravidianCodeMix` English comments, verify a clean public English sentence set separately.
5. **Defer `IndicVoices` Until `HF_TOKEN` Streaming Is Configured:** Only stream text columns (`verbatim` / `unsanitized_verbatim` + `scenario`) if voice-transcript evaluation is prioritized in a later phase.
