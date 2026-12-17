# Phase 5 Audit Report: `Smart_citizen_dataset.xlsx` for Language Identification

**Audited File:** `language-id-model/data/raw/Smart_citizen_dataset.xlsx` (`10,443` bytes, `SHA-256: 741b74a47ef602ba5aaa7166c0e56c37740d88416b76276e06e558b11625e7c2`)  
**Audit Scope:** Strictly read-only inspection against Phase 3 annotation guidelines ([language_id_annotation_guidelines.md](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/processed/language_id_annotation_guidelines.md)), Phase 3 prepared splits ([dataset_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/processed/dataset_manifest.json)), and frozen benchmarks. No models were trained or modified.

---

## 1. Dataset Overview & Structural Statistics

- **Workbook Structure:** Single worksheet (`Sheet1`) containing **26 rows** (`1` header row + **`25` data rows**, `id = 1..25`).
- **Columns (`8`):** `id`, `complaint_text`, `language`, `category`, `primary department`, `secondary department`, ` source type` *(note leading space in column header)*, `split`.
- **Category & Department Coverage:**
  - Rows `1–24`: All `category = "Garbage"` and `primary department = "Solid Waste Management"`.
  - Row `25` (`"குப்பை எரிப்பு காரணமாக புகை அதிகம்"`): Missing both `category` and `primary department`.
  - **100% Missing (`25/25` null):** `secondary department`, ` source type`, `split`.
- **Missing Text / Language Labels:** `0` (`25/25` rows have non-empty `id`, `complaint_text`, and `language`).

### Language Distribution & Utterance Length Statistics (`N = 25`)

| Dataset Label | Count | Share | Words (Min / Max / Avg) | Characters (Min / Max / Avg) |
|---|---:|---:|---|---|
| `Tamil` | 12 | 48.0% | `4` / `7` / `4.92` | `25` / `49` / `37.00` |
| `English` | 10 | 40.0% | `5` / `9` / `6.30` | `31` / `56` / `40.80` |
| `Tanglish` | 3 | 12.0% | `5` / `8` / `6.00` | `25` / `45` / `34.67` |
| `Tamil-English (Code-Mixed)` | 0 | 0.0% | — | — |
| **Total** | **25** | **100.0%** | `4` / `9` / `5.60` | `25` / `56` / `38.24` |

Verification confirms the initial count of **25 records (`12` Tamil, `10` English, `3` Tanglish)**.

---

## 2. Label Quality Evaluation (Against Phase 3 Annotation Guidelines)

Applying `Rule 2B` from [language_id_annotation_guidelines.md](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/processed/language_id_annotation_guidelines.md) without altering source labels:

- **`Tamil` (`12` rows: `id = 1, 2, 3, 7, 8, 9, 10, 14, 20, 23, 24, 25`):** All `12` use Tamil Unicode script cleanly (`சார்` in `id=3` and `மார்க்கெட்` in `id=20` are Tamil-script transliterations, valid under `Tamil`). All `12/12` match `Tamil`.
- **`English` (`10` rows: `id = 11, 12, 13, 15, 16, 17, 18, 19, 21, 22`):** All `10/10` contain English Latin-script vocabulary and syntax only (no Tamil Unicode or Romanized Tamil particles), though `8/10` use compressed headline/telegraphic grammar omitting articles (e.g., `"garbage smell unbearable in street"`, `"garbage dumped near school area"`).
- **`Tanglish` (`3` rows: `id = 4, 5, 6`):** Only **`1` of `3`** is unambiguously `Tanglish`:

### Questionable / Review-Required Examples

| ID | Original Text | Current Label | Suggested Interpretation | Detailed Reason |
|---|---|---|---|---|
| **`5`** | `garbage collection regular ah illa` | `Tanglish` | **Borderline / Candidate `Tamil-English (Code-Mixed)`** | Combines a 3-token English noun/adjective phrase (`"garbage collection regular"`) with Tamil grammatical particle+negation (`"ah illa"`). Under Rule 2B, multi-word English phrases (`"garbage collection"`) push this toward `Code-Mixed` rather than pure isolated-loanword Tanglish, though short colloquial usage can border on Tanglish. |
| **`6`** | `garbage collection regular ah illa in my area` | `Tanglish` | **`Tamil-English (Code-Mixed)`** | Explicitly adds the complete English prepositional clause **`"in my area"`** after `"ah illa"`, mirroring canonical code-mixed patterns like `"in Velachery"` (`DS-04`, `IND-12`). Labeling `id=6` as `Tanglish` indicates a **3-class or script-based labeling assumption** where any Roman-script sentence containing Tamil tokens defaults to `Tanglish` because no `Code-Mixed` class existed. |
| **`25`** | `குப்பை எரிப்பு காரணமாக புகை அதிகம்` | `Tamil` | Language OK (`Tamil`), **Missing metadata** | Language label `Tamil` is valid, but `category` and `primary department` are null/unassigned (content spans `Garbage` burning / `Air & Noise` smoke). |

- **Evidence of Script/Simplified Taxonomy Bias:** The dataset contains zero `Tamil-English (Code-Mixed)` labels, places a genuine code-mixed sentence (`id=6`) under `Tanglish`, and contains zero dual-script (`Tamil Unicode + Latin`) examples.
- **Length / Ambiguity:** Although concise (`4–9` words), all `25` rows express recognizable civic sentences (none are 1–2 word ambiguous interjections like `"ok"` or `"yes"`).

---

## 3. Duplicate, Near-Duplicate, and Cross-Dataset Overlap Analysis

### Internal Duplicates & Parallel Templates Within `Smart_citizen_dataset.xlsx`
- **Exact Raw Text Duplicates:** `0`
- **Normalized Punctuation/Case Duplicates:** `0`
- **High Near-Duplicates (`SequenceMatcher >= 0.80`):**
  1. **`id=5` vs. `id=6` (`sim = 0.8608`):** `"garbage collection regular ah illa"` vs. `"garbage collection regular ah illa in my area"` (direct extension).
  2. **`id=8` vs. `id=23` (`sim = 0.8451`):** `"குப்பை சேகரிப்பு சரியாக நடைபெறவில்லை"` vs. `"குப்பை சேகரிப்பு இன்று நடைபெறவில்லை"` (single-word substitution).
- **Moderate Lexical Overlap (`0.65 <= sim < 0.80`):**
  - `id=5` vs. `id=12` (`0.6761`), `id=6` vs. `id=12` (`0.6585`) sharing `"garbage collection..."`.
- **Cross-Lingual Parallel Pairs (Manual Inspection):**
  - `id=1` (`Tamil`: `"குப்பை 3 நாட்களாக எடுக்கவில்லை"`) ↔ `id=4` (`Tanglish`: `"kuppai 3 naal ah edukkala"`).
  - `id=13` (`English`: `"garbage dumped near school area"`) ↔ `id=14` (`Tamil`: `"பள்ளி அருகே குப்பை குவிந்துள்ளது"`).
  - `id=19` (`English`: `"garbage issue near market area severe smell"`) ↔ `id=20` (`Tamil`: `"மார்க்கெட் அருகே குப்பை பிரச்சனை"`).

### Cross-Dataset Overlap Against Existing Splits & Frozen Sets

| Target Dataset Compared Against | Items Checked | Exact Overlap | Normalized Overlap | Near-Duplicates (`>= 0.65`) |
|---|---:|---:|---:|---:|
| `language_id_train.jsonl` (Phase 3/4) | 648 | 0 | 0 | 0 |
| `language_id_validation.jsonl` (Phase 3/4) | 122 | 0 | 0 | 0 |
| `language_id_excluded.jsonl` (Phase 3) | 22 | 0 | 0 | 0 |
| `intakeTrainingDataset.json` *(frozen base 14)* | 14 | 0 | 0 | 0 |
| `intakeIndependentEvalSet.json` *(frozen eval 12)* | 18 citizen turns | 0 | 0 | 0 |

*(Note: `train_648 + val_122 + excluded_22` already encompasses all `792` citizen turns of `intake500Dataset.json` and `intakePilot50Dataset.json`.)*  
**Result:** Complete **zero text overlap** with all existing training, validation, and frozen evaluation datasets.

---

## 4. Provenance & Licence Assessment

- **Spreadsheet Metadata (`docProps/core.xml`, `docProps/app.xml`):**
  - Created `2026-12-14T06:15:54Z`, last modified `2026-12-14T07:04:55Z` in Microsoft Excel (`AppVersion 15.0300`).
  - `dc:creator` and `cp:lastModifiedBy` contain generic placeholder `"Windows User"`; `Company` is blank. No personal names, emails, or citizen identifiers appear in the file or metadata.
- **Documentation & Licence:**
  - ` source type` (`25/25` null) and `split` (`25/25` null) are completely unpopulated.
  - No licence metadata, attribution notice, or collection protocol exists anywhere in the workbook.
- **Textual Indicators:** Parallel Tamil/Tanglish/English translation pairs (`1↔4`, `13↔14`, `19↔20`), incremental row extension (`5→6`), single-slot edits (`8↔23`), compressed telegraphic English (`id=11..19`), and restriction to a single topic (`Garbage`) suggest authored or synthetic/prompt-drafted test examples rather than organic multi-topic citizen submissions.
- **Provenance & Licence Verdict:** **Unknown / Unverified** (do not treat or report as real citizen submissions or human-validated open-licensed data).

---

## 5. Suitability Assessment Across Target Classes & Capabilities

| Capability / Class | Suitability | Assessment |
|---|---|---|
| **Tamil (`12` rows)** | Limited | Valid Tamil Unicode (`12/12`), but tiny (`N=12`), single-topic (`Garbage`), and already covered at `100%` validation F1 by both current models. |
| **English (`10` rows)** | Limited | Valid English (`10/10`), though telegraphic/headline-style; tiny size (`N=10`) adds negligible diversity over existing `183` train utterances. |
| **Tanglish (`3` labeled, `1` clean)** | **Unsuitable** | Only `id=4` is cleanly `Tanglish`; `id=6` is `Code-Mixed` and `id=5` is borderline, plus `id=5/6` are `0.8608` near-duplicates. |
| **Tamil-English Code-Mixed (`0` labeled, `1–2` actual)** | **Unsuitable** | Lacks a `Code-Mixed` label entirely; `id=6` (and borderline `id=5`) are mislabeled as `Tanglish`. |
| **Civic-domain adaptation** | Minimal | Covers **1 of 11** municipal categories (`Garbage` only; `id=25` missing metadata). Cannot represent Water, Drainage, Roads, Electricity, etc. |
| **Future robustness evaluation** | Weak standalone | Zero overlap with existing splits is positive, but `25` rows with unverified provenance, `1` category, `0` dual-script mixed text, and only `1` true Tanglish row are far too small and skewed for standalone evaluation. |

---

## 6. Recommended Future Usage Classification

Evaluated against options **A–G**:

- **Primary Classification: `F. Reference-only dataset`** *(do NOT merge into `train`, `validation`, or `test` as-is)*.
- **Why other categories are not justified now:**
  - **Not A (`Independent evaluation candidate`) standalone:** Only `25` rows, single category (`Garbage`), unverified provenance/licence, missing `Code-Mixed` taxonomy (`id=5, 6`), and internal near-duplicates (`id=5/6`, `8/23`).
  - **Not B (`Future training candidate`):** `25` synthetic/unverified `Garbage`-only sentences would add domain skew and label noise (`id=6`) without meaningfully improving `648` training utterances.
  - **Not C (`Civic-domain supplemental dataset`) broadly:** `24/25` rows cover only `Solid Waste Management`, not multi-department municipal grievances.
  - **Not D (`Tanglish improvement`) or E (`Code-mixed improvement`):** Contains only `1` clear Tanglish row (`id=4`) and `0` labeled Code-Mixed rows.
  - **Not G (`Completely unusable`):** Because it has `0` overlap with existing datasets and represents clean short garbage-domain Tamil/English complaints, keeping it archived cleanly in `data/raw/` as a **reference-only** resource is safe.

### Actionable IDs Requiring Human Review (If Ever Re-Evaluated Later)
1. **`id = 5` & `id = 6`:** Re-annotate `Tanglish` vs. `Tamil-English (Code-Mixed)` (`id=6` -> `Tamil-English (Code-Mixed)`; decide `id=5` boundary vs. drop duplicate pair `5/6`).
2. **`id = 8` & `id = 23`:** Near-duplicate Tamil pair (`0.8451`); deduplicate if ever used for evaluation.
3. **`id = 25`:** Assign missing `category` and `primary department` if non-LID tasks ever inspect it.
4. **`id = 1..25` (all rows):** Establish explicit provenance, author/consent record, and licence before promoting out of reference-only status.

---

## 7. Limitations & Recommended Next Steps

1. Keep `Smart_citizen_dataset.xlsx` untouched in `language-id-model/data/raw/` as **reference-only**.
2. Do **not** append its `25` rows to `language_id_train.jsonl`, `language_id_validation.jsonl`, or a future `language_id_test.jsonl`.
3. Focus future Phase 6+ data efforts on gathering **diverse, provenance-verified, multi-category human Tanglish and Tamil-English Code-Mixed** utterances (covering roads, water, drainage, electricity, and dual-script inputs) plus reviewed `DravidianCodeMix` (`CC BY 4.0`) samples rather than relying on this `25`-row single-category spreadsheet.
