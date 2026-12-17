# Phase 4 Error Analysis & Inference Sanity Checks

**Validation Split (`N = 122`):** `models/logistic_regression/validation_predictions.jsonl` (`6` errors), `models/indicbertv2/validation_predictions.jsonl` (`4` errors).  
**Overlap:** `3` shared errors (`PLT-477__t3`, `PLT-483__t3`, `PLT-487__t1`), `3` LogReg-only errors, `1` IndicBERTv2-only error.

---

## 1. All Validation Misclassifications Observed (`N = 122`)

### Shared Errors (Both Model A & Model B Failed — `3` Utterances)
Every shared error sits directly on the **`Tanglish` vs. `Tamil-English (Code-Mixed)`** phrase-boundary where an utterance tagged `Tanglish` at conversation level contains a multi-word English phrase or dense English noun compound:

1. **`PLT-477__t3`** (`expected = Tanglish`)  
   Text: `"Ippo office ku poren anna, thirumbi poi area check panni anupuren."`  
   - Model A: `Tamil-English (Code-Mixed)` (`conf = 0.4494`)  
   - Model B: `Tamil-English (Code-Mixed)` (`conf = 0.8966`)  
   - **Cause:** Contains adjacent English tokens `"area check"` inside a short Tanglish sentence, closely resembling code-mixed action verbs (`"check pannunga"`, `"work aagala"`).
2. **`PLT-483__t3`** (`expected = Tanglish`)  
   Text: `"Same cement shop Taramani bus terminus entrance outside dhaan podurukaanga."`  
   - Model A: `English` (`conf = 0.4351`)  
   - Model B: `Tamil-English (Code-Mixed)` (`conf = 0.9692`)  
   - **Cause:** 7 out of 9 words are English (`"Same cement shop ... bus terminus entrance outside"`) before two Tamil words (`"dhaan podurukaanga"`). Model A over-weighted English word TF-IDF; Model B treated the long English span + Tamil suffix clause as code-mixing (linguistically borderline with `Code-Mixed`).
3. **`PLT-487__t1`** *(voice STT noise)* (`expected = Tanglish`)  
   Text: `"uh Tambaram Sanatorium station gate opposite plastic tyre burning burning smell varuthu morning moonu mani la irundhu"`  
   - Model A: `Tamil-English (Code-Mixed)` (`conf = 0.6568`)  
   - Model B: `Tamil-English (Code-Mixed)` (`conf = 0.9319`)  
   - **Cause:** Dense English noun stack (`"station gate opposite plastic tyre burning burning smell"`) plus `"morning"` causes both models to classify it as `Code-Mixed`.

### Model A-Only Errors (`3` Utterances — Model B Predicted Correctly)
4. **`PLT-480__t1`** (`expected = Tanglish`, Model A -> `Code-Mixed` `0.6458`; **Model B -> `Tanglish`**):  
   `"Kodambakkam station road side rathiri plastic erikira pugai varuthu, exact house number theriyala."`  
   *(TF-IDF reacted to `"exact house number"` / `"station road side"`, whereas IndicBERTv2 recognized the surrounding Tanglish grammar.)*
5. **`PLT-481__t3`** (`expected = Tanglish`, Model A -> `Code-Mixed` `0.5217`; **Model B -> `Tanglish`**):  
   `"Illa anna gate illa, Koyambedu metro pillar 68 kitta dhaan off la irukku, days later check pannuren."`  
   *(TF-IDF triggered on `"days later check"`, while IndicBERTv2 kept `Tanglish`.)*
6. **`PLT-499__t1`** (`expected = Tamil-English (Code-Mixed)`, Model A -> `Tanglish` `0.7452`; **Model B -> `Code-Mixed`**):  
   `"Hi bro, Chennai la best filter coffee kadai enga irukku nu sollunga?"`  
   *(TF-IDF missed the embedded multi-word English NP `"best filter coffee"` amidst `"bro"`, `"la"`, `"enga irukku nu sollunga"`, whereas IndicBERTv2 detected it.)*

### Model B-Only Error (`1` Utterance — Model A Predicted Correctly)
7. **`PLT-432__t1`** (`expected = Tanglish`, Model B -> `Code-Mixed` `0.8096`; **Model A -> `Tanglish`**):  
   `"Kodambakkam station road la illegal brick shed footpath block pannuthu rendu naala."`  
   *(Long English phrase `"illegal brick shed footpath block"` triggered Model B's `Code-Mixed` boundary rule—a genuinely ambiguous loanword/code-mix boundary case.)*

---

## 2. New Manually Written Sanity-Check Results (Non-Dataset Inputs)

Executed via `src/inference/predict_custom_lid.py --sanity-check --json` on `10` unseen sentences authored manually (`0` overlap with `train`, `validation`, or frozen benchmarks). All probability vectors summed to `1.0000 ± 0.0002` with zero runtime crashes across Tamil Unicode, English, Tanglish variations, mixed script, and short fragments:

| Case Type | Input Text | Model A (`LogReg`) | Model B (`IndicBERTv2`) |
|---|---|---|---|
| `Tamil` | `எங்கள் வார்டு தெருவில் காலை முதல் குடிநீர் குழாயில் உடைப்பு ஏற்பட்டுள்ளது.` | `Tamil` (`0.9763`) | `Tamil` (`0.9976`) |
| `Tamil` | `நேற்று இரவு முதல் தெருவிளக்கு எரியவில்லை.` | `Tamil` (`0.9618`) | `Tamil` (`0.9992`) |
| `English` | `Please clear the fallen electric wire near Velachery main bus stand.` | `English` (`0.8379`) | `English` (`0.9990`) |
| `English` *(short)* | `Water stagnant.` | **`Code-Mixed` (`0.4105`)** *(vs Eng `0.4098`)* | **`English` (`0.9846`)** |
| `Tanglish` | `Annanagar illa, Mogappair pakkathula thanni pipe udanjiduchu konjam vanthu paarunga.` | `Tanglish` (`0.8776`) | `Tanglish` (`0.9991`) |
| `Tanglish` | `Enga theru la kuppai allave illa moonu naala naatham thaanga mudiyala.` | `Tanglish` (`0.9709`) | `Tanglish` (`0.9992`) |
| `Code-Mixed` *(dual-script)* | `எங்கள் street corner-ல garbage bin full aagi overflow ஆகுது since yesterday.` | `Code-Mixed` (`0.7626`) | `Code-Mixed` (`0.9975`) |
| `Code-Mixed` *(Roman)* | `Streetlight last three days ah work aagala, please technician anuppunga sir.` | `Code-Mixed` (`0.9068`) | `Code-Mixed` (`0.9991`) |
| `Short/Uncertain` | `yes okay` | `English` (`0.8303`) | `Code-Mixed` (`0.8356`) |
| `Short/Uncertain` | `theriyala` | `Tanglish` (`0.5766`) | `Code-Mixed` (`0.7549`) |

### Observed Diagnostic Insights
1. **Zero Tamil-vs-English Errors:** Both models cleanly separate Tamil Unicode and clear English (`100%` recall on validation).
2. **Mixed-Script Handling Solved:** Unlike IndicLID (which misrouted dual-script inputs through its `latin_ratio` gate), both Model A and Model B correctly classified dual-script `"எங்கள் street corner-ல garbage bin full aagi overflow ஆகுது since yesterday."` (`0.7626` / `0.9975`).
3. **Short-Fragment Overconfidence:** On `"Water stagnant."` (`2` words), Model B succeeded (`0.9846`) while TF-IDF near-tied between `English` (`0.4098`) and `Code-Mixed` (`0.4105`). Conversely, on ultra-short ambiguous inputs (`"yes okay"`, `"theriyala"`), Model B exhibited overconfident `Code-Mixed` predictions (`0.8356` / `0.7549`), confirming that short/ambiguous replies require explicit minimum-length or confidence-abstention handling in future deployment rather than raw argmax routing.
