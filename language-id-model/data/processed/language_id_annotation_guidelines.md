# Utterance-Level Language Identification Annotation Guidelines

**Project:** `language-id-model` (Smart Citizen Grievance Management System)  
**Target Taxonomy:** 4 Classes (`Tamil`, `English`, `Tanglish`, `Tamil-English (Code-Mixed)`)  
**Phase:** Phase 3 — Baseline Evaluation & Dataset Preparation (`source: "synthetic"`, `human_reviewed: false`)

---

## 1. Purpose & Alignment

These guidelines define **utterance-level** labeling rules for training and evaluating a dedicated four-class Language Identification (LID) classifier on citizen grievance utterances, aligned with `Rule 2B` of `server/data/DATASET_ENGINEERING_PLAN_AND_GUIDELINES.md`.

Critically, existing multi-turn dialogue datasets store **conversation-level** language tags (`conversation.language`), whereas an utterance-level LID classifier receives **single citizen messages**. Conversation-level labels must **never** be blindly propagated to individual turns without utterance-level verification.

---

## 2. Four-Class Definitions

### Class 1: `Tamil`
- **Definition:** Utterances written in Tamil Unicode script (`U+0B80–U+0BFF`), covering formal standard Tamil and colloquial spoken Tamil (`தண்ணி`, `எரியல`, `ரோட்டுல`, `நாளா`).
- **Allowed non-Tamil characters:** Standard punctuation, Arabic numerals (`0–9`), whitespace.
- **Boundary:** Must not contain multi-word English/Latin-script words or clauses; Tamil script with embedded Latin tokens belongs to `Tamil-English (Code-Mixed)`.

### Class 2: `English`
- **Definition:** Utterances written solely in English syntax and English vocabulary (including informal phrasing, citizen abbreviations, spelling errors, and voice STT stutters/repetitions).
- **Indian Place & Civic Proper Nouns:** Streets, neighborhoods, and local landmarks in Tamil Nadu written in Latin script (`Tambaram`, `Mylapore`, `Koyambedu`, `Anna Nagar`, `Chepauk`, `CMBT`) do **not** make an English sentence Tanglish or Code-Mixed.
- **Boundary:** Must contain zero Tamil Unicode characters and zero Romanized Tamil lexical/grammatical particles (`-la`, `-kitta`, `-pakkam`, `-irukku`, `varala`, `aaguthu`, etc.).

### Class 3: `Tanglish` *(Romanized Tamil)*
- **Definition:** Romanized Tamil matrix grammar, Tamil inflections/postpositions (`la`, `kitta`, `pakkam`, `pakkathula`, `pinnaadi`, `munnaadi`, `mela`, `oda`, `ku`, `ah`, `dhaan`, `nu`), and Romanized Tamil verbs/nouns (`thanni`, `kuzhi`, `saakadai`, `kuppai`, `varala`, `irukku`, `aaguthu`, `theriyala`, `pannunga`, `sollunga`).
- **Loanword Rule (Critical Boundary):** Real-world Tanglish speakers routinely use isolated English civic/unit words as borrowed nouns inside Tamil syntax (`road`, `pipe`, `street`, `bus stop`, `signal`, `water`, `drainage`, `pothole`, `streetlight`, `manhole`, `gate`, `photo`, `hour`, `days`, `ward`). Isolated civic/technical loanwords embedded in Tamil matrix grammar remain **`Tanglish`**, NOT `Tamil-English (Code-Mixed)`.
- **Boundary:** Must have zero Tamil Unicode characters and no multi-word English clauses or multi-word English grammatical phrases (see Class 4).

### Class 4: `Tamil-English (Code-Mixed)`
- **Definition:** Genuine within-utterance mixing of Tamil and English via either:
  1. **Dual-Script Mixing:** Both Tamil Unicode (`U+0B80–U+0BFF`) and English/Latin lexical words appear in the same utterance (e.g., `எங்கள் street-ல streetlight work ஆகல, please check pannunga.`, `Perambur railway overbridge step கிட்ட`).
  2. **Romanized Matrix + English Phrases/Clauses:** A Romanized Tamil utterance embedding multi-word English grammatical phrases, prepositional/time clauses, or full English clauses (e.g., `Anna, enga area la drainage water overflow aaguthu since morning.`, `Actually Arumbakkam metro illa, CMBT flyover underpass side la today morning la irundhu construction pannitu irukaanga.`, `Please check pannunga`).
- **Distinction from Inter-Sentential / Turn-Level Switching:** If an utterance inside a code-mixed dialogue is written **completely in English** with zero Tamil script and zero Tamil lexical/grammatical particles (e.g., `Only street lights are off since last Wednesday.`, `yes confirm please`), that individual utterance is **NOT** code-mixed.

---

## 3. Utterance Exclusion & Ambiguity Policy

An utterance extracted from a dialogue is **excluded** (and logged in `language_id_excluded.jsonl` with explicit reason and audit metadata) whenever:

1. **Short Ambiguous Acknowledgements (`short_ambiguous_acknowledgement`):** Very short (`<= 2` word) confirmations/interjections whose language cannot be determined reliably without context (`yes`, `ok`, `okay`, `seri`, `no`, `mm`, `hi`, `hello`).
2. **Non-Linguistic or Empty Input (`non_linguistic_or_empty`):** Empty strings, whitespace-only, numeric/punctuation-only text, or unintelligible non-speech tokens.
3. **Standalone Address / Proper-Noun Reply (`standalone_location_reply_no_codemix_evidence`):** Short location-only replies inside mixed conversations containing only Indian place names and English road nouns (`Thoraipakkam OMR service road near Murugan Temple.`, `Velachery Tansi Nagar 4th street junction.`), lacking clear Tamil matrix syntax or code-mixing evidence.
4. **Conversation-Label Mismatch (`conversation_label_mismatch_english_only_utterance`, etc.):** Individual turns whose text contradicts their parent conversation label—most notably turns inside `Tamil-English (Code-Mixed)` dialogues that are purely English (e.g., `Only street lights are off since last Wednesday.`, `one hour ago one hour ago`, `yes confirm please`, or English-only prompt injections such as `PLT-150`, `PLT-250`, `PLT-300`, `PLT-449`, `PLT-500`). Rather than inheriting the wrong parent label or silently rewriting source labels, these are excluded from inherited splits and recorded with their observed utterance-level language for auditability.
5. **Cross-Split or Within-Split Exact Duplicates (`within_split_exact_duplicate`, `cross_split_exact_duplicate_with_train`):** Exact normalized text duplicates are deduplicated within `train` and prevented from appearing in both `train` and `validation`.

---

## 4. Mapping Official AI4Bharat IndicLID Labels to the 4-Class Schema

Official `AI4Bharat/IndicLID` predicts 46/47 script-specific monolingual tags plus `other`:

| IndicLID Output | Mapped 4-Class Target | Scientific / Evaluation Notes |
|---|---|---|
| `tam_Tamil` | `Tamil` | Direct match for Tamil native Unicode script. |
| `eng_Latn` | `English` | Direct match for English Latin script. |
| `tam_Latn` | `Tanglish` *(candidate)* | IndicLID predicts `tam_Latn` for Romanized Tamil, **and also** maps Romanized code-mixed sentences here when `IndicLID-BERT` activates; cannot separate `Tanglish` from `Code-Mixed`. |
| Other `*_Latn` (`tel_Latn`, `mal_Latn`, `hin_Latn`, etc.) | `Unmapped_NonTarget` *(error)* | Represents cross-language confusion among Dravidian/Indic Roman scripts; must **not** be coerced to Tanglish. |
| Other `*_Deva`, `*_Mlym`, etc. | `Unmapped_NonTarget` *(error)* | Wrong native-script family. |
| `other` | `Unmapped_Other` *(error / unsupported)* | Indicates out-of-distribution/code-mixed failure unless independently reviewed; never coerced to a valid target class. |
| *(None exists)* | `Tamil-English (Code-Mixed)` | IndicLID lacks a code-mixed label; strict 4-class recall/F1 for `Code-Mixed` is necessarily `0.0000`, motivating our dedicated 4-class classifier. |

---

## 5. Provenance & Provenance Preservation Rules

- Every record retains: `utterance_id`, `conversation_id`, `turn_index`, `text`, `label`, `conversation_language`, `source`, `human_reviewed`, `split`, `input_modality`, `difficulty`, `scenario_type`.
- `source` remains `"synthetic"` and `human_reviewed` remains `false` for all records derived from `intake500Dataset.json`.
- Splits strictly follow **conversation-level boundaries** (`train_pilot` + `train` -> `train`; `validation` -> `validation`). No conversation appears in more than one split.
- `server/data/intakeTrainingDataset.json` (14 examples) and `server/data/intakeIndependentEvalSet.json` (12 examples) remain completely frozen and excluded from training/validation.
