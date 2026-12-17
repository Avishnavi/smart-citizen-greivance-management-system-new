'use strict';

/**
 * Language Detector Utility (M1)
 * ─────────────────────────────────────────────────────────────────────────────
 * Detects English, Tamil (Unicode), Tanglish (Romanized Tamil), and
 * Tamil-English (Code-Mixed) input while rejecting unsupported scripts or
 * unrecognized gibberish as Unknown rather than mislabeling them as English.
 *
 * Architecture:
 * - Preserves exact original text cleanly (originalText).
 * - Provides synchronous deterministic detection (`detectDetailedLanguage` /
 *   `detectLanguage`) for legacy callers and offline fallback.
 * - Provides `detectLanguageWithML(text)` combining script guards + local
 *   Model A (TF-IDF + Logistic Regression from language-id-model/) with
 *   uncertainty thresholds and deterministic fallback.
 * - Keeps hi, te, kn, ml LANGUAGE_PACKS explicitly disabled (enabled: false).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const { predictLanguageML } = require('../services/lidModelService');

// Common Romanized Tamil / Tanglish words and stems (including common informal/misspelled forms)
const TANGLISH_LEXICON = new Set([
  'romba', 'thanni', 'tanni', 'thani', 'varala', 'varla', 'eriyala', 'erila',
  'kuppai', 'kupai', 'kuppa', 'kooda', 'salai', 'theru', 'theruvula', 'irukku', 'iruku',
  'irukuthu', 'irukum', 'pannunga', 'panunga', 'pannuthu', 'panuthu', 'mudiyala', 'mudila',
  'veetula', 'veetu', 'veetuku', 'vazhi', 'illai', 'illa', 'illainga', 'seekiram', 'sikiram',
  'kattadam', 'katturanga', 'naai', 'maram', 'vilunthu', 'vilundhuruchu', 'odanjuruchu',
  'odanjiduchu', 'udanjiduchu', 'odanju', 'odachu', 'kuzhi', 'kuli', 'kulzhi', 'periya',
  'chinna', 'velicham', 'naathum', 'naatham', 'saakadai', 'sakadai', 'saakada', 'roatu',
  'edunga', 'edukala', 'edukkala', 'paathingala', 'paaru', 'paarunga', 'seri', 'panna',
  'mudiyum', 'illama', 'aachu', 'aaguthu', 'aguthu', 'aagiruku', 'agiruku', 'aagala', 'agala',
  'vandhu', 'vanthu', 'solren', 'sollunga', 'ungala', 'nalla', 'aabathu', 'apdiye', 'enga',
  'engal', 'inga', 'anga', 'pakkam', 'pakkathula', 'pakathula', 'kitta', 'anna', 'akka',
  'apram', 'appuram', 'indha', 'intha', 'andha', 'antha', 'innaiku', 'iniku', 'naalaiku',
  'neraya', 'konjam', 'pochu', 'poitu', 'pogala', 'pogave', 'theriyala', 'teriyala',
  'theriyadhu', 'theriyathu', 'irundhu', 'irunthu', 'fulla', 'vanakkam', 'nandri', 'kettu',
  'adanjiruku', 'adanchiruku', 'adanjiduchu', 'adachiruku', 'vadiyala', 'ozhuguthu',
  'kotturanga', 'kotturaanga', 'thaanga', 'anuppunga', 'irukaanga', 'podurukaanga',
  'kuzhai', 'kambu', 'vandi', 'pasanga', 'thotti', 'velai', 'seiyala', 'varuthu',
  'rathiri', 'raathiri', 'kaalaila', 'saayangaalam', 'naal', 'naala', 'oru', 'rendu',
  'moonu', 'naalu', 'anju', 'mani', 'innoru', 'adhoda', 'maathanum', 'thappu',
  'mela', 'keezha', 'ulla', 'veliya', 'poren', 'thirumbi', 'namma', 'unga',
]);

// Tokens that can appear as ordinary English proper names / polite titles ("Anna Nagar", "Anna, please...")
const WEAK_VOCATIVE_TOKENS = new Set(['anna', 'akka']);

// Known Chennai/English proper place names containing "Anna" or "Salai" that must NOT trigger Tanglish/Code-Mixed
const ENGLISH_PROPER_PLACE_REGEX =
  /\banna\s+(?:nagar(?:\s+(?:east|west))?|salai|university|park|arch|flyover|library|square|stadium|auditorium|statue|memorial|bridge|road)\b/gi;

// Common Tanglish suffix patterns: -ah, -la, -oda, -kitta, -ula, -nu, -ku, -ukku, -aaguthu
const TANGLISH_SUFFIX_REGEX =
  /\b[a-zA-Z]{2,}(?:ah|la|oda|kitta|ula|nu|ku|ukku|iruku|irukku|aaguthu|aachu|iduchu|uruchu|unga)\b/gi;

// Common English words (grammatical + civic vocabulary) used to distinguish English, Tanglish, Code-Mixed, and unrecognized Latin text
const ENGLISH_CORE_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'can', 'may',
  'in', 'on', 'at', 'to', 'of', 'near', 'from', 'since', 'for', 'with', 'by', 'behind',
  'beside', 'opposite', 'opp', 'across', 'along', 'front', 'around', 'over', 'under', 'into',
  'and', 'or', 'but', 'if', 'so', 'because', 'when', 'where', 'which', 'what', 'who', 'how',
  'our', 'my', 'your', 'we', 'i', 'you', 'they', 'it', 'its', 'this', 'that', 'there', 'here',
  'not', 'no', 'yes', 'ok', 'okay', 'yeah', 'please', 'kindly', 'help', 'fast', 'urgently', 'urgent',
  'water', 'leak', 'leaking', 'leakage', 'drainage', 'drain', 'sewage', 'manhole', 'gutter',
  'road', 'pothole', 'potholes', 'crater', 'street', 'streetlight', 'light', 'lights', 'lamp',
  'garbage', 'waste', 'trash', 'bin', 'dustbin', 'dump', 'dumping', 'plastic', 'smoke', 'burning',
  'problem', 'issue', 'complaint', 'broken', 'damaged', 'damage', 'working', 'blocked', 'block',
  'overflow', 'overflowing', 'stagnant', 'flood', 'flooding', 'pipe', 'pipeline', 'tap',
  'pole', 'wire', 'electric', 'electricity', 'traffic', 'signal', 'tree', 'fallen', 'branch',
  'stray', 'dog', 'dogs', 'cattle', 'noise', 'illegal', 'construction', 'footpath', 'pavement',
  'main', 'cross', 'lane', 'avenue', 'nagar', 'station', 'railway', 'bus', 'stop', 'stand',
  'university', 'park', 'arch', 'flyover', 'library', 'square', 'stadium', 'auditorium', 'bridge',
  'gate', 'ward', 'city', 'chennai', 'madras', 'east', 'west',
  'days', 'day', 'night', 'yesterday', 'today', 'morning', 'evening', 'afternoon', 'week', 'weeks',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'house', 'home', 'area', 'place', 'exact', 'very', 'bad', 'huge', 'big', 'deep', 'dark', 'off',
  'smell', 'foul', 'accident', 'skidding', 'slipping', 'falling', 'school', 'children', 'kids', 'hospital',
  'send', 'technician', 'fix', 'repair', 'clean', 'clear', 'check', 'already', 'still', 'only',
  'wait', 'actually', 'sorry', 'mean', 'meant', 'instead', 'unknown', 'know', 'dont', 'don',
  'nothing', 'something', 'every', 'single', 'people', 'walk', 'walking', 'vehicles', 'bikes',
  'villa', 'umbrella', 'formula', 'vanilla', 'soda',
]);

// Known keyboard-mash / synthetic test noise tokens
const GIBBERISH_REGEX = /^(?:asdf+|qwerty+|zxcv+|qaz+|wsx+|abcd+)$/i;

/**
 * Extensible regional language pack metadata for future Indian language expansion
 * (Hindi, Telugu, Kannada, Malayalam, etc.) without changing core detector callers.
 * NOTE: hi, te, kn, ml remain explicitly disabled (enabled: false).
 */
const LANGUAGE_PACKS = {
  en: { code: 'en', label: 'English', script: 'Latin', unicodeRegex: /[a-zA-Z]/g, enabled: true },
  ta: { code: 'ta', label: 'Tamil', script: 'Tamil', unicodeRegex: /[\u0B80-\u0BFF]/g, enabled: true },
  'ta-Latn': { code: 'ta-Latn', label: 'Tanglish', script: 'Latin', lexicon: TANGLISH_LEXICON, enabled: true },
  hi: { code: 'hi', label: 'Hindi', script: 'Devanagari', unicodeRegex: /[\u0900-\u097F]/g, enabled: false },
  te: { code: 'te', label: 'Telugu', script: 'Telugu', unicodeRegex: /[\u0C00-\u0C7F]/g, enabled: false },
  kn: { code: 'kn', label: 'Kannada', script: 'Kannada', unicodeRegex: /[\u0C80-\u0CFF]/g, enabled: false },
  ml: { code: 'ml', label: 'Malayalam', script: 'Malayalam', unicodeRegex: /[\u0D00-\u0D7F]/g, enabled: false },
};

function detectUnsupportedScript(text) {
  for (const pack of Object.values(LANGUAGE_PACKS)) {
    if (pack.enabled === false && pack.unicodeRegex) {
      const matches = text.match(pack.unicodeRegex);
      if (matches && matches.length >= 1) {
        return { label: pack.label, script: pack.script, count: matches.length };
      }
    }
  }
  // Catch any other non-Tamil, non-Latin letter script (Arabic, Cyrillic, CJK, etc.)
  const otherLetters = text.match(/[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF\u0E00-\u0E7F]/g);
  if (otherLetters && otherLetters.length >= 1) {
    return { label: 'Unsupported Script', script: 'Non-Latin/Non-Tamil', count: otherLetters.length };
  }
  return null;
}

/**
 * Detailed deterministic language and script profile for multilingual intake.
 * Distinguishes English, Tamil, Tanglish, Tamil-English (Code-Mixed), and Unknown.
 */
function detectDetailedLanguage(text) {
  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    return {
      language: 'Unknown',
      responseMode: 'en',
      confidence: 0,
      isSupported: false,
      isUncertain: true,
      uncertaintyReason: 'Empty input text.',
      isCodeMixed: false,
      detectedScripts: [],
      originalText: '',
      normalizedText: '',
      tanglishMatches: [],
      tamilChars: 0,
      latinChars: 0,
      detectionMethod: 'script_guard',
    };
  }

  const raw = text.trim();
  const normalizedText = raw.replace(/\s+/g, ' ');

  const tamilChars = (normalizedText.match(/[\u0B80-\u0BFF]/g) || []).length;
  const latinChars = (normalizedText.match(/[a-zA-Z]/g) || []).length;
  const totalLetters = tamilChars + latinChars;

  const detectedScripts = [];
  if (tamilChars > 0) detectedScripts.push('Tamil');
  if (latinChars > 0) detectedScripts.push('Latin');

  // Guard 1: Unsupported non-Tamil / non-Latin scripts must NOT fall through to English
  const unsupported = detectUnsupportedScript(normalizedText);
  if (unsupported && unsupported.count >= Math.max(2, Math.floor(totalLetters * 0.25))) {
    return {
      language: 'Unknown',
      responseMode: 'en',
      confidence: 0.25,
      isSupported: false,
      isUncertain: true,
      uncertaintyReason: `Unsupported script detected (${unsupported.label} / ${unsupported.script}).`,
      unsupportedScript: unsupported.label,
      isCodeMixed: false,
      detectedScripts: [...detectedScripts, unsupported.script],
      originalText: raw,
      normalizedText,
      tanglishMatches: [],
      tamilChars,
      latinChars,
      detectionMethod: 'script_guard',
    };
  }

  // Guard 2: No alphabetic characters at all (only digits, emojis, punctuation)
  if (totalLetters === 0) {
    return {
      language: 'Unknown',
      responseMode: 'en',
      confidence: 0.1,
      isSupported: false,
      isUncertain: true,
      uncertaintyReason: 'No alphabetic script characters found.',
      isCodeMixed: false,
      detectedScripts: [],
      originalText: raw,
      normalizedText,
      tanglishMatches: [],
      tamilChars: 0,
      latinChars: 0,
      detectionMethod: 'script_guard',
    };
  }

  // Case 1: Pure or overwhelmingly Tamil Unicode script
  if (tamilChars / totalLetters >= 0.75) {
    return {
      language: 'Tamil',
      responseMode: 'ta',
      confidence: Math.min(0.99, parseFloat((tamilChars / totalLetters).toFixed(2))),
      isSupported: true,
      isUncertain: false,
      isCodeMixed: latinChars > 0,
      detectedScripts,
      originalText: raw,
      normalizedText,
      tanglishMatches: [],
      tamilChars,
      latinChars,
      detectionMethod: 'script_heuristic',
    };
  }

  // Case 2: Both Tamil Unicode script and Latin letters present (including short Tamil case suffixes like "-ல")
  if ((tamilChars > 3 && latinChars > 3) || (tamilChars >= 1 && latinChars >= 4)) {
    return {
      language: 'Tamil-English (Code-Mixed)',
      responseMode: 'mixed',
      confidence: 0.95,
      isSupported: true,
      isUncertain: false,
      isCodeMixed: true,
      detectedScripts,
      originalText: raw,
      normalizedText,
      tanglishMatches: [],
      tamilChars,
      latinChars,
      detectionMethod: 'script_heuristic',
    };
  }

  // Case 3: Latin script analysis (English vs Tanglish vs Tamil-English Mixed vs Unknown)
  // Mask proper Chennai place names ("Anna Nagar", "Anna Salai", "Anna University", etc.) before Tanglish scanning
  const maskedForTanglish = normalizedText.replace(ENGLISH_PROPER_PLACE_REGEX, (m) =>
    m.replace(/\b(?:anna|salai)\b/gi, 'place_ref')
  );
  const words = normalizedText.toLowerCase().split(/[^a-zA-Z]+/).filter(Boolean);
  const maskedWords = maskedForTanglish.toLowerCase().split(/[^a-zA-Z_]+/).filter(Boolean);

  const tanglishMatches = [];
  let englishCount = 0;
  let gibberishCount = 0;

  for (const w of words) {
    if (GIBBERISH_REGEX.test(w)) {
      gibberishCount++;
    } else if (ENGLISH_CORE_WORDS.has(w)) {
      englishCount++;
    }
  }

  for (const w of maskedWords) {
    if (TANGLISH_LEXICON.has(w) && !tanglishMatches.includes(w)) {
      tanglishMatches.push(w);
    }
  }

  const suffixMatches = maskedForTanglish.match(TANGLISH_SUFFIX_REGEX) || [];
  for (const s of suffixMatches) {
    const lowerS = s.toLowerCase();
    if (!ENGLISH_CORE_WORDS.has(lowerS) && !tanglishMatches.includes(lowerS)) {
      tanglishMatches.push(lowerS);
    }
  }

  const strongTanglishMatches = tanglishMatches.filter((t) => !WEAK_VOCATIVE_TOKENS.has(t));
  const tanglishSignalCount = tanglishMatches.length;

  // Require at least one non-vocative Tanglish cue or suffix; ordinary English sentences containing only "Anna" stay English
  if (strongTanglishMatches.length >= 1) {
    const isPrimarilyTanglish = tanglishSignalCount >= englishCount;
    const label = isPrimarilyTanglish ? 'Tanglish' : 'Tamil-English (Code-Mixed)';
    const responseMode = isPrimarilyTanglish ? 'tanglish' : 'mixed';
    const tanglishRatio = words.length > 0 ? tanglishSignalCount / words.length : 0;

    return {
      language: label,
      responseMode,
      confidence: Math.min(0.96, parseFloat((0.72 + Math.min(0.24, tanglishRatio * 0.5)).toFixed(2))),
      isSupported: true,
      isUncertain: words.length <= 1,
      isCodeMixed: true,
      detectedScripts: detectedScripts.length ? detectedScripts : ['Latin'],
      originalText: raw,
      normalizedText,
      tanglishMatches,
      englishMatchCount: englishCount,
      tamilChars,
      latinChars,
      detectionMethod: 'deterministic_heuristic',
    };
  }

  // Case 4: Guard against labeling unknown/gibberish or unrecognized Latin languages as high-confidence English
  const englishRatio = words.length > 0 ? englishCount / words.length : 0;
  if (gibberishCount > 0 || (words.length >= 3 && englishCount === 0)) {
    return {
      language: 'Unknown',
      responseMode: 'en',
      confidence: 0.25,
      isSupported: false,
      isUncertain: true,
      uncertaintyReason:
        gibberishCount > 0
          ? 'Unrecognized gibberish or test tokens detected.'
          : 'Unrecognized Latin-script language with no matched English or Tamil vocabulary.',
      isCodeMixed: false,
      detectedScripts: detectedScripts.length ? detectedScripts : ['Latin'],
      originalText: raw,
      normalizedText,
      tanglishMatches: [],
      englishMatchCount: englishCount,
      tamilChars,
      latinChars,
      detectionMethod: 'deterministic_guard',
    };
  }

  // Short 1–2 word proper nouns (e.g. "Velachery") are marked low-confidence / uncertain rather than 0.92
  const isUncertainShort = words.length <= 2 && englishCount === 0;
  const engConfidence = isUncertainShort
    ? 0.48
    : parseFloat(Math.min(0.95, Math.max(0.68, 0.65 + englishRatio * 0.3)).toFixed(2));

  return {
    language: 'English',
    responseMode: 'en',
    confidence: engConfidence,
    isSupported: true,
    isUncertain: isUncertainShort,
    ...(isUncertainShort
      ? { uncertaintyReason: 'Short Latin proper-noun or ambiguous fragment; insufficient lexical context.' }
      : {}),
    isCodeMixed: false,
    detectedScripts: detectedScripts.length ? detectedScripts : ['Latin'],
    originalText: raw,
    normalizedText,
    tanglishMatches: [],
    englishMatchCount: englishCount,
    tamilChars,
    latinChars,
    detectionMethod: 'deterministic_heuristic',
  };
}

/**
 * Asynchronous hybrid Language Identification combining:
 * 1) Deterministic script guards & unsupported-language check
 * 2) Local Model A (TF-IDF + Logistic Regression from language-id-model/) for >=3-word Latin utterances
 * 3) Confidence/margin abstention & deterministic heuristic fallback
 *
 * @param {string} text
 * @returns {Promise<object>}
 */
async function detectLanguageWithML(text) {
  const heuristic = detectDetailedLanguage(text);

  // Script guards (Unknown, Tamil Unicode, Dual-Script Code-Mixed) never need Model A override
  if (
    !heuristic.isSupported ||
    heuristic.language === 'Unknown' ||
    heuristic.language === 'Tamil' ||
    (heuristic.tamilChars >= 1 && heuristic.latinChars >= 4)
  ) {
    return heuristic;
  }

  const words = heuristic.normalizedText.toLowerCase().split(/[^a-zA-Z]+/).filter(Boolean);
  if (words.length < 3) {
    return heuristic;
  }

  const ml = await predictLanguageML(heuristic.normalizedText);
  if (!ml || !ml.ok || typeof ml.confidence !== 'number') {
    return heuristic;
  }

  const ML_CONF_THRESHOLD = 0.60;
  const ML_MARGIN_THRESHOLD = 0.12;
  const englishRatio = words.length > 0 ? (heuristic.englishMatchCount || 0) / words.length : 0;

  if (ml.confidence >= ML_CONF_THRESHOLD && (ml.margin || 0) >= ML_MARGIN_THRESHOLD) {
    // Prevent Model A from misclassifying high-coverage pure English (including "Anna Nagar"/"Anna Park"/etc.) when zero Tanglish evidence exists
    if (
      (ml.predicted_label === 'Tanglish' || ml.predicted_label === 'Tamil-English (Code-Mixed)') &&
      heuristic.tanglishMatches.filter((t) => !WEAK_VOCATIVE_TOKENS.has(t)).length === 0 &&
      englishRatio >= 0.70 &&
      ml.confidence < 0.88
    ) {
      return {
        ...heuristic,
        detectionMethod: 'hybrid_english_guard',
        mlPrediction: {
          model: ml.model,
          predictedLabel: ml.predicted_label,
          confidence: ml.confidence,
          margin: ml.margin,
        },
      };
    }

    const label = ml.predicted_label;
    const responseMode =
      label === 'Tamil'
        ? 'ta'
        : label === 'Tanglish'
        ? 'tanglish'
        : label === 'Tamil-English (Code-Mixed)'
        ? 'mixed'
        : 'en';

    return {
      ...heuristic,
      language: label,
      responseMode,
      confidence: parseFloat(ml.confidence.toFixed(2)),
      isCodeMixed: label === 'Tanglish' || label === 'Tamil-English (Code-Mixed)',
      isUncertain: false,
      detectionMethod: 'ml_logreg_hybrid',
      mlPrediction: {
        model: ml.model,
        predictedLabel: ml.predicted_label,
        confidence: ml.confidence,
        margin: ml.margin,
        probabilities: ml.probabilities,
        latencyMs: ml.latency_ms,
      },
    };
  }

  // ML confidence/margin too narrow -> retain deterministic result and report uncertainty honestly
  return {
    ...heuristic,
    isUncertain: true,
    uncertaintyReason: `ML model confidence below threshold (conf=${ml.confidence}, margin=${ml.margin}); used deterministic fallback.`,
    detectionMethod: 'deterministic_fallback_low_ml_conf',
    mlPrediction: {
      model: ml.model,
      predictedLabel: ml.predicted_label,
      confidence: ml.confidence,
      margin: ml.margin,
    },
  };
}

/**
 * Detect language of a given text (backward-compatible synchronous contract).
 * @param {string} text - Raw input string
 * @returns {{ language: string, confidence: number, isCodeMixed: boolean, detectedScripts: string[], normalizedText: string, isUncertain?: boolean }}
 */
function detectLanguage(text) {
  const detailed = detectDetailedLanguage(text);
  // Preserve backward-compatible label contract for legacy M1/M2 callers
  const legacyLanguage =
    detailed.language === 'Tanglish' ? 'Tamil-English (Code-Mixed)' : detailed.language;
  return {
    language: legacyLanguage,
    confidence: detailed.confidence,
    isCodeMixed: detailed.isCodeMixed,
    isSupported: detailed.isSupported,
    isUncertain: Boolean(detailed.isUncertain),
    detectedScripts: detailed.detectedScripts,
    normalizedText: detailed.normalizedText,
  };
}

module.exports = {
  detectLanguage,
  detectDetailedLanguage,
  detectLanguageWithML,
  LANGUAGE_PACKS,
  TANGLISH_LEXICON,
};
