# Human Annotation Instructions (Phase 5D Pilot)

**Target Task:** 4-Class Language Identification (`Tamil`, `English`, `Tanglish`, `Tamil-English Code-Mixed`, plus `Uncertain / Exclude`)  
**Workbooks Covered:**  
1. `data/external/annotation/dravidian_codemix_pilot.xlsx` (`120` YouTube comments — `DravidianCodeMix`, CC BY 4.0)  
2. `data/external/annotation/bhasha_abhijnaanam_pilot.xlsx` (`100` Native Tamil + `100` Romanized Tamil — `Bhasha-Abhijnaanam`, CC0-1.0)

> **Attribution Note:** Retain original dataset source citations when storing or analyzing annotated outputs: Chakravarthi et al. (2022, Zenodo `4750858`, CC BY 4.0) for `DravidianCodeMix`, and AI4Bharat `Bhasha-Abhijnaanam` (Madhani et al., 2023, CC0-1.0).

---

## 1. Blind Two-Annotator & Adjudication Protocol

1. **Independent Labeling (Strict Isolation):**  
   - **Annotator 1** and **Annotator 2** MUST label separate copies (or fill only their own assigned columns without seeing the other annotator's labels, confidence ratings, or notes).
   - Never rely on `Original source label` (`Positive`, `Negative`, `not-Tamil`, `Tamil|Roman|Dakshina`, etc.) or `Script type` as an automatic answer. Read the actual `Original text` carefully.
2. **Confidence Scale:** Select `High`, `Medium`, or `Low` for every decision.
3. **Notes & Exclusion Reason:** Record brief justification in `Notes` for borderline cases (loanwords vs code-switching, third-language text, proper nouns, slang). Populate `Exclusion reason` whenever `Uncertain / Exclude` is chosen.
4. **Adjudication:** Once both annotators finish independently:
   - Compute raw agreement and **Cohen's $\kappa$** across the 5 allowed choices (and across the 4 core classes excluding `Uncertain / Exclude`).
   - A third/senior adjudicator (or joint reconciliation session) resolves all disagreements into **`Final adjudicated label`** without altering Annotator 1 or Annotator 2 columns.
   - If only one human annotator is available at a given stage, leave **Annotator 2** columns blank and explicitly document that inter-annotator agreement has not yet been measured.

---

## 2. Allowed Labels & Core Guidelines

Aligned with [language_id_annotation_guidelines.md](file:///d:/Final%20year%20Project/smart-citizen-greivance-management-system-new-main/Smart-citizen-greivance-management-system-main/language-id-model/data/processed/language_id_annotation_guidelines.md):

| Label | Definition & Criteria |
|---|---|
| **`Tamil`** | Tamil Unicode script (`U+0B80–U+0BFF`), formal or colloquial spoken Tamil (`தண்ணி`, `எரியல`, `சூப்பர்`). Isolated Tamil-script transliterations of English nouns (e.g., `டிரைவர்`, `மார்க்கெட்`, `சார்`), digits, and punctuation remain **`Tamil`**. |
| **`English`** | English syntax and English vocabulary in Latin script only (including typos, internet slang, or Indian proper nouns like `Vijay`, `Chennai`, `Madras`), with zero Tamil Unicode and zero Tamil lexical/grammatical particles (`da`, `bro` is English/global slang unless paired with Tamil grammar, `-la`, `-ah`, `nalla`, `iruku`, `pannunga`). |
| **`Tanglish`** | Tamil expressed predominantly in Roman/Latin script: Tamil matrix syntax, Tamil verbs, suffixes, and particles (`da`, `di`, `nalla`, `iruku`, `aaguthu`, `la`, `ku`, `ah`, `dhaan`, `illa`, `sollunga`). **Isolated English loanwords/abbreviations** (`BGM`, `trailer`, `hero`, `movie`, `road`, `signal`, `fans`) embedded inside Tamil grammar remain **`Tanglish`**, NOT Code-Mixed. |
| **`Tamil-English Code-Mixed`** | Genuine within-utterance mixing of Tamil and English via either: **(a) dual-script mixing** (Tamil Unicode + English Latin words in the same comment, unless only an isolated punctuation/parenthetical tag—see Section 3 clarifications), **or (b) Romanized Tamil matrix + multi-word English phrases or full English clauses** (e.g., `wait pannunga, this trailer is awesome`, `Nalla movie but background score could be better`). |
| **`Uncertain / Exclude`** | Use whenever reliable 4-class assignment is not possible: **(i)** non-Tamil Indian languages written in Roman script (Hindi/Malayalam/Telugu/Kannada, e.g. `mjy bht achi lgi`), **(ii)** standalone 1–2 word proper nouns, titles, or fragments (`Alaipaayuthe`, `Lajanjali`, `hi`), **(iii)** unintelligible/garbled symbols or stray Unicode corruption inside Roman text (`transnsஃpharms`), or **(iv)** ambiguous single-word tokens where language cannot be verified without context. |

---

## 3. Proposed Clarifications for External Social & Encyclopedic Data

*(Note: These domain clarifications apply to external social/Wikipedia annotation; existing `data/processed/language_id_annotation_guidelines.md` was left unmodified.)*

1. **Single Parenthetical Glossary Terms in Formal Tamil Wikipedia (`Bhasha-Abhijnaanam` Native):**  
   Wikipedia sentences occasionally insert a parenthetical Latin technical gloss inside formal Tamil prose (e.g., `...சட்டஞ்சார் (legal) மதிப்புடையது.`). Annotators should carefully note whether such cases represent **`Tamil` (technical parenthetical gloss)** vs **`Tamil-English Code-Mixed`**, and record `"parenthetical_english_gloss"` in `Notes` so consistency across annotators can be checked during adjudication.
2. **Transliterated Foreign Titles & Proper-Noun-Only Lines (`Dakshina` Romanized):**  
   Do **not** assume every Romanized line in `Bhasha-Abhijnaanam` is valid **`Tanglish`**. Single-word names (`Alaipaayuthe`, `Kadakatla`), pure formulas/glosses (`semmai+nyayiru=sennyayiru`), or phonetic transliterations of English titles (`exodas: goats ant kins`) should be marked **`Uncertain / Exclude`** (`exclusion_reason`: `short_title_or_proper_noun` / `corrupted_transliteration`).
3. **Vocative English Words (`bro`, `sir`, `like`, `fans`) in YouTube Comments (`DravidianCodeMix`):**  
   A single borrowed English noun (`hero`, `trailer`, `fans`, `dislike`) inside Tamil grammar is **`Tanglish`**, whereas a complete English clause or multi-word English phrase combined with Tamil (`please subscribe to...`, `love from Tamil Nadu + Tamil sentence`) is **`Tamil-English Code-Mixed`**.
4. **Third Languages (`not-Tamil` / Hindi / Malayalam / Telugu in `DravidianCodeMix`):**  
   Always mark clearly Hindi, Malayalam, or Telugu comments (e.g., `inki mjy bht achi lgi`, `Kerala ... poli`) as **`Uncertain / Exclude`** with `Exclusion reason = non_target_language_<lang>`. **Never** force them into `Tanglish` or `English`.
5. **Parallel Pair Independence (`Bhasha-Abhijnaanam`):**  
   Every Bhasha row retains its `Parallel pair/group ID` (`ta_...`). In this pilot workbook, Native and Romanized sheets were sampled from **disjoint** `Parallel pair/group ID`s (`0` overlap). Any future expansion must preserve `Parallel pair/group ID` across splits so the native and Romanized versions of the same sentence never cross between train and test.
