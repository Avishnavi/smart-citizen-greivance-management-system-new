# Phase 3: AI4Bharat IndicLID v1.0 Baseline Evaluation & Dataset Preparation Report

**Baseline Model:** Official `AI4Bharat/IndicLID v1.0` (`IndicLID-FTN`, `IndicLID-FTR`, `IndicLID-BERT`)  
**Default Pipeline Thresholds:** `input_threshold = 0.5` (script heuristic), `roman_lid_threshold = 0.6` (`IndicLID-FTR` -> `IndicLID-BERT` fallback)  
**Target Taxonomy:** `Tamil`, `English`, `Tanglish`, `Tamil-English (Code-Mixed)`  
**Artifacts Generated:**  
- `src/data_prep/prepare_datasets.py`  
- `src/evaluation/evaluate_indiclid_baseline.py`  
- `data/processed/language_id_annotation_guidelines.md`  
- `data/processed/language_id_train.jsonl` (`648` utterances)  
- `data/processed/language_id_validation.jsonl` (`122` utterances)  
- `data/processed/language_id_excluded.jsonl` (`22` audited exclusions)  
- `data/processed/dataset_manifest.json`  
- `reports/phase3_baseline_predictions.jsonl`  
- `reports/phase3_baseline_metrics.json`

---

## 1. Dataset Audit & Utterance Preparation Summary

| Metric | Count | Notes |
|---|---:|---|
| Source conversations inspected (`intake500Dataset.json`) | 500 | `intakePilot50Dataset.json` (50) is an exact subset and was not duplicated. |
| Total citizen turns inspected | 792 | Assistant turns excluded; conversation-level labels never blindly copied. |
| **Clean utterances included** | **770** | All marked `source: "synthetic"`, `human_reviewed: false`. |
| — Clean `train` split | **648** | Derived from `train_pilot` + `train` conversations (`425` conversations). |
| — Clean `validation` split | **122** | Derived from `validation` conversations (`75` conversations). |
| **Excluded utterances** | **22** | Logged in `data/processed/language_id_excluded.jsonl`. |
| Independent `test` split (`language_id_test.jsonl`) | **0** *(omitted)* | Not created: no trustworthy independent human-written test corpus exists yet. |
| Cross-split conversation ID overlap | 0 | Split strictly by complete `conversation_id`. |
| Cross-split exact / near (`>= 0.90`) duplicates | 0 | Verified after deduplication (`PLT-471__t3` excluded cleanly). |
| Overlap with frozen 14-example / 12-example benchmarks | 0 | Both frozen evaluation sets remain completely untouched and disjoint. |

### Class Distribution of Clean Prepared Splits

| Target Class | Train Utterances | Validation Utterances | Clean Total |
|---|---:|---:|---:|
| `Tamil` | 174 | 21 | 195 |
| `English` | 183 | 21 | 204 |
| `Tanglish` | 156 | 42 | 198 |
| `Tamil-English (Code-Mixed)` | 135 | 38 | 173 |
| **Total** | **648** | **122** | **770** |

### Audited Exclusion Breakdown (`22` Utterances)

| Exclusion Reason | Count | Description |
|---|---:|---|
| `conversation_label_mismatch_english_only_utterance` | 15 | Turns inside `Tamil-English (Code-Mixed)` conversations that are purely English (e.g., `Only street lights are off since last Wednesday.`, `yes confirm please`, `PLT-150`, `PLT-250`, `PLT-300`, `PLT-394__t1`). |
| `standalone_location_reply_no_codemix_evidence` | 3 | Standalone address replies in mixed dialogues lacking Tamil matrix markers (`PLT-42__t3`, `PLT-090__t3`, `PLT-139__t3`). |
| `within_split_exact_duplicate` | 3 | Exact duplicates within `train` (`PLT-359__t3`, `PLT-367__t3`, `PLT-410__t3`). |
| `cross_split_exact_duplicate_with_train` | 1 | Exact text duplicate of `PLT-370__t3` appearing in `validation` (`PLT-471__t3`: `ஆம், இரண்டுமே மூன்று நாட்களாக உள்ளன.`). |

---

## 2. Four-Class Label Mapping Used for Baseline Evaluation

Because pretrained IndicLID predicts 46/47 monolingual script-specific tags plus `other` (with **no `Code-Mixed` class**), only deterministic script-aligned mappings are applied:

- `tam_Tamil` -> `Tamil`
- `eng_Latn` -> `English`
- `tam_Latn` -> `Tanglish` *(candidate mapping; IndicLID cannot distinguish Tanglish from Code-Mixed)*
- All other Indic labels (`mal_Latn`, `tel_Latn`, `ben_Latn`, `kas_Latn`, `san_Latn`, `kan_Latn`, `snd_Latn`, etc.) + `other` -> `Unmapped_NonTarget` *(counted as misclassification in 4-class evaluation)*

---

## 3. Quantitative Baseline Results (Zero-Shot Pretrained IndicLID)

### 3.1 Strict 4-Class Performance on Clean Utterance Pool (`N = 770`)

- **Accuracy:** `0.5948` (`458 / 770`)
- **Macro Precision:** `0.5999`
- **Macro Recall:** `0.5748`
- **Macro F1:** `0.5733`

| True Class | Support | TP | FP | FN | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `Tamil` | 195 | 195 | 2 | 0 | 0.9898 | 1.0000 | 0.9949 |
| `English` | 204 | 196 | 58 | 8 | 0.7717 | 0.9608 | 0.8559 |
| `Tanglish` | 198 | 67 | 38 | 131 | 0.6381 | 0.3384 | 0.4422 |
| `Tamil-English (Code-Mixed)` | 173 | 0 | 0 | 173 | 0.0000 | 0.0000 | 0.0000 |

#### 4-Class Confusion Matrix (`N = 770`)

| True \ Predicted | `Tamil` | `English` | `Tanglish` | `Code-Mixed` | `Unmapped_NonTarget` |
|---|---:|---:|---:|---:|---:|
| `Tamil` | **195** | 0 | 0 | 0 | 0 |
| `English` | 0 | **196** | 0 | 0 | 8 |
| `Tanglish` | 0 | 1 | **67** | 0 | **130** |
| `Tamil-English (Code-Mixed)` | 2 | **57** | **38** | **0** | **76** |

#### Raw IndicLID Predictions by True Class (`N = 770`)

- **`Tamil` (`195`):** `tam_Tamil: 195`
- **`English` (`204`):** `eng_Latn: 196`, `other: 3`, `kas_Latn: 2`, `tel_Latn: 2`, `ben_Latn: 1`
- **`Tanglish` (`198`):** `mal_Latn: 101`, `tam_Latn: 67`, `tel_Latn: 16`, `other: 8`, `san_Latn: 3`, `ben_Latn: 2`, `eng_Latn: 1`
- **`Tamil-English (Code-Mixed)` (`173`):** `eng_Latn: 57`, `mal_Latn: 42`, `tam_Latn: 38`, `other: 19`, `tel_Latn: 8`, `ben_Latn: 3`, `tam_Tamil: 2`, `kas_Latn: 2`, `kan_Latn: 1`, `snd_Latn: 1`

#### Native Script vs. Roman & Mixed Script (`N = 770`)

- **Native-script (`Tamil`, `N = 195`):** `100.00%` (`195 / 195`, all via `IndicLID-FTN`)
- **Roman-script & Mixed (`N = 575`):** `45.74%` (`263 / 575`; `500` decided by `IndicLID-FTR`, `73` deferred to `IndicLID-BERT`, `2` misrouted to `IndicLID-FTN` because Tamil Unicode >50% masked embedded English clauses)

---

### 3.2 Split-Level & Diagnostic Evaluations (Read-Only, Untuned)

| Evaluation Subset | Samples | Accuracy | Macro F1 | Tamil F1 | English F1 | Tanglish F1 | Code-Mixed F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `clean_all_770` (4-class) | 770 | 0.5948 | 0.5733 | 0.9949 | 0.8559 | 0.4422 | 0.0000 |
| `clean_train_648` (4-class) | 648 | 0.6219 | 0.5797 | 0.9943 | 0.8706 | 0.4538 | 0.0000 |
| `clean_validation_122` (4-class) | 122 | 0.4508 | 0.5375 | 1.0000 | 0.7500 | 0.4000 | 0.0000 |
| `clean_non_codemix_all` (3-class diag.) | 597 | 0.7672 | 0.8277 | 1.0000 | 0.9776 | 0.5057 | *(excluded)* |
| `clean_non_codemix_validation` (3-class diag.) | 84 | 0.6548 | 0.8242 | 1.0000 | 1.0000 | 0.4727 | *(excluded)* |
| `frozen_base14` (read-only ref.) | 14 | 0.6429 | 0.4605 | 1.0000 | 0.8421 | 0.0000 *(0/1)* | 0.0000 *(0/1)* |
| `frozen_independent12_turns` (read-only ref.) | 18 | 0.7222 | 0.6116 | 1.0000 | 0.8750 | 0.5714 *(2/5)* | 0.0000 *(0/1)* |

> **Key Takeaway:** Even when `Tamil-English (Code-Mixed)` is completely removed (`clean_non_codemix_validation`, `N = 84`), IndicLID only achieves **`30.95%` recall (`13/42`) on Tanglish** (`F1 = 0.4727`) because `23/42` validation Tanglish utterances are misclassified as Malayalam (`mal_Latn`).

---

## 4. Public Dataset Research (Sources, Licensing, Suitability)

| Public Resource | Script / Language Coverage | License & Attribution | Label Quality & Domain Fit | Recommendation |
|---|---|---|---|---|
| **AI4Bharat `Bhasha-Abhijnaanam`** (`ai4bharat/Bhasha-Abhijnaanam`) | `tam_Tamil`, `tam_Latn` (Romanized Tamil), `eng_Latn` | **CC0-1.0** (Public Domain; cite Madhani et al., ACL/Findings 2023) | High LID label quality; general/news/Wikipedia transliteration rather than civic complaints; **does not contain code-mixed labels** and partly explains IndicLID's bias toward clean transliterated Tamil. | **Include selectively** as out-of-domain regularization / native+romanized anchor data (`tam_Tamil`, `tam_Latn`, `eng_Latn`), capped so it does not overwhelm grievance Tanglish. |
| **Google Research `Dakshina`** (`google-research-datasets/dakshina`) | Native & Romanized Tamil sentences + lexicons | **CC BY-SA 4.0** (attribution + ShareAlike required) | Clean Wikipedia sentences + human-elicited Romanizations (`tam.translit`); zero code-mixed class; clean formal style rather than Chennai/urban colloquial speech. | **Optional auxiliary** for Romanized Tamil spelling variation; note **ShareAlike (`BY-SA`)** obligation before mixing into redistributed datasets. |
| **AI4Bharat `IndicCorpV2`** (`ai4bharat/IndicCorpV2`) | Native Tamil (`ta`) & Indian English (`en`) | **CC0-1.0** | Massive unlabeled monolingual corpora; helpful only if more native Tamil / Indian English samples are needed, though native `Tamil` already hits ~100% accuracy. | **Not a priority bottleneck**—our bottleneck is `Tanglish` vs `Tamil-English (Code-Mixed)`, not native Tamil. |
| **DravidianCodeMix / TamilSentiMix** (`bharathichezhiyan/DravidianCodeMix-Dataset`, Zenodo, UCI) | Real human-written Tamil-English social comments (Romanized + mixed) | **CC BY 4.0** (Zenodo/FIRE; credit Chakravarthi et al.) | Genuine human Tanglish & Tamil-English code-mixed text (noisy spelling, suffixes, loanwords), **but** original labels are sentiment/offensive rather than `Tanglish` vs `Code-Mixed` LID. Needs our Rule-2B annotation pass. | **High value auxiliary source** if subset is manually annotated under our 4-class guidelines for an external test set or domain-diverse training. |
| **LinCE / ICON CoLI Shared Tasks** | Code-switched / Dravidian token-level & utterance LID | **Research / non-commercial / competition terms** (depends on sub-corpus) | Useful as external academic reference benchmarks, especially for word-level language boundaries, but licensing is more restrictive than CC0/CC-BY-4.0. | **Inspect licensing per subset first**; prefer CC0 / CC-BY-4.0 resources and freshly authored human grievance test data. |
