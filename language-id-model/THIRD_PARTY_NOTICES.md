# Third-Party Notices

This directory uses pretrained baseline artifacts downloaded during Phase 2 solely for local baseline inference inside `language-id-model/`:

## 1. AI4Bharat IndicLID (v1.0)
- **Repository:** https://github.com/AI4Bharat/IndicLID
- **Paper:** Madhani, Y., Parthan, S., Bedekar, P., Khapra, R., Seshadri, V., Kunchukuttan, A., Kumar, P., & Khapra, M. M. (2023). *Bhasha-Abhijnaanam: Native-script and Romanized Language Identification for 22 Indic Languages* (arXiv:2305.15814).
- **Downloaded Artifacts (stored locally under `models/`, gitignored):**
  - `indiclid-ftn.zip` -> `models/indiclid-ftn/model_baseline_roman.bin`
  - `indiclid-ftr.zip` -> `models/indiclid-ftr/model_baseline_roman.bin`
  - `indiclid-bert.zip` -> `models/indiclid-bert/basline_nn_simple.pt`
  - Reference inference code inspected from `Inference/ai4bharat/IndicLID.py` (`master` branch).
- **License:** MIT License (per `AI4Bharat/IndicLID` `README.md`: *"The IndicLID code (and models) are released under the MIT License."*).

## 2. AI4Bharat IndicBERTv2 (`ai4bharat/IndicBERTv2-MLM-only` tokenizer)
- **Model Hub:** https://huggingface.co/ai4bharat/IndicBERTv2-MLM-only
- **Downloaded Artifact (stored locally under `models/indicbertv2-tokenizer/`, gitignored):**
  - Tokenizer files cached locally for offline inference compatibility.
- **License:** MIT License.

## 3. External Benchmark / Research Datasets (Not Redistributed in GitHub)

Third-party external corpora are excluded from Git tracking (`data/external/raw/` and annotation `.xlsx` workbooks are gitignored). Use `src/data_prep/acquire_external_datasets.py` or download directly from their official sources:

- **DravidianCodeMix** (`DravidianCodeMix-Dataset`)
  - **Sources:** https://github.com/bharathichezhiyan/DravidianCodeMix-Dataset and https://zenodo.org/records/4750858
  - **License:** Creative Commons Attribution 4.0 International (**CC BY 4.0**) — attribution required; excluded from repository redistribution.
- **AI4Bharat Bhasha-Abhijnaanam**
  - **Source:** https://huggingface.co/datasets/ai4bharat/Bhasha-Abhijnaanam
  - **License:** **CC0-1.0** — large archive (`~63 MB` unpacked) excluded from Git tracking; acquire via Hugging Face Hub or `src/data_prep/acquire_external_datasets.py`.
- **AI4Bharat IndicVoices (Tamil)**
  - **Source:** https://huggingface.co/datasets/ai4bharat/IndicVoices
  - **License:** **CC BY 4.0** (gated Hugging Face access requiring authenticated token acceptance; not downloaded/included).
