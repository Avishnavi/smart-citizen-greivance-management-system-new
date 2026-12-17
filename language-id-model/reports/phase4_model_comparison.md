# Phase 4 Model Comparison Report (`N = 122` Clean Validation Utterances)

**Evaluation Target:** Exact same `122` held-out validation utterances (`Tamil: 21`, `English: 21`, `Tanglish: 42`, `Tamil-English (Code-Mixed): 38`).  
**Sources:** `models/logistic_regression/metrics.json`, `models/indicbertv2/metrics.json`, `reports/phase3_baseline_metrics.json`, `reports/phase4_comparison_summary.json`.

---

## 1. Overall & Per-Class Validation Comparison

| Model | Val Accuracy | Correct / 122 | Macro Precision | Macro Recall | Macro F1 | Tamil F1 (`n=21`) | English F1 (`n=21`) | Tanglish F1 (`n=42`) | Code-Mixed F1 (`n=38`) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Phase 3 Pretrained IndicLID v1.0** | `0.4508` | `55 / 122` | `0.5413` | `0.5774` | `0.5375` | `1.0000` | `0.7500` | `0.4000` | `0.0000` |
| **Model A: TF-IDF + Logistic Regression** | `0.9508` | `116 / 122` | `0.9577` | `0.9637` | `0.9596` | `1.0000` | `0.9767` | `0.9250` | `0.9367` |
| **Model B: IndicBERTv2 (4-Class Fine-Tuned)** | **`0.9672`** | **`118 / 122`** | **`0.9762`** | **`0.9762`** | **`0.9750`** | **`1.0000`** | **`1.0000`** | **`0.9500`** | **`0.9500`** |

### Per-Class Confusion Matrices (`Validation, N = 122`)

#### Model A (`TF-IDF + Logistic Regression`, 6 Errors)
| True \ Predicted | Tamil | English | Tanglish | Code-Mixed |
|---|---:|---:|---:|---:|
| `Tamil` (`21`) | **21** | 0 | 0 | 0 |
| `English` (`21`) | 0 | **21** | 0 | 0 |
| `Tanglish` (`42`) | 0 | 1 | **37** | 4 |
| `Tamil-English (Code-Mixed)` (`38`) | 0 | 0 | 1 | **37** |

#### Model B (`IndicBERTv2`, 4 Errors)
| True \ Predicted | Tamil | English | Tanglish | Code-Mixed |
|---|---:|---:|---:|---:|
| `Tamil` (`21`) | **21** | 0 | 0 | 0 |
| `English` (`21`) | 0 | **21** | 0 | 0 |
| `Tanglish` (`42`) | 0 | 0 | **38** | 4 |
| `Tamil-English (Code-Mixed)` (`38`) | 0 | 0 | 0 | **38** |

---

## 2. Compute, Latency, Memory, and Storage Comparison

| Metric | Model A (`TF-IDF + LogReg`) | Model B (`IndicBERTv2`) | Relative Ratio (B vs A) |
|---|---:|---:|---:|
| Training time (CPU) | `0.96 s` final fit (`22.10 s` w/ 5-fold CV) | `400.25 s` (~`6.7 min`, 8 epochs) | ~`418x` slower final fit |
| Mean single-utterance CPU latency | **`3.04 ms`** | `43.52 ms` | ~`14.3x` slower |
| p95 single-utterance CPU latency | **`4.65 ms`** | `55.05 ms` | ~`11.8x` slower |
| Validation batch-122 CPU latency | **`33.25 ms`** | `4,124.88 ms` (`4.12 s`) | ~`124x` slower |
| Peak process RAM (RSS) | **`160.11 MB`** | `2,148.55 MB` (`~2.10 GB`) | ~`13.4x` more RAM |
| Model artifact disk footprint | **`4.77 MB`** (`2.35 MB` pipeline) | `1,068.13 MB` (`~1.04 GB`) | ~`224x` larger on disk |

---

## 3. Decision Questions Answered

1. **Which model performs better on validation?**  
   **Model B (`IndicBERTv2`)** leads on every accuracy metric: `96.72%` (`118/122`) accuracy and `0.9750` Macro F1 vs `95.08%` (`116/122`) and `0.9596` Macro F1 for **Model A**, and `45.08%` / `0.5375` for IndicLID v1.0.
2. **Which model distinguishes `Tanglish` and `Code-Mixed` better?**  
   **Model B** achieves `F1 = 0.9500` on both classes (`100%` Code-Mixed recall `38/38`, `100%` Tanglish precision) vs Model A's `0.9250` (`Tanglish`) and `0.9367` (`Code-Mixed`), and handles short unseen English phrases like `"Water stagnant."` accurately (`0.9846` vs Model A's error `0.4105`).
3. **Which model has lower inference latency?**  
   **Model A (`3.04 ms` mean)** is `14.3x` faster than Model B (`43.52 ms` mean) per utterance on CPU—though `~44 ms` for Model B is still interactive for single-message grievance chat turns.
4. **Which model uses less memory and storage?**  
   **Model A** by over two orders of magnitude on disk (`4.77 MB` vs `1,068 MB`) and `13x` less peak RAM (`160 MB` vs `2.15 GB`).
5. **Does the Transformer provide a meaningful improvement over Logistic Regression?**  
   On the current synthetic validation split (`N = 122`), the raw margin is **modest (`+2` correct utterances / `+1.54%` Macro F1)** because synthetic conversations share regular lexical patterns that character/word TF-IDF n-grams already capture well. However, Model B's subword representations are structurally better suited to **unseen out-of-vocabulary slang, short phrases (`"Water stagnant."`), and dual-script generalization**—a hypothesis that must still be verified on an independent human-authored test set.
6. **Which model is more practical for our CPU-based development environment?**  
   - **Model A (`TF-IDF + Logistic Regression`)** is far more practical as an ultra-fast, tiny-footprint (`2.35 MB` pipeline) baseline and CPU microservice candidate where `1–2 GB` RAM overhead is undesirable.
   - **Model B (`IndicBERTv2`)** is the stronger semantic primary candidate **only if** the runtime budget tolerates `~1.1 GB` RAM/disk and `~44 ms` CPU latency per turn (or `~150–220 ms` cold-script invocation).
