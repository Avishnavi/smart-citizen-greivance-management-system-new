'use strict';

/**
 * Validator for Smart Citizen Grievance Multilingual Intake Datasets (Pilot 50 & Full 500)
 * Checks:
 *  - Schema compliance against datasetSchema.json
 *  - Exact preservation of PLT-01..PLT-50 inside intake500Dataset.json
 *  - Zero human_reviewed overclaim & 100% synthetic provenance
 *  - Zero PII leakage (phones, emails, production complaint IDs)
 *  - Zero internal duplicates or leakage against frozen evaluation datasets (14 + 12)
 *  - Full semantic, grounding, multi-turn interleaving, Rule 2A/2B, and quota verification
 */

const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '../data');
const schemaPath = path.join(dataDir, 'datasetSchema.json');
const pilotPath = path.join(dataDir, 'intakePilot50Dataset.json');
const fullPath = path.join(dataDir, 'intake500Dataset.json');
const baseEvalPath = path.join(dataDir, 'intakeTrainingDataset.json');
const indEvalPath = path.join(dataDir, 'intakeIndependentEvalSet.json');

const VALID_DEPARTMENTS = new Set([
  'Road Maintenance Department',
  'Water & Sewerage Board',
  'Electricity & Lighting Department',
  'Solid Waste Management',
  'Traffic & Transport Department',
  'Public Health & Sanitation',
  'Horticulture & Parks',
  'Town Planning & Enforcement',
]);

function tokenize(text) {
  return new Set(
    (text || '')
      .toLowerCase()
      .replace(/[^\w\s\u0B80-\u0BFF]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function jaccardSim(a, b) {
  const sA = tokenize(a);
  const sB = tokenize(b);
  if (sA.size === 0 || sB.size === 0) return 0;
  let inter = 0;
  for (const t of sA) if (sB.has(t)) inter++;
  return inter / new Set([...sA, ...sB]).size;
}

function runSemanticAndGroundingChecks(ex, errors) {
  const turns = ex.conversation_turns || [];
  const citizenTurns = turns.filter((t) => t.sender === 'citizen');
  const citizenText = citizenTurns.map((t) => t.text).join(' ');
  const citizenLower = citizenText.toLowerCase();
  const fields = ex.expected_extracted_fields || {};
  const loc = fields.location || {};
  const summary = ex.expected_structured_summary || {};
  const unknownInfo = ex.expected_unknown_information || [];
  const missingInfo = ex.expected_missing_information || [];
  const contradictions = fields.contradictions_detected || [];

  // 1. Sequential turn_index and alternating citizen/assistant interleaving
  for (let i = 0; i < turns.length; i++) {
    if (turns[i].turn_index !== i + 1) {
      errors.push(`${ex.id}: non-sequential turn_index ${turns[i].turn_index} at position ${i}`);
    }
    if (i > 0 && turns[i].sender === turns[i - 1].sender) {
      errors.push(`${ex.id}: consecutive ${turns[i].sender} turns without interleaving at turn ${turns[i].turn_index}`);
    }
  }
  if (turns.length > 1) {
    if (!turns.some((t) => t.sender === 'citizen') || !turns.some((t) => t.sender === 'assistant')) {
      errors.push(`${ex.id}: multi-turn conversation missing citizen or assistant turn`);
    }
  }

  // 2. Summary alignment
  if (summary.category !== ex.expected_category) {
    errors.push(`${ex.id}: summary.category (${summary.category}) !== expected_category (${ex.expected_category})`);
  }
  if (summary.language !== ex.language) {
    errors.push(`${ex.id}: summary.language (${summary.language}) !== language (${ex.language})`);
  }

  // 3. Invalid or composite location fields
  for (const key of ['area', 'street', 'landmark', 'ward']) {
    const val = loc[key];
    if (typeof val === 'string') {
      if (val.trim().length === 0) {
        errors.push(`${ex.id}: location.${key} must not be empty whitespace`);
      }
      if (/[\/|]/.test(val)) {
        errors.push(`${ex.id}: location.${key} contains composite delimiter ("${val}")`);
      }
    }
  }
  if (loc.area && loc.landmark && loc.area.trim().toLowerCase() === loc.landmark.trim().toLowerCase()) {
    errors.push(`${ex.id}: location.landmark duplicates location.area ("${loc.area}")`);
  }

  // 4. Unsupported area, ward, evidence, and impact inference
  if (loc.area) {
    const areaLower = loc.area.toLowerCase();
    if (!citizenLower.includes(areaLower)) {
      errors.push(`${ex.id}: ungrounded location.area "${loc.area}" not found in citizen turns`);
    }
  }
  if (loc.ward) {
    const wardDigits = (loc.ward.match(/\d+/) || [])[0];
    if (wardDigits && !citizenLower.includes(wardDigits)) {
      errors.push(`${ex.id}: ungrounded location.ward "${loc.ward}" not found in citizen turns`);
    }
  }
  const allAttachments = turns.flatMap((t) => t.attachments || []);
  const suppEv = fields.supporting_evidence || [];
  if (allAttachments.length !== suppEv.length || suppEv.some((s, idx) => s !== allAttachments[idx])) {
    errors.push(`${ex.id}: supporting_evidence must exactly match turn attachments`);
  }
  if (fields.impact) {
    const actorRules = [
      { label: 'pedestrian/walker', imp: /\b(pedestrian|walker|footpath)\b/i, cit: /(pedestrian|walk|footpath|sidewalk|zebra|நடக்க|நடைபாதை|nadakka|walkway|platform)/i },
      { label: 'commuter', imp: /\bcommuter/i, cit: /(commuter|passenger|travel|bus\s*stop|பஸ்\s*ஸ்டாண்ட்|hospital)/i },
      { label: 'resident/residential', imp: /\bresident/i, cit: /(resident|house|home|colony|குடியிருக்க|வீடு|வீட்டு|veettu)/i },
      { label: 'school/children', imp: /\b(school|child|children|kid)/i, cit: /(school|child|children|kid|பள்ளி|குழந்தை|pasanga|student)/i },
      { label: 'elderly', imp: /\belder/i, cit: /(elder|senior|old|முதியவர்)/i },
      { label: 'hospital/ambulance', imp: /\b(hospital|ambulance)/i, cit: /(hospital|ambulance|மருத்துவமனை)/i },
    ];
    for (const rule of actorRules) {
      if (rule.imp.test(fields.impact) && !rule.cit.test(citizenText)) {
        errors.push(`${ex.id}: potentially ungrounded impact entity (${rule.label}) in "${fields.impact}"`);
      }
    }
  }

  // 5. exact_location_known consistency (Rule 2A)
  const hasAnyLoc = Boolean(loc.area || loc.street || loc.landmark || loc.ward);
  const hasLocUncertainty = unknownInfo.some((u) => /exact street|pinpoint|address/i.test(u));
  const hasLocContradiction = contradictions.some((c) => /(?:^|[\s,])(?:location|ward|street|area)\s+(?:and\s+\w+\s+)?conflict/i.test(c));
  const pinpointPattern = /(gate|entrance|terminus|bus\s*stand|depot|station|metro|pillar|bridge|junction|signal|roundabout|subway|temple|hospital|school|market|motor house|quarters|arch|park|college|theatre|post office|police|mandapam|overbridge|flyover|tower|beach road|valluvar kottam|ரயில்\s*நிலையம்|ரவுண்டானா|சிக்னல்|பஸ்\s*ஸ்டாண்ட்|பஸ்\s*டிப்போ|மார்க்கெட்|பள்ளி|கல்லூரி|கோவில்|மருத்துவமனை|பாலம்|மேம்பாலம்)/i;

  if (!hasAnyLoc && loc.exact_location_known !== null) {
    errors.push(`${ex.id}: exact_location_known must be null when all location subfields are null`);
  } else if (hasAnyLoc) {
    if ((hasLocContradiction || hasLocUncertainty) && loc.exact_location_known !== false) {
      errors.push(`${ex.id}: exact_location_known must be false when location is uncertain or contradictory`);
    } else if (!loc.street && !loc.landmark && loc.exact_location_known !== false) {
      errors.push(`${ex.id}: area/ward-only location must have exact_location_known=false`);
    } else if (!hasLocContradiction && !hasLocUncertainty && (loc.street || (loc.landmark && pinpointPattern.test(loc.landmark) && ex.expected_category !== 'Other')) && loc.exact_location_known !== true) {
      errors.push(`${ex.id}: pinpointed street or named structure must have exact_location_known=true`);
    }
  }

  // 6. Corrections & Contradictions consistency
  const needsDialogue =
    ex.scenario_type === 'citizen_correction' ||
    ex.scenario_type === 'contradictory_details' ||
    fields.correction_applied === true ||
    contradictions.length > 0;
  if (needsDialogue) {
    const hasInterleavedAssistant = turns.some(
      (t, idx) => t.sender === 'assistant' && idx > 0 && idx < turns.length - 1
    );
    if (!hasInterleavedAssistant) {
      errors.push(`${ex.id}: correction/contradiction dialogue missing interleaved assistant turn`);
    }
  }
  if (ex.scenario_type === 'citizen_correction' && fields.correction_applied !== true) {
    errors.push(`${ex.id}: citizen_correction must set correction_applied=true`);
  }
  if (contradictions.length > 0 && (summary.requires_clarification !== true || summary.complaint_ready !== false || ex.expected_next_question_intent !== 'clarify_contradiction')) {
    errors.push(`${ex.id}: unresolved contradiction requires requires_clarification=true, complaint_ready=false, clarify_contradiction`);
  }

  // 7. Unconfirmed category assumptions in assistant questions
  const categoryMarkers = [
    { name: 'Streetlight', asst: /\bstreetlight\b|\blamp\s*post\b|\bதெருவிளக்கு\b/i, cit: /(streetlight|street\s*light|streat\s*lite|lamp|bulb|eriyala|velicham|theruvilakku|theru\s*vilakku|தெருவிளக்கு|மின்விளக்கு|எரியவில்லை|விளக்கு)/i },
    { name: 'Pothole', asst: /\bpothole\b|\bcrater\b|\bபள்ளம்\b/i, cit: /(pothole|crater|kuzhi|kulzhi|pallam|பள்ளம்|குழி|குண்டும்)/i },
    { name: 'Drainage', asst: /\bdrainage\b|\bsewage\b|\bசாக்கடை\b/i, cit: /(drain|drainage|sewage|saakadai|manhole|sewer|stormwater|stagnat|சாக்கடை|கழிவுநீர்)/i },
    { name: 'Garbage', asst: /\bgarbage\b|\btrash\b|\bகுப்பை\b/i, cit: /(garbage|waste|rubbish|trash|kuppai|kupaai|குப்பை)/i },
  ];
  for (let i = 0; i < turns.length; i++) {
    if (turns[i].sender !== 'assistant') continue;
    const priorCitizen = turns.slice(0, i).filter((t) => t.sender === 'citizen').map((t) => t.text).join(' ');
    const asstText = turns[i].text;
    const isDisambiguatingChoice = /\b(or|illa|such as|e\.g\.)\b|அல்லது|என்ன குறிப்பிட்ட|\([^)]*,[^)]*\)/i.test(asstText);
    for (const cm of categoryMarkers) {
      if (cm.asst.test(asstText) && !cm.cit.test(priorCitizen) && !isDisambiguatingChoice) {
        errors.push(`${ex.id}: assistant turn ${turns[i].turn_index} presupposes unconfirmed "${cm.name}"`);
      }
    }
  }

  // 8. Multi-issue completeness, valid department names, and coupled consistency
  const multi = fields.multiple_issues || [];
  for (const m of multi) {
    if (!VALID_DEPARTMENTS.has(m.suggestedDepartment)) {
      errors.push(`${ex.id}: invalid suggestedDepartment "${m.suggestedDepartment}"`);
    }
  }
  if (multi.length >= 2 && summary.multiple_issues_detected !== true) {
    errors.push(`${ex.id}: multiple_issues >= 2 must set summary.multiple_issues_detected=true`);
  }
  if (multi.length < 2 && summary.multiple_issues_detected === true) {
    errors.push(`${ex.id}: summary.multiple_issues_detected=true requires multiple_issues >= 2`);
  }
  if (ex.scenario_type === 'coupled_multi_department' && ex.expected_category === null) {
    errors.push(`${ex.id}: coupled_multi_department must have a non-null primary category`);
  }

  // 9. Unknown vs missing information consistency
  const overlap = unknownInfo.filter((u) => missingInfo.includes(u));
  if (overlap.length > 0) {
    errors.push(`${ex.id}: overlap between expected_unknown_information and expected_missing_information (${overlap.join(', ')})`);
  }
  if (unknownInfo.length > 0) {
    const hasUncertaintyCue = /(don't know|do not know|no idea|not sure|unsure|cannot tell|can't tell|cannot say|can't say|did not catch|didn't catch|couldn't see|could not see|no clue|theriyala|theriyadhu|theriyathu|epponu|reason theriyala|தெரியாது|தெரியல|தெரியவில்லை|புரியல|நினைவில்லை|நினைவில்\s*இல்லை|கவனிக்கவில்லை)/i.test(citizenText);
    if (!hasUncertaintyCue) {
      errors.push(`${ex.id}: expected_unknown_information populated without explicit uncertainty phrase in citizen turns`);
    }
  }
  if ((missingInfo.length > 0 || contradictions.length > 0 || ex.expected_category === null) && summary.complaint_ready !== false) {
    errors.push(`${ex.id}: complaint_ready must be false when missing info, contradictions, or non-complaint exist`);
  }

  // 10. Language classification consistency (Rule 2B)
  const hasTamilUnicode = /[\u0B80-\u0BFF]/.test(citizenText);
  if ((ex.language === 'English' || ex.language === 'Tanglish') && hasTamilUnicode) {
    errors.push(`${ex.id}: language="${ex.language}" contains unexpected Tamil Unicode script`);
  }
  if (ex.language === 'Tamil' && !hasTamilUnicode) {
    errors.push(`${ex.id}: language="Tamil" missing Tamil Unicode script`);
  }
  if (ex.language === 'Tanglish' && /(industrial estate side|last one month|morning walkers|past \d+ days|since \d+ days|\belders\b)/i.test(citizenText)) {
    errors.push(`${ex.id}: language="Tanglish" contains multi-word English phrases exceeding Tanglish boundary`);
  }
}

function validateDatasetFile(targetPath, expectedCount, options = {}) {
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  const dataset = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
  const baseEval = JSON.parse(fs.readFileSync(baseEvalPath, 'utf8'));
  const indEval = JSON.parse(fs.readFileSync(indEvalPath, 'utf8'));

  const itemProps = schema.properties.examples.items.properties;
  const requiredTop = schema.properties.examples.items.required;

  const allowedLangs = new Set(itemProps.language.enum);
  const allowedCats = new Set(itemProps.expected_category.enum);
  const allowedDiffs = new Set(itemProps.difficulty.enum);
  const allowedScenarios = new Set(itemProps.scenario_type.enum);
  const allowedIntents = new Set(itemProps.expected_next_question_intent.enum);

  const errors = [];
  const seenIds = new Set();

  const evalTexts = [
    ...baseEval.examples.map((e) => ({ id: e.id, text: e.citizen_message })),
    ...indEval.examples.map((e) => ({ id: e.id, text: e.turns.map((t) => t.citizen_message).join(' ') })),
  ];

  const piiPhoneRegex = /(?:\+91[\s-]?)?[6-9]\d{9}\b/;
  const piiEmailRegex = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}\b/i;
  const prodIdRegex = /\bCMP-\d{4}-\d+\b/;

  const stats = {
    file: path.basename(targetPath),
    total: dataset.examples.length,
    schemaValidCount: 0,
    semanticValidCount: 0,
    syntheticMarkedCount: 0,
    unreviewedMarkedCount: 0,
    piiCleanCount: 0,
    languages: {},
    categories: {},
    difficulties: {},
    scenarios: {},
    intents: {},
    splits: {},
    multiTurnCount: 0,
    singleTurnCount: 0,
    missingFieldExamplesCount: 0,
    unknownFieldExamplesCount: 0,
    contradictionCount: 0,
    correctionCount: 0,
    multiIssueCount: 0,
    coupledCount: 0,
    evidenceAttachedCount: 0,
    evidenceByLang: {},
    voiceModalityCount: 0,
    voiceByLang: {},
    maxInternalSim: 0,
    maxEvalSim: 0,
  };

  if (options.pilotPreserveExamples) {
    const pilotEx = options.pilotPreserveExamples;
    for (let i = 0; i < pilotEx.length; i++) {
      if (JSON.stringify(dataset.examples[i]) !== JSON.stringify(pilotEx[i])) {
        errors.push(`Pilot preservation mismatch at index ${i} (${pilotEx[i].id})`);
      }
    }
  }

  const normalizedCombinedTexts = [];
  const topInternalPairs = [];
  const topEvalPairs = [];

  for (const ex of dataset.examples) {
    let itemValid = true;
    for (const key of requiredTop) {
      if (ex[key] === undefined) {
        errors.push(`${ex.id || 'UNKNOWN'}: missing required key "${key}"`);
        itemValid = false;
      }
    }

    if (seenIds.has(ex.id)) {
      errors.push(`${ex.id}: duplicate ID`);
      itemValid = false;
    }
    seenIds.add(ex.id);

    if (ex.source !== 'synthetic') {
      errors.push(`${ex.id}: source must be "synthetic"`);
      itemValid = false;
    } else {
      stats.syntheticMarkedCount++;
    }

    if (ex.human_reviewed !== false) {
      errors.push(`${ex.id}: human_reviewed must be false`);
      itemValid = false;
    } else {
      stats.unreviewedMarkedCount++;
    }

    if (!allowedLangs.has(ex.language)) { errors.push(`${ex.id}: invalid language "${ex.language}"`); itemValid = false; }
    if (!allowedCats.has(ex.expected_category)) { errors.push(`${ex.id}: invalid category "${ex.expected_category}"`); itemValid = false; }
    if (!allowedDiffs.has(ex.difficulty)) { errors.push(`${ex.id}: invalid difficulty "${ex.difficulty}"`); itemValid = false; }
    if (!allowedScenarios.has(ex.scenario_type)) { errors.push(`${ex.id}: invalid scenario_type "${ex.scenario_type}"`); itemValid = false; }
    if (!allowedIntents.has(ex.expected_next_question_intent)) { errors.push(`${ex.id}: invalid intent "${ex.expected_next_question_intent}"`); itemValid = false; }

    if (!Array.isArray(ex.conversation_turns) || ex.conversation_turns.length === 0) {
      errors.push(`${ex.id}: conversation_turns must be non-empty array`);
      itemValid = false;
    }

    const citizenTextCombined = (ex.conversation_turns || [])
      .filter((t) => t.sender === 'citizen')
      .map((t) => t.text)
      .join(' ');

    if (piiPhoneRegex.test(citizenTextCombined) || piiEmailRegex.test(citizenTextCombined) || prodIdRegex.test(citizenTextCombined)) {
      errors.push(`${ex.id}: potential PII or production complaint ID detected`);
    } else {
      stats.piiCleanCount++;
    }

    const errsBeforeSemantic = errors.length;
    runSemanticAndGroundingChecks(ex, errors);
    const semanticOk = errors.length === errsBeforeSemantic;

    const normStr = citizenTextCombined.toLowerCase().trim();
    for (const prev of normalizedCombinedTexts) {
      const sim = jaccardSim(normStr, prev.text);
      if (sim > stats.maxInternalSim) stats.maxInternalSim = Number(sim.toFixed(3));
      if (sim >= 0.45) topInternalPairs.push({ a: prev.id, b: ex.id, sim: Number(sim.toFixed(3)) });
      if (normStr === prev.text || sim >= 0.70) {
        errors.push(`${ex.id}: near/exact duplicate with ${prev.id} (sim=${sim.toFixed(2)})`);
      }
    }
    normalizedCombinedTexts.push({ id: ex.id, text: normStr });

    for (const ev of evalTexts) {
      const sim = jaccardSim(normStr, ev.text);
      if (sim > stats.maxEvalSim) stats.maxEvalSim = Number(sim.toFixed(3));
      if (sim >= 0.23) topEvalPairs.push({ p: ex.id, e: ev.id, sim: Number(sim.toFixed(3)) });
      if (normStr === ev.text.toLowerCase().trim() || sim >= 0.65) {
        errors.push(`${ex.id}: potential eval leakage overlap with ${ev.id} (sim=${sim.toFixed(2)})`);
      }
    }

    if (itemValid) stats.schemaValidCount++;
    if (semanticOk) stats.semanticValidCount++;

    stats.languages[ex.language] = (stats.languages[ex.language] || 0) + 1;
    const catKey = ex.expected_category === null ? 'null (Non-Complaint)' : ex.expected_category;
    stats.categories[catKey] = (stats.categories[catKey] || 0) + 1;
    stats.difficulties[ex.difficulty] = (stats.difficulties[ex.difficulty] || 0) + 1;
    stats.scenarios[ex.scenario_type] = (stats.scenarios[ex.scenario_type] || 0) + 1;
    stats.intents[ex.expected_next_question_intent] = (stats.intents[ex.expected_next_question_intent] || 0) + 1;
    stats.splits[ex.split] = (stats.splits[ex.split] || 0) + 1;

    if (ex.conversation_turns.length > 1) stats.multiTurnCount++;
    else stats.singleTurnCount++;
    if (ex.expected_missing_information.length > 0) stats.missingFieldExamplesCount++;
    if (ex.expected_unknown_information.length > 0) stats.unknownFieldExamplesCount++;
    if ((ex.expected_extracted_fields.contradictions_detected || []).length > 0) stats.contradictionCount++;
    if (ex.expected_extracted_fields.correction_applied === true) stats.correctionCount++;
    if ((ex.expected_extracted_fields.multiple_issues || []).length >= 2) stats.multiIssueCount++;
    if (ex.scenario_type === 'coupled_multi_department') stats.coupledCount++;
    if ((ex.expected_extracted_fields.supporting_evidence || []).length > 0) {
      stats.evidenceAttachedCount++;
      stats.evidenceByLang[ex.language] = (stats.evidenceByLang[ex.language] || 0) + 1;
    }
    if (ex.conversation_turns.some((t) => t.input_modality === 'voice')) {
      stats.voiceModalityCount++;
      stats.voiceByLang[ex.language] = (stats.voiceByLang[ex.language] || 0) + 1;
    }
  }

  if (dataset.examples.length !== expectedCount) {
    errors.push(`Expected ${expectedCount} examples, got ${dataset.examples.length}`);
  }
  if (baseEval.examples.length !== 14 || indEval.examples.length !== 12) {
    errors.push(`Frozen evaluation dataset counts mutated (base=${baseEval.examples.length}, ind=${indEval.examples.length})`);
  }

  // Quota assertions when validating full 500 dataset
  if (expectedCount === 500) {
    for (const l of ['English', 'Tamil', 'Tanglish', 'Tamil-English (Code-Mixed)']) {
      if (stats.languages[l] !== 125) errors.push(`Quota error: language ${l}=${stats.languages[l]} (expected 125)`);
      if ((stats.voiceByLang[l] || 0) < 10) errors.push(`Quota error: voice ${l}=${stats.voiceByLang[l] || 0} (expected >= 10)`);
    }
    if (stats.difficulties.easy !== 100 || stats.difficulties.medium !== 225 || stats.difficulties.hard !== 175) {
      errors.push(`Quota error: difficulty=${JSON.stringify(stats.difficulties)} (expected 100/225/175)`);
    }
    if (stats.multiTurnCount !== 275 || stats.singleTurnCount !== 225) {
      errors.push(`Quota error: multi=${stats.multiTurnCount}, single=${stats.singleTurnCount} (expected 275/225)`);
    }
    if (stats.missingFieldExamplesCount < 100) errors.push(`Quota error: missing=${stats.missingFieldExamplesCount} (< 100)`);
    if (stats.unknownFieldExamplesCount < 75) errors.push(`Quota error: unknown=${stats.unknownFieldExamplesCount} (< 75)`);
    if (stats.correctionCount < 45) errors.push(`Quota error: correction=${stats.correctionCount} (< 45)`);
    if (stats.contradictionCount < 35) errors.push(`Quota error: contradiction=${stats.contradictionCount} (< 35)`);
    if (stats.multiIssueCount < 45) errors.push(`Quota error: multiIssue=${stats.multiIssueCount} (< 45)`);
    if (stats.coupledCount < 25) errors.push(`Quota error: coupled=${stats.coupledCount} (< 25)`);
    if (stats.voiceModalityCount < 40) errors.push(`Quota error: voice=${stats.voiceModalityCount} (< 40)`);
    if (stats.evidenceAttachedCount < 35) errors.push(`Quota error: evidence=${stats.evidenceAttachedCount} (< 35)`);
    if (!stats.evidenceByLang.Tamil || !stats.evidenceByLang['Tamil-English (Code-Mixed)']) {
      errors.push(`Quota error: evidence must include Tamil and Code-Mixed examples`);
    }
    for (const c of ['Water Supply', 'Drainage', 'Pothole', 'Air & Noise', 'Streetlight', 'Garbage', 'Tree Fall', 'Stray Animals', 'Illegal Construction', 'Traffic']) {
      if ((stats.categories[c] || 0) < 40) errors.push(`Category quota warning: ${c}=${stats.categories[c] || 0} (< 40)`);
    }
  }

  topInternalPairs.sort((x, y) => y.sim - x.sim);
  topEvalPairs.sort((x, y) => y.sim - x.sim);

  console.log('=======================================================================');
  console.log(`📋 DATASET VALIDATION REPORT (${stats.file} — ${stats.total} EXAMPLES)`);
  console.log('=======================================================================');
  console.log(`Total Examples:         ${stats.total} (Declared: ${dataset.totalExamples})`);
  console.log(`Frozen Eval Counts:     Base=${baseEval.examples.length}, Independent=${indEval.examples.length} (Unchanged)`);
  console.log(`Schema Valid:           ${stats.schemaValidCount}/${stats.total}`);
  console.log(`Semantic/Grounding OK:  ${stats.semanticValidCount}/${stats.total}`);
  console.log(`Marked Synthetic:       ${stats.syntheticMarkedCount}/${stats.total}`);
  console.log(`Human Review Flag False:${stats.unreviewedMarkedCount}/${stats.total}`);
  console.log(`PII / Prod-ID Clean:    ${stats.piiCleanCount}/${stats.total}`);
  console.log(`Max Internal Overlap:   ${stats.maxInternalSim}`);
  console.log(`Max Eval Set Overlap:   ${stats.maxEvalSim}`);
  console.log(`Top Internal Pairs:     ${JSON.stringify(topInternalPairs.slice(0, 5))}`);
  console.log(`Top Eval Pairs:         ${JSON.stringify(topEvalPairs.slice(0, 5))}`);
  console.log(`Validation Errors:      ${errors.length}`);
  if (errors.length > 0) {
    errors.forEach((e) => console.log('  ❌', e));
  }
  console.log('\nDistribution Statistics:');
  console.log(JSON.stringify(stats, null, 2));

  return errors.length === 0;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const pilotData = JSON.parse(fs.readFileSync(pilotPath, 'utf8'));
  let ok = validateDatasetFile(pilotPath, 50);

  if (!args.has('--pilot') && fs.existsSync(fullPath)) {
    const fullOk = validateDatasetFile(fullPath, 500, { pilotPreserveExamples: pilotData.examples });
    ok = ok && fullOk;
  }

  if (!ok) {
    process.exitCode = 1;
  }
}

main();
