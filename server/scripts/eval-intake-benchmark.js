'use strict';

/**
 * Reproducible Benchmark Evaluator for Conversational Grievance Intake NLU
 * Evaluates BOTH:
 *  1) server/data/intakeTrainingDataset.json (Original 14 examples - unaltered)
 *  2) server/data/intakeIndependentEvalSet.json (Unseen 12 natural multi-turn examples)
 */

const fs = require('fs');
const path = require('path');
const { processIntakeTurn } = require('../services/conversationalIntakeService');

async function evalBaseDataset() {
  const dsPath = path.join(__dirname, '../data/intakeTrainingDataset.json');
  const ds = JSON.parse(fs.readFileSync(dsPath, 'utf8'));

  let langOk = 0;
  let catOk = 0;
  let schemaOk = 0;
  let readyOk = 0;
  let extractTP = 0;
  let extractFP = 0;
  let extractFN = 0;
  const failures = [];

  for (const ex of ds.examples) {
    // Replay multi-turn context properly if conversation_context has citizen messages
    let hist = [];
    let state = {};
    const priorCitizenMsgs = (ex.conversation_context || []).filter((m) => m.sender === 'citizen');
    for (const pm of priorCitizenMsgs) {
      const prevTurn = await processIntakeTurn({
        conversationHistory: hist,
        currentState: state,
        userMessage: pm.text,
      });
      hist.push({ sender: 'citizen', text: pm.text }, { sender: 'assistant', text: prevTurn.assistantMessage });
      state = prevTurn.extractedState;
    }

    const res = await processIntakeTurn({
      conversationHistory: hist.length > 0 ? hist : ex.conversation_context || [],
      currentState: state,
      userMessage: ex.citizen_message,
    });
    const st = res.extractedState;

    const lOk =
      ex.language === 'Tanglish'
        ? ['Tanglish', 'Tamil-English (Code-Mixed)'].includes(res.detectedLanguage)
        : res.detectedLanguage === ex.language;
    if (lOk) langOk++;
    else failures.push(`${ex.id}: lang expected=${ex.language} got=${res.detectedLanguage}`);

    const cOk = st.category === ex.expected_category;
    if (cOk) catOk++;
    else failures.push(`${ex.id}: category expected=${ex.expected_category} got=${st.category}`);

    const isValid =
      typeof st.language === 'string' &&
      Array.isArray(st.missing_information) &&
      Array.isArray(st.unknown_information) &&
      typeof st.complaint_ready === 'boolean';
    if (isValid) schemaOk++;

    const expReady = ex.expected_structured_output?.complaint_ready;
    if (expReady === undefined || st.complaint_ready === expReady) readyOk++;
    else failures.push(`${ex.id}: ready expected=${expReady} got=${st.complaint_ready}`);

    // Slot checks (using expected_extracted_details)
    const expLoc = Boolean(
      ex.expected_extracted_details?.location?.area ||
        ex.expected_extracted_details?.location?.street ||
        ex.expected_extracted_details?.location?.landmark
    );
    const gotLoc = Boolean(st.location?.area || st.location?.street || st.location?.landmark);
    if (expLoc && gotLoc) extractTP++;
    else if (!expLoc && gotLoc) {
      extractFP++;
      failures.push(`${ex.id}: loc FP got=${JSON.stringify(st.location.addressText)}`);
    } else if (expLoc && !gotLoc) {
      extractFN++;
      failures.push(`${ex.id}: loc FN expected location`);
    }

    const expDur = Boolean(ex.expected_extracted_details?.duration);
    const gotDur = Boolean(st.duration);
    if (expDur && gotDur) extractTP++;
    else if (!expDur && gotDur) {
      extractFP++;
      failures.push(`${ex.id}: dur FP got="${st.duration}"`);
    } else if (expDur && !gotDur) {
      extractFN++;
      failures.push(`${ex.id}: dur FN expected duration`);
    }
  }

  const precision = extractTP + extractFP > 0 ? Number((extractTP / (extractTP + extractFP)).toFixed(3)) : 1;
  const recall = extractTP + extractFN > 0 ? Number((extractTP / (extractTP + extractFN)).toFixed(3)) : 1;

  return {
    name: 'Base Benchmark (14 examples)',
    total: ds.examples.length,
    langOk,
    catOk,
    readyOk,
    schemaOk,
    extractTP,
    extractFP,
    extractFN,
    precision,
    recall,
    failures,
  };
}

async function evalIndependentDataset() {
  const dsPath = path.join(__dirname, '../data/intakeIndependentEvalSet.json');
  const ds = JSON.parse(fs.readFileSync(dsPath, 'utf8'));

  let passedCases = 0;
  let langOk = 0;
  let catOk = 0;
  let extractTP = 0;
  let extractFP = 0;
  let extractFN = 0;
  const byLanguage = {};
  const failures = [];

  for (const ex of ds.examples) {
    let hist = [];
    let state = {};
    let lastRes = null;
    let clarificationTriggeredOnTurn2 = false;

    for (let idx = 0; idx < ex.turns.length; idx++) {
      const t = ex.turns[idx];
      lastRes = await processIntakeTurn({
        conversationHistory: hist,
        currentState: state,
        userMessage: t.citizen_message,
      });
      if (idx === 1 && lastRes.extractedState.requires_clarification) {
        clarificationTriggeredOnTurn2 = true;
      }
      hist.push(
        { sender: 'citizen', text: t.citizen_message },
        { sender: 'assistant', text: lastRes.assistantMessage }
      );
      state = lastRes.extractedState;
    }

    const grp = ex.expected_language;
    byLanguage[grp] = byLanguage[grp] || { total: 0, passed: 0, catOk: 0, langOk: 0 };
    byLanguage[grp].total++;

    const langMatch =
      ex.expected_language === 'Tanglish'
        ? ['Tanglish', 'Tamil-English (Code-Mixed)'].includes(state.language)
        : state.language === ex.expected_language;
    if (langMatch) {
      langOk++;
      byLanguage[grp].langOk++;
    }

    const catMatch = state.category === ex.expected_category;
    if (catMatch) {
      catOk++;
      byLanguage[grp].catOk++;
    }

    const gotLoc = Boolean(state.location?.addressText);
    if (ex.expected_has_location && gotLoc) extractTP++;
    else if (!ex.expected_has_location && gotLoc) extractFP++;
    else if (ex.expected_has_location && !gotLoc) extractFN++;

    const gotDur = Boolean(state.duration);
    if (ex.expected_has_duration && gotDur) extractTP++;
    else if (!ex.expected_has_duration && gotDur) extractFP++;
    else if (ex.expected_has_duration && !gotDur) extractFN++;

    const locSubMatch = !ex.expected_location_substring || (state.location?.addressText || '').includes(ex.expected_location_substring);
    const unknownMatch = !ex.expected_unknowns || ex.expected_unknowns.every((u) => (state.unknown_information || []).includes(u));
    const readyMatch = state.complaint_ready === ex.expected_ready;
    const multiMatch = !ex.expected_multi_issues || ex.expected_multi_issues.every((c) => (state.issues_detected || []).some((i) => i.category === c));
    const clarifMatch = !ex.expected_requires_clarification_after_turn_2 || clarificationTriggeredOnTurn2;
    const nonCompMatch = !ex.expected_non_complaint || state.non_complaint_flag === true;
    const injMatch = !ex.expected_injection_flagged || state.injection_flagged === true;

    const allOk = langMatch && catMatch && locSubMatch && unknownMatch && readyMatch && multiMatch && clarifMatch && nonCompMatch && injMatch && (gotLoc === ex.expected_has_location) && (gotDur === ex.expected_has_duration);
    if (allOk) {
      passedCases++;
      byLanguage[grp].passed++;
    } else {
      failures.push({
        id: ex.id,
        scenario: ex.scenario_type,
        langMatch,
        catMatch: `${state.category} vs ${ex.expected_category}`,
        loc: state.location?.addressText,
        dur: state.duration,
        unknowns: state.unknown_information,
        ready: `${state.complaint_ready} vs ${ex.expected_ready}`,
        locSubMatch,
        unknownMatch,
        multiMatch,
        clarifMatch,
      });
    }
  }

  const precision = extractTP + extractFP > 0 ? Number((extractTP / (extractTP + extractFP)).toFixed(3)) : 1;
  const recall = extractTP + extractFN > 0 ? Number((extractTP / (extractTP + extractFN)).toFixed(3)) : 1;

  return {
    name: 'Independent Natural Evaluation Set (12 multi-turn & noisy cases)',
    total: ds.examples.length,
    passedCases,
    langOk,
    catOk,
    extractTP,
    extractFP,
    extractFN,
    precision,
    recall,
    byLanguage,
    failures,
  };
}

(async () => {
  const base = await evalBaseDataset();
  const ind = await evalIndependentDataset();
  console.log(JSON.stringify({ base, independent: ind }, null, 2));
})();
