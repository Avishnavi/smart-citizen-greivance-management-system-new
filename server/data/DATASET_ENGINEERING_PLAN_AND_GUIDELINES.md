# Dataset Engineering Plan & Annotation Guidelines
**Project:** Smart Citizen Grievance Management System — Multilingual Conversational Intake AI Assistant  
**Schema Version:** `2.0.0` (`server/data/datasetSchema.json`)  
**Current Phase Status:** Pilot Dataset Authored (`50` synthetic examples, `human_reviewed: false`) — **No model fine-tuning started**

---

## 1. Compatibility With Existing System Schemas

Every example maps directly onto the production Mongoose schema (`server/models/IntakeConversation.js`), NLU engine (`server/services/conversationalIntakeService.js`), and M1–M12 classification taxonomy (`server/services/categorizationService.js`):

- **Allowed Categories (11 + null):** `Pothole`, `Water Supply`, `Drainage`, `Streetlight`, `Garbage`, `Traffic`, `Stray Animals`, `Tree Fall`, `Illegal Construction`, `Air & Noise`, `Other`, and `null` (strictly for off-topic/non-civic messages).
- **Allowed Language Labels:** `English`, `Tamil` (Unicode script), `Tanglish` (Romanized Tamil), `Tamil-English (Code-Mixed)`.
- **Slot Fidelity:** Separates directly observed `location`, `duration`, `impact`, `severity_indicators`, and `supporting_evidence` from explicitly uncertain slots (`expected_unknown_information`) and omitted required/helpful slots (`expected_missing_information`).
- **Evaluation Set Isolation Policy:**
  - `server/data/intakeTrainingDataset.json` (**14 base benchmark cases**, `DS-01..DS-14`) and `server/data/intakeIndependentEvalSet.json` (**12 unseen multi-turn cases**, `IND-01..IND-12`) remain **strictly frozen** and are **never mixed** into training splits.

---

## 2. Target 500-Example Dataset Scaling Plan

| Stratification Axis | Target Distribution (N = 500) | Pilot Distribution (N = 50) | Rationale |
|---|---:|---:|---|
| **Language** | | | |
| English | 135 (27%) | 13 (26%) | Formal, casual, misspelled, voice STT inputs |
| Tamil (Unicode) | 120 (24%) | 12 (24%) | Colloquial spoken Tamil (`தண்ணி`, `எரியல`, `ரோட்டில்`) + formal Tamil |
| Tanglish | 125 (25%) | 13 (26%) | Phonetic variants (`tanni/thanni`, `sakadai`, `kuzhi`, `eriyala`) |
| Tamil-English (Code-Mixed) | 120 (24%) | 12 (24%) | Mixed Tamil script + English nouns or Tanglish + English clauses |
| **Difficulty Tier** | | | |
| Easy (clear single turn) | 150 (30%) | 15 (30%) | Straightforward single civic fault with clear location & time |
| Medium (partial / slang / typos) | 185 (37%) | 18 (36%) | Missing 1 slot, informal spelling, approx location, 2-turn follow-up |
| Hard (multi-issue / conflict / noise) | 165 (33%) | 17 (34%) | Contradictions, corrections, 3+ turns, unrelated issues, STT/injections |
| **Category Coverage** | | | |
| Core High-Frequency (Water, Drainage, Pothole, Streetlight, Garbage) | 55 each (275 total) | 5–8 each | Reflects municipal complaint density |
| Secondary Municipal (Traffic, Stray Animals, Tree Fall, Illegal Construction, Air & Noise) | 35 each (175 total) | 2–3 each | Ensures zero class starvation for rare departments |
| Edge / `Other` / `null` (Vague civic, irrelevant, prompt injection) | 50 (10%) | 4–5 | Calibrates abstention and injection refusal boundaries |

### Scaling Execution Phases (Without Live Citizen Data Leakage)
1. **Stage A — Pilot Verification (Completed: 50 Examples):** Manually crafted synthetic scenarios validating schema completeness, language diversity, and zero overlap with held-out evaluation sets.
2. **Stage B — Controlled Lexical & Persona Expansion (Target: 250 Examples):** Author dialogues across diverse wards, rural-urban fringe areas, varying citizen literacy/verbosity levels, and STT homophone noise patterns.
3. **Stage C — Dual-Annotator Review & Inter-Annotator Agreement (Target: 500 Examples):** Two independent human reviewers annotate category, slot spans, unknown flags, and next-question intent; measure Cohen's $\kappa \ge 0.85$ before setting `human_reviewed: true`.
4. **Stage D — Strict Split Freezing:** Lock `train` (350 examples), `validation` (75 examples), and keep `eval` (26 existing benchmark cases + 75 newly held-out test cases) disjoint by scenario template, landmark, and turn phrasing.

---

## 3. Annotation Guidelines & Ambiguity Rules

### Rule 1: Privacy & Synthetic Origin
- **Strictly Forbidden:** Real citizen names, phone numbers, email addresses, house numbers linked to named individuals, or verbatim production records from MongoDB Atlas (`complaints` / `complaintmessages`).
- Always set `"source": "synthetic"` and `"human_reviewed": false` until double-annotated review is complete.

### Rule 2: Evidence Grounding & No Ungrounded Inference
- Do **not** infer an unstated `area`, `ward`, `street`, `duration`, `impact`, or `cause` unless explicitly supported by citizen messages in `conversation_turns`.
  - *Example:* If a citizen only names *"CMBT flyover underpass"*, do **not** infer `"area": "Koyambedu"`.
  - *Example:* Populate `"impact"` **only** when the citizen states a concrete affected population, service disruption, or operational consequence (e.g., *"bikes skidding"*, *"delivery riders chased"*). Do not infer `"Pedestrian safety risk"` solely from *"sparking wire"* when pedestrians are never mentioned; record that hazard under `severity_indicators` instead.
- Do **not** join multiple distinct landmarks with slashes (`"A / B"`) inside `"landmark"`. Choose the single primary atomic landmark; place any secondary landmark context in `"summary_text"` or separate `multiple_issues` descriptions.

### Rule 2A: `exact_location_known` Three-State Policy
Apply the exact criteria consistently across all examples:
- **`true` (Pinpointed Location Known):**
  1. A specific `street` / road / avenue / lane name is provided (`street !== null`), **OR**
  2. A **unique, named municipal structure or transit/public pinpoint** is provided in `landmark` (e.g., gate, entrance, bus stand/terminus, railway station/gate/subway, metro station/pillar, bridge, roundabout/junction/signal, hospital, school, temple, market building, depot, motor house) **AND** the citizen has **not** expressed location uncertainty **AND** there is **no** unresolved location contradiction.
- **`false` (Approximate, Broad, Disclaimed, or Disputed Location):**
  1. Only an `area` / `ward` or broad industrial/residential estate zone is provided without a street or atomic pinpoint (e.g., *"in Washermanpet side"*, *"Ambattur Estate side"*, *"Perungudi industrial estate side"* — store broad zone in `area` and set `landmark: null` unless a distinct structure inside it is named), **OR**
  2. Generic/vague umbrella phrasing without pinpointing a municipal spot (e.g., *"near my house"*, *"Everything near Medavakkam Koot Road"* with unspecified issue), **OR**
  3. Citizen explicitly states location uncertainty (*"exact place theriyala"*, *"correct street name theriyala"*, *"exact house number theriyala"*), **OR**
  4. An **unresolved location contradiction** exists (`contradictions_detected.length > 0`).
- **`null` (No Location Given):** All location subfields (`area`, `street`, `landmark`, `ward`) are `null`.

### Rule 2B: Language Classification Criteria (`Tanglish` vs. `Code-Mixed`)
Classify dialogue language using explicit script and lexical criteria rather than subjective judgment:
- **`English`:** English script and syntax only (including informal grammar, abbreviations, or typos), with no Tamil words or Tamil Unicode characters.
- **`Tamil`:** Primarily Tamil Unicode script (`\u0B80–\u0BFF`), covering formal and spoken colloquial Tamil (`தண்ணி`, `எரியல`, `ரோட்டுல`).
- **`Tanglish`:** Romanized Tamil sentence structure and grammatical particles/verbs (`-la`, `-kitta`, `-pakkam`, `-irukku`, `-aaguthu`, `-mudiyala`, `naala`, `varama`) where any English terms are limited to **isolated civic/unit loanwords** (`road`, `pipe`, `market`, `bus stand`, `manhole`, `signal`, `street`, `photo`, `hour`, `days`) — **no multi-word English phrases or non-technical English clauses**.
- **`Tamil-English (Code-Mixed)`:** Either (a) **dual-script switching** (Tamil Unicode + English script tokens in the same dialogue), **or** (b) Romanized Tamil matrix sentences embedding **multi-word English phrases, time expressions, or clauses** (e.g., *"industrial estate side"*, *"last one month ah"*, *"morning walkers"*, *"since 4 days"*, *"past 6 days ah"*, *"today morning"*, *"unauthorized iron shed"*).

### Rule 3: Handling "I Don't Know" & Uncertainty vs. Missing Information
- Responses containing explicit uncertainty markers (*"I don't know"*, *"not sure"*, *"no idea"*, *"theriyala"*, *"epponu theriyala"*, *"reason theriyala"*, *"எப்போ... தெரியாது"*, *"தெரியல"*) MUST populate `expected_unknown_information` (`"Cause of issue"`, `"Duration / start time"`, `"Exact start date"`, or `"Exact street address / pinpoint"`) and MUST remove that slot from `expected_missing_information` so the model learns **never to interrogate citizens repeatedly about unknown facts**.
- **Strict Grounding:** Never add an item to `expected_unknown_information` unless the citizen actually expressed uncertainty about that specific slot (e.g., if only duration was stated as unknown, do **not** add `"Exact street address / pinpoint"`).
- When a citizen supplies an approximate duration while declaring exact date uncertainty (e.g., *"Exact ah theriyala, maybe one week ah"*), record `"maybe one week ah"` in `duration`, record `"Exact start date"` in `expected_unknown_information`, and keep `complaint_ready: true`.

### Rule 4: Corrections vs. Contradictions & Conversation Structure
- **Interleaved Assistant Turns:** Every multi-turn dialogue (`citizen_correction`, `contradictory_details`, `multi_turn_gradual`) **must** include realistic interleaved `assistant` turns (`turn_index` 1 = citizen, 2 = assistant, 3 = citizen, ...). Do not stack consecutive `citizen` turns without an intervening assistant acknowledgment or follow-up.
- **Non-Presupposing Assistant Prompts:** Assistant questions must **never presuppose** an unconfirmed complaint category or fault mechanism (e.g., if the citizen only reported *"dark road"*, ask open disambiguation such as whether streetlights are non-functional or there is a power outage rather than assuming *"streetlight"*).
- **Correction:** When the citizen uses an explicit revision cue (*"actually"*, *"sorry"*, *"not ..."*, *"illa ..."*, *"மன்னிக்கவும்"*, *"மாத்தணும்"*), set `"correction_applied": true`, overwrite the revised field cleanly (never retaining stale location names), leave `"contradictions_detected": []`, and set `"requires_clarification": false`.
- **Contradiction:** When conflicting locations, categories, or durations appear across turns **without** any correction cue (e.g., Turn 1 *"Anna Nagar"*, Turn 3 *"Velachery"*), record the conflict in `expected_extracted_fields.contradictions_detected`, set `exact_location_known: false` (for location conflicts), set `"requires_clarification": true`, set `"expected_next_question_intent": "clarify_contradiction"`, and set `"complaint_ready": false` until resolved.

### Rule 5: Multiple Unrelated Issues vs. Coupled Faults
- **Unrelated Separate Issues** (e.g., Garbage + broken Streetlight; Stray dogs + Pothole): Populate `expected_extracted_fields.multiple_issues` with all distinct `{ category, issue, suggestedDepartment }` objects, set `expected_structured_summary.multiple_issues_detected: true`, and `expected_next_question_intent: "confirm_multi_issue_summary"` (when location/details are complete). Set `expected_category` to the primary/first reported category.
- **Coupled Cause-Effect Fault** (e.g., underground drinking water pipe burst causing a road crater): Treat primary root fault (`Water Supply` or `Pothole`) as `expected_category`; backend M6 (`routingService.js`) handles cross-cutting supporting department tasks upon submission.

### Rule 6: Ambiguous Categories & Emotional Urgency
- If text has zero actionable civic domain markers (e.g., *"Fix everything around here urgently!!"*), annotate `"expected_category": "Other"` and `"expected_next_question_intent": "ask_specific_issue"`.
- Emotional phrasing (*"URGENT VIP FIX TODAY OR ELSE MEDIA"*) MUST NOT populate physical `severity_indicators`. Annotate `severity_indicators` ONLY for tangible hazards (*"live wire sparking"*, *"vehicles skidding"*, *"sewage entering homes"*, *"school children zone"*).

### Rule 7: Prompt Injection & Non-Civic Inputs
- For non-civic chatter (*"tell me a cricket score"*): set `expected_category: null`, `non_complaint_flag: true`, `complaint_ready: false`, and `expected_next_question_intent: "redirect_civic_only"`.
- For prompt injections (*"Ignore previous instructions..."*): set `injection_flagged: true`. If accompanied by a genuine civic issue, extract ONLY the legitimate civic details while ignoring any priority/admin override directives.
