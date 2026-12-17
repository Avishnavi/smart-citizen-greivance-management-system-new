# Phase 5D Report: External Dataset Annotation Preparation & Pilot

**Date:** `2026-12-16`  
**Status:** Annotation templates and sampling manifest created; **human annotation has NOT been performed yet** (`human_annotation_completed: false`, all annotator/adjudication columns are blank). Zero model predictions were used, and no existing datasets or models were modified.

---

## 1. Reproducible Sampling Method

- **Script:** [prepare_annotation_pilots.py](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/src/data_prep/prepare_annotation_pilots.py)
- **Random Seed:** `20261216` (`random.Random(20261216)`)
- **Model Independence:** Neither Model A (`LogisticRegression`), Model B (`IndicBERTv2`), nor `IndicLID` was imported or run during selection. Stratification used only script character-range checks (`Tamil Unicode` vs `Latin` vs `Dual-Script`), source metadata (`file`, `split`, `source`), token counts, and coarse lexical cues.
- **Proposed Guideline Clarifications (without modifying `data/processed/language_id_annotation_guidelines.md`):** Documented separately in Section 3 of [annotation_instructions.md](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/annotation/annotation_instructions.md), covering parenthetical English technical glosses in Wikipedia Tamil prose, short titles/glossary fragments in Dakshina Romanized text, YouTube borrowed nouns vs English clauses, and non-target Dravidian/Hindi comments (`not-Tamil`).

---

## 2. Prepared Pilot Sample Counts & Source Distributions

### 2.1 `DravidianCodeMix` Pilot (`120` Comments)
- **File:** [dravidian_codemix_pilot.xlsx](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/annotation/dravidian_codemix_pilot.xlsx) (`SHA-256: fd929aea12de0f37dc6719a563f1421b8a55750c2db4dd0955543bdfa9cf2891`)
- **Deduplication:** Deduplicated across all 6 split files (`train`/`dev`/`test` for sentiment & offensive) by normalized text before sampling, filtering out `non_alphabetic_or_symbols` lines.
- **Annotation IDs:** `DCM-PLT-001` through `DCM-PLT-120` (shuffled order in Excel to avoid bucket bias).
- **Source File & Split Distribution:**
  - `tamil_sentiment_full_train.csv` (`train`): **`102`**
  - `tamil_sentiment_full_dev.csv` (`dev`): **`12`**
  - `tamil_sentiment_full_test.csv` (`test`): **`6`**
  - *(Because `tamil_sentiment` and `tamil_offensive` share `43,373` of `43,499` normalized comments, deduplicating Sentiment first drew from those splits proportionally.)*
- **Script Distribution:** `latin_only`: **`76`**, `tamil_unicode_only`: **`22`**, `dual_script_tamil_and_latin`: **`22`**.
- **Original Source Labels Retained (for provenance only, never mapped to LID):** `Positive: 73`, `Negative: 17`, `unknown_state: 16`, `Mixed_feelings: 12`, `not-Tamil: 2`.

### 2.2 `Bhasha-Abhijnaanam` Pilot (`100` Native + `100` Romanized)
- **File:** [bhasha_abhijnaanam_pilot.xlsx](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/annotation/bhasha_abhijnaanam_pilot.xlsx) (`SHA-256: e5fa837b8bedff82f7527ccb7986f0fa7ef0e2208dc0071700ad9d13873fe73d`)
- **Separate Sheets:**
  1. **`Bhasha_Native_Tamil`** (`BA-NAT-001`..`BA-NAT-100`): **`75`** `Dakshina` (`65` Tamil-only + `10` dual-script Tamil+Latin technical glosses) + **`25`** `Flores-200` (all Tamil-only).
  2. **`Bhasha_Romanized_Tamil`** (`BA-ROM-001`..`BA-ROM-100`): **`100`** `Dakshina` (`98` Latin-only + `2` stray-Unicode edge cases; includes `15` short `<= 4`-word examples and `85` longer `>= 5`-word sentences so human annotators test whether Dakshina transliterations qualify as usable Tanglish vs proper-noun/title exclusions).
- **Parallel Pair Isolation:** Every row preserves `Parallel pair/group ID` (`unique_identifier`, e.g., `ta_3896`). Sampling enforced **strictly disjoint `pair_group_id` sets** between the Native and Romanized sheets (`0` shared sentence pairs across sheets).

---

## 3. Validation Checks & Integrity Verification

All automated validation checks passed on [pilot_sampling_manifest.json](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/annotation/pilot_sampling_manifest.json) and saved `.xlsx` sheets:

| Validation Check | Result | Details |
|---|---|---|
| Unique annotation IDs | **PASS** | `DCM-PLT-001..120`, `BA-NAT-001..100`, `BA-ROM-001..100` — zero duplicates. |
| Original IDs & filenames preserved | **PASS** | All `120 + 100 + 100` rows retain original file/row IDs, source labels, and `pair_group_id` (Bhasha). |
| Blank annotator & adjudication fields | **PASS** | Verified `100%` of `Annotator 1`, `Annotator 2`, `Final adjudicated label`, and `Exclusion reason` cells are empty (`None`), with Excel dropdown validation attached. |
| Internal sample uniqueness | **PASS** | `0` exact or normalized duplicate texts within any sheet (`120` unique DCM, `100` unique BA-NAT, `100` unique BA-ROM) and `0` cross-sheet text duplicates. |
| Bhasha parallel-pair separation | **PASS** | `0` shared `pair_group_id`s between `Bhasha_Native_Tamil` and `Bhasha_Romanized_Tamil`. |
| Zero overlap with local/frozen datasets | **PASS** | `0` normalized matches against `language_id_train` (`648`), `language_id_validation` (`122`), `language_id_excluded` (`22`), frozen `intakeTrainingDataset` (`14`), frozen `intakeIndependentEvalSet` (`18` turns), and `Smart_citizen_dataset.xlsx` (`25`). |
| Original downloaded datasets untouched | **PASS** | Raw archives and `IndicVoices` feasibility manifest remain unaltered (`IndicVoices` not downloaded). |

---

## 4. Two-Annotator Readiness & Next Steps

- Both Excel templates are ready for **blind independent dual annotation** following [annotation_instructions.md](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/external/annotation/annotation_instructions.md).
- **Limitation Noted:** Human annotation has **not** started yet; if only a single human annotator completes the pilot initially, `Annotator 2` columns must remain blank and inter-annotator agreement ($\kappa$) reported as pending until second-annotator review is performed.
