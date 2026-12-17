# Phase 5B: External Dataset Discovery & Suitability Research (Four-Class Tamil–English LID)

**Target Classes:** `Tamil`, `English`, `Tanglish` *(Romanized Tamil)*, `Tamil-English (Code-Mixed)`  
**Scope:** Strictly metadata/literature research only. No external datasets were downloaded, no models were trained or modified, and no existing files or frozen sets were touched.  
**Suitability Taxonomy:**  
- **A.** Independent evaluation candidate  
- **B.** Future training candidate  
- **C.** Tanglish resource  
- **D.** Code-Mixed resource  
- **E.** ASR robustness resource  
- **F.** Reference-only  
- **G.** Not suitable  

---

## 1. Candidate Dataset Comparison Table

| # | Dataset | Official Source | Verified Size (Tamil / Relevant) | Original Labels / Task | Scripts & Origin | Licence | Suitability Codes |
|---:|---|---|---|---|---|---|---|
| 1 | **DravidianCodeMix (Tamil–English)** | `github.com/bharathichezhiyan/DravidianCodeMix-Dataset` / Zenodo | **`44,010`** comments (`35,656` train / `3,962` dev / `4,392` test) | Sentiment (`positive`, `negative`, `unknown_state`, `mixed-feelings`, `not-Tamil`) + Offensive ID | Mixed Latin (`Tanglish` & `Code-Mixed`), some Tamil script; **human YouTube comments** | **CC BY 4.0** (Zenodo) | **A (w/ relabeling), B (w/ relabeling), C, D** |
| 2 | **AI4Bharat `Bhasha-Abhijnaanam`** | `huggingface.co/datasets/ai4bharat/Bhasha-Abhijnaanam` / `AI4Bharat/IndicLID` | **`5,893`** native `tam` + **`4,881`** romanized `tam_Latn` (`4,802` filtered Dakshina) + `eng_Latn` | 47-class **LID benchmark** (`tam_Tamil`, `tam_Latn`, `eng_Latn`, etc.) | Native Tamil + clean Romanized Tamil; **Dakshina + FLORES-200 + manual** | **CC0-1.0** (Public Domain) | **A (3-class anchor), C** |
| 3 | **AI4Bharat `IndicLID` Training Archives** | `github.com/AI4Bharat/IndicLID/releases/tag/v1.0` | `100k` target sentences/lang-script across 47 classes (`native`, `roman`, `parallel_romanized` zips) | 47-class **LID training data** | Native IndicCorp/Wiki + **synthetic IndicXlit-transliterated** Roman text | **MIT** *(code/models)*; IndicCorp/Dakshina source attributions apply | **B (native/clean Roman only), F** *(synthetic Romanization)* |
| 4 | **CoLI-Dravidian @ FIRE (Tamil–English)** | Codabench / FIRE (`ceur-ws.org`, `SonithD/CoLI-Dravidian_2024`) | **`17,568` tokens** (~`11,323` scored words in FIRE 2024 Tamil track; sentence count unverified from public metadata) | **Word-level LID** (`Tamil`, `English`, `Mixed-language`, `Name`, `Location`, `Other`) | Romanized social comments; **human token-annotated** | Shared-task research / Codabench terms *(code Apache-2.0; full redistribution licence unverified)* | **A (subject to licence check), C, D** |
| 5 | **`Tanglish-Corpus-185k`** | `huggingface.co/datasets/vishnuexe/Tanglish-Corpus-185k` | **`185,973`** sentences (scraped from 11 YouTube channels + Reddit + `~32k` from DravidianCodeMix) | **Unlabeled** sentence corpus (for pretraining/embeddings; rejects `>10%` Tamil Unicode) | Latin-only Romanized Tamil + Code-Mixed; **human social text filtered via 1,018-token lexicon + 27 regexes** | **CC BY 4.0** | **B (only if human-annotated & deduped), C, D** *(overlaps DravidianCodeMix)* |
| 6 | **Google Research `Dakshina`** | `github.com/google-research-datasets/dakshina` | **`10,000`** parallel Romanized Tamil Wikipedia sentences (`~8k/1k/1k`), `1,144,400` Tamil Wiki sentences, `25k`/`5k` lexicon | Romanization / Transliteration pairs (`native` ↔ `romanized`) | Formal Tamil Unicode + **human-elicited** Latin transliteration (Wikipedia) | **CC BY-SA 4.0** *(ShareAlike)* | **C, F** *(already largely reflected in Bhasha-Abhijnaanam)* |
| 7 | **AI4Bharat `IndicVoices`** | `huggingface.co/datasets/ai4bharat/IndicVoices` *(gated)* | `23,700+` hrs total (`11,200+` hrs transcribed across 22 langs; exact Tamil-only hrs vary across v1/R splits) | **Spontaneous / Conversational ASR** (`~74–76%` extempore, `~15–17%` dialogue incl. customer-care sims, `~8–9%` read) | Speech + verbatim **human Tamil transcriptions** (contains organic spoken English code-switching) | **CC BY 4.0** | **A (ASR text slice), E, D** *(requires LID tagging)* |
| 8 | **Project `Vaani` (IISc & ARTPARK)** | `huggingface.co` / ARTPARK Vaani portals | Multi-district spontaneous Indian speech incl. Tamil (exact Tamil transcript count unverified without download) | **Spontaneous ASR / dialogue** elicited from images | Speech + spontaneous colloquial Tamil transcripts | **CC BY 4.0** | **E, F** *(requires transcript extraction & LID labeling)* |
| 9 | **Mozilla Common Voice (Tamil) & OpenSLR `SLR65` / `SLR127`** | `commonvoice.mozilla.org`, `openslr.org/65`, `openslr.org/127` | `SLR65`: ~`7` hrs crowdsourced; `SLR127` (IISc-MILE): ~`150` hrs read speech; Common Voice: crowdsourced Tamil | **Read-speech ASR** (scripted sentences + audio) | Read Tamil Unicode transcripts | **CC0 1.0** (CV), **CC BY 4.0** (`SLR65`), **CC BY 2.0** (`SLR127`) | **E (clean read-Tamil ASR only)**, otherwise **F** |
| 10 | **AI4Bharat `IndicCorpV2`** | `huggingface.co/datasets/ai4bharat/IndicCorpV2` | **`64.7M`** Tamil sentences (`tam_Taml`) + English (`eng_Latn`) | **Monolingual pretraining corpus** (unlabeled beyond language bucket) | Formal web/news Tamil Unicode | **CC0-1.0** *(per paper; HF YAML `license: None`)* | **F** *(Tamil already at 100% F1; no Tanglish/Code-Mixed)* |
| 11 | **`nlp-for-tanglish` & Kaggle Tanglish Tweets** | `github.com/goru001/nlp-for-tanglish`, various Kaggle uploads | `goru001`: Tamil Wiki translit + FIRE pointers; Kaggle tweets: `~11k+` claimed | Sentiment / LM (`goru001` links back to DravidianCodeMix & translit Wiki) | Mixed social/transliterated | **MIT** (`goru001` repo); Kaggle varies / often unverified provenance | **F / G** *(Kaggle provenance weak; `goru001` duplicates Wiki/DravidianCodeMix)* |
| 12 | **`LinCE` Code-Switching Benchmark** | `ritual.uh.edu/lince` | `0` Tamil instances | Token LID / POS / NER / Sentiment | Spa–Eng, Hin–Eng, Nep–Eng, MSA–EGY **only** | Academic / non-commercial | **G (Not suitable — contains no Tamil)** |

---

## 2. Detailed Dataset Findings & Label-Relabeling Feasibility

### 2.1 `DravidianCodeMix` (Tamil–English)
- **Origin & Human Quality:** Manually annotated user-generated YouTube comments in Tamil–English (`44,010` comments across train/dev/test), verified with Krippendorff's alpha for Sentiment & Offensive Identification.
- **Presence of Our 4 Classes:** Contains real **`Tanglish`**, **`Tamil-English (Code-Mixed)`**, **`Tamil`** *(Native script)*, **`English`**, and non-Tamil (`not-Tamil` = `497`–`2,003` depending on split/version).
- **Relabeling Needed:** **Yes.** Original labels are sentiment/offensive (`positive`, `negative`, `unknown_state`, `mixed-feelings`, `not-Tamil`), **not** our 4-class LID taxonomy. However, because comments are authentic human social-media utterances (`CC BY 4.0`), sampling e.g. `500–1,000` deduplicated sentences and dual-annotating them under our `Rule 2B` guidelines yields high-value `Tanglish` and `Code-Mixed` examples.

### 2.2 `AI4Bharat/Bhasha-Abhijnaanam` & `IndicLID` v1.0 Data
- **Origin & Provenance:** `Bhasha-Abhijnaanam` (`CC0-1.0`) is AI4Bharat's benchmark test set (`5,893` `tam` native, `4,881` `tam_Latn` Romanized from Dakshina + FLORES-200 + manual transliterations), whereas `IndicLID`'s separate training zips rely heavily on **synthetic IndicXlit transliteration** (`100k` per class).
- **4-Class Coverage & Limitations:** Excellent for **`Tamil`** (`tam_Tamil`), **`English`** (`eng_Latn`), and clean formal **`Tanglish`** (`tam_Latn`), **but contains NO `Tamil-English (Code-Mixed)` class**, and Wikipedia/FLORES transliterations differ sharply from spoken urban grievance Tanglish (as proved in Phase 3, where IndicLID misclassified `51%` of grievance Tanglish as `mal_Latn`).
- **Relabeling Needed:** Not required for its 3 covered monolingual classes, **but must NEVER be conflated with `Code-Mixed`**, and IndicLID's `roman_script_train_valid_data.zip` should not be treated as human Tanglish.

### 2.3 `CoLI-Dravidian @ FIRE` (Tamil–English Word-Level LID)
- **Origin & Labels:** Pre-tokenized Romanized Tamil–English social comments (`17,568` tokens in FIRE 2024 Tamil track) human-labeled per word with `{Tamil, English, Mixed-language, Name, Location, Other}`.
- **4-Class Relevance:** Uniquely aligned with **Rule 2B** because token-level `Tamil` vs `English` vs `Mixed-language` spans allow principled programmatic candidate selection for `Tanglish` (Tamil tokens + isolated civic nouns) vs `Code-Mixed` (explicit multi-word English tokens/clauses mixed with Tamil tokens), followed by human sentence verification.
- **Limitation:** Distributed primarily via Codabench shared-task bundles; dataset redistribution terms are less explicit than Zenodo's `CC BY 4.0` on `DravidianCodeMix`. Must verify competition usage terms before incorporating into training.

### 2.4 `vishnuexe/Tanglish-Corpus-185k`
- **Origin & Scale:** `185,973` real social-media Latin-script sentences (`CC BY 4.0`) across YouTube & Reddit.
- **Critical Limitations:**
  1. **No 4-class labels** (`Tanglish` and `Code-Mixed` are merged indiscriminately into one pool).
  2. **Automated heuristic curation** (`1,018`-token lexicon + `27` regex filters; `10.3%` yield from `1.8M` comments), NOT human sentence-by-sentence annotation.
  3. **Excludes dual-script code-mixing** (explicitly drops comments with `>10%` Tamil Unicode).
  4. **Overlaps `DravidianCodeMix`** (`~32k` sentences sourced directly from `DravidianCodeMix`).
- **Verdict:** Useful only as a future large pool for **sampling + strict deduplication + human annotation** (`B`, `C`, `D`), never as raw ground truth or independent evaluation (`A`).

### 2.5 Speech-Transcription / Conversational Corpora (`IndicVoices`, `Vaani`, `Common Voice`, `OpenSLR`)
- **`ai4bharat/IndicVoices` (`CC BY 4.0`):** Most relevant speech resource because `~91%` is spontaneous extempore (`74–76%`) or multi-turn conversational dialogue (`15–17%`, including service/customer-care style prompts), capturing authentic colloquial Tamil and spoken English code-switching in human transcriptions. Requires running/annotating verbatim Tamil transcripts for LID (`Tamil` vs `Code-Mixed` vs `Tanglish` if romanized/transcribed), and can test **ASR-output robustness (`E`)** when paired with speech-to-text outputs.
- **`Vaani` (`CC BY 4.0`):** Spontaneous district-level speech with colloquial Tamil transcripts (`E`, `F`).
- **`Common Voice` (`CC0 1.0`) & `OpenSLR SLR65 / SLR127` (`CC BY 4.0 / CC BY 2.0`):** Scripted read Tamil Unicode speech; useful only for clean read-speech ASR robustness testing (`E`), not Tanglish or Code-Mixed discovery.

---

## 3. Recommended Realistic Independent Evaluation Design

Because **no single public dataset** covers all 4 classes authentically in the municipal grievance domain, **do not merge external datasets into one pooled score**. Maintain separate provenance-tagged evaluation slices and report metrics per slice:

1. **Slice 1 — Human Social Code-Mixed & Tanglish Benchmark (`DravidianCodeMix` sample, `CC BY 4.0`):**  
   Sample `~400–600` comments stratified across Tamil Unicode, English, Tanglish, and Tamil–English Code-Mixed, **dual-annotated by humans** using `language_id_annotation_guidelines.md` (and checked for zero overlap with any training data). Tests genuine human non-synthetic morphology, slang, spelling noise, and `Tanglish` vs `Code-Mixed` separation.
2. **Slice 2 — Formal Native & Romanized Anchor (`Bhasha-Abhijnaanam`, `CC0-1.0`):**  
   Use sampled `tam_Tamil`, `tam_Latn`, and `eng_Latn` splits (`~300–500` per class, evaluated strictly as 3-class anchor metrics) to verify zero regression on formal Tamil/English/Romanized Tamil and compare directly against published AI4Bharat baselines.
3. **Slice 3 — Spoken / ASR Transcript Robustness (`IndicVoices` Tamil conversational/extempore sample, `CC BY 4.0`):**  
   Extract `~200–300` human-verified spontaneous conversational transcripts (plus optional Whisper/Web-Speech ASR outputs) to evaluate robustness on conversational disfluencies, incomplete phrases, and spoken English code-switches (`E`).
4. **Slice 4 — Independent Human-Written Civic Grievance Test Set (Phase 6 Collection Target):**  
   Author/collect `~200–300` fresh, non-synthetic citizen grievance utterances across all 11 municipal categories (`source: "human"`, `human_reviewed: true`), strictly disjoint from `intake500Dataset.json` and the frozen 14/12 benchmarks.

---

## 4. Top Three Candidates & Exact Value Proposition

1. **`DravidianCodeMix` (Tamil–English, `CC BY 4.0`) — Primary Human `Tanglish` & `Code-Mixed` Resource (`A/B/C/D`):**  
   Provides `44,010` real, noisy human-written comments containing natural Tamil suffixes, colloquialisms, English loanwords, and genuine code-mixing. Once a held-out subset is human-labeled under our `Rule 2B` 4-class schema, it gives us both our **strongest external human `Tanglish` vs `Code-Mixed` evaluation slice** and high-quality future training examples that cannot be forged with synthetic templates.
2. **`ai4bharat/Bhasha-Abhijnaanam` (`CC0-1.0`) — Clean Public-Domain Anchor Benchmark (`A/C`):**  
   Provides human-verified `tam_Tamil` (`5,893`) and `tam_Latn` (`4,881`) plus `eng_Latn` test sentences under `CC0-1.0`. It verifies that fine-tuning on informal civic/social data does not degrade formal `Tamil`, `English`, or formal Romanized Tamil (`tam_Latn`), while giving an apples-to-apples comparison anchor against IndicLID.
3. **`ai4bharat/IndicVoices` (`CC BY 4.0`) — Conversational & ASR Robustness Resource (`A/E/D`):**  
   Unlike scripted read-speech sets (`Common Voice`, `OpenSLR 65/127`), `IndicVoices` captures spontaneous extempore speech and customer-care style dialogues (`~91%` non-read) with natural Tamil–English spoken code-switching. Evaluating verbatim and ASR-transcribed utterances from Tamil `IndicVoices` directly stress-tests our voice-intake robustness gap (`E`). *(Note: `CoLI-Dravidian` is a strong specialized word-level LID supplement if its shared-task licence terms are cleared for offline benchmark use.)*

---

## 5. Recommended Next Steps (Awaiting Approval)

1. Approve which of the top 3 external sources to download in **Phase 6** (start with lightweight subsets of **`DravidianCodeMix`** and **`Bhasha-Abhijnaanam`**; request/stream a small Tamil sample from **`IndicVoices`** if HF gated acceptance is configured).
2. Set up a reproducible **relabeling & human-annotation protocol** (`200–400` stratified samples from `DravidianCodeMix` annotated using `language_id_annotation_guidelines.md`) to construct an independent multi-slice test benchmark before any Phase 7 retraining or application integration.
