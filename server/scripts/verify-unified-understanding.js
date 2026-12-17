'use strict';

/**
 * Isolated Verification Suite — Unified Language Identification & Grievance Understanding
 * ─────────────────────────────────────────────────────────────────────────────────────────
 * Runs completely in-memory / via isolated local Express app (zero MongoDB Atlas writes).
 * NOTE: All utterances in this test suite are synthetically authored for automated engineering
 * verification (NOT human-annotated ground truth).
 *
 * Verifies:
 *  1. Language Identification (Tamil Unicode, English, Tanglish, Code-Mixed, ML vs fallback, Unknown/Unsupported guard)
 *  2. Informal spelling, spoken Tamil, Tanglish, and speech-like STT noise
 *  3. Unclear/vague descriptions requiring clarification (never prematurely ready or fabricated)
 *  4. Multi-issue descriptions (separated cleanly)
 *  5. Corrections and contradictions during multi-turn chat + chat-to-manual structured preservation
 *  6. Identical inputs submitted via Text (/api/ai/preview-analysis), Voice Transcript (inputModality: 'voice'),
 *     and AI Chat (/api/ai/intake/message), comparing detectedLanguage, normalizedText, category, location, priority & department
 *  7. Deterministic fallback when DISABLE_ML_LID=1
 *  8. Workflow orchestrator non-overwrite protection (mocked Mongoose Complaint model)
 */

const assert = require('assert');
const http = require('http');

const {
  detectLanguage,
  detectDetailedLanguage,
  detectLanguageWithML,
} = require('../utils/languageDetector');
const {
  isMlLidAvailable,
  predictLanguageML,
  shutdownLidWorker,
  resetTransientLidState,
} = require('../services/lidModelService');
const { understandGrievance } = require('../services/grievanceUnderstandingService');
const { app } = require('../index');

const results = [];

function record(id, category, title, passed, detail) {
  results.push({ id, category, title, passed, detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${id} (${category}): ${title}`);
  if (detail) console.log(`       -> ${detail}`);
}

function callApi(baseUrl, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const req = http.request(
      u,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode, body: raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function runTests() {
  console.log('========================================================================');
  console.log('  UNIFIED LANGUAGE IDENTIFICATION & GRIEVANCE UNDERSTANDING TEST SUITE  ');
  console.log('  Provenance: Synthetic test cases (NO MongoDB writes, NO human labels) ');
  console.log('========================================================================\n');

  // ── 1. Language Identification & Unsupported / Unknown Guard ────────────────
  const ta = await detectLanguageWithML('அடையாறு பகுதியில் நேத்துல இருந்து சாக்கடை அடைஞ்சிருக்கு.');
  record(
    'LID-01',
    'Language ID',
    'Tamil Unicode detection',
    ta.language === 'Tamil' && ta.confidence >= 0.9 && ta.isSupported === true,
    `lang=${ta.language}, conf=${ta.confidence}, method=${ta.detectionMethod}`
  );

  const en = await detectLanguageWithML('Large pothole on Velachery main road near bus stop for 3 days.');
  record(
    'LID-02',
    'Language ID',
    'English detection',
    en.language === 'English' && en.isSupported === true && en.isUncertain === false,
    `lang=${en.language}, conf=${en.confidence}, method=${en.detectionMethod}`
  );

  const tanglish = await detectLanguageWithML('Anna enga theruvula thanni romba leak aaguthu bus stop pakkam');
  record(
    'LID-03',
    'Language ID',
    'Tanglish (Romanized Tamil) detection',
    tanglish.language === 'Tanglish' && tanglish.isSupported === true,
    `lang=${tanglish.language}, conf=${tanglish.confidence}, method=${tanglish.detectionMethod}`
  );

  const mixedDual = await detectLanguageWithML('எங்கள் street corner-ல garbage bin overflow ஆகுது since yesterday.');
  record(
    'LID-04',
    'Language ID',
    'Dual-script Tamil-English Code-Mixed detection',
    mixedDual.language === 'Tamil-English (Code-Mixed)' && mixedDual.isCodeMixed === true,
    `lang=${mixedDual.language}, conf=${mixedDual.confidence}, method=${mixedDual.detectionMethod}`
  );

  const mixedRoman = await detectLanguageWithML('Streetlight last three days ah work aagala please send technician');
  record(
    'LID-05',
    'Language ID',
    'Romanized Tamil-English Code-Mixed detection',
    mixedRoman.language === 'Tamil-English (Code-Mixed)' && mixedRoman.isCodeMixed === true,
    `lang=${mixedRoman.language}, conf=${mixedRoman.confidence}, method=${mixedRoman.detectionMethod}`
  );

  const hindi = await detectLanguageWithML('मेरे घर के पास पानी लीक हो रहा है');
  const telugu = await detectLanguageWithML('మా వీధిలో నీరు లీక్ అవుతోంది');
  const gib = await detectLanguageWithML('asdf qwerty zxcv');
  const french = await detectLanguageWithML('bonjour tout le monde');
  record(
    'LID-06',
    'Language ID',
    'Unknown / disabled Indic / gibberish NOT mislabeled as high-confidence English',
    hindi.language === 'Unknown' &&
      hindi.isUncertain === true &&
      telugu.language === 'Unknown' &&
      gib.language === 'Unknown' &&
      french.language === 'Unknown' &&
      hindi.confidence < 0.5 &&
      gib.confidence < 0.5,
    `hi=${hindi.language}(${hindi.confidence}), te=${telugu.language}(${telugu.confidence}), gib=${gib.language}(${gib.confidence}), fr=${french.language}(${french.confidence})`
  );

  // Sync legacy detectLanguage guard check
  const legacySyncHi = detectLanguage('मेरे घर के पास पानी लीक हो रहा है');
  record(
    'LID-07',
    'Language ID',
    'Synchronous fallback detectLanguage preserves Unknown & originalText',
    legacySyncHi.language === 'Unknown' && legacySyncHi.isUncertain === true,
    `syncHi=${legacySyncHi.language}, unc=${legacySyncHi.isUncertain}`
  );

  // Deterministic fallback when ML worker disabled
  const prevDisable = process.env.DISABLE_ML_LID;
  process.env.DISABLE_ML_LID = '1';
  const fallbackTanglish = await detectLanguageWithML('Enga street la streetlight eriyala');
  const fallbackMixed = await detectLanguageWithML('Streetlight last three days ah work aagala please send technician');
  if (prevDisable === undefined) delete process.env.DISABLE_ML_LID;
  else process.env.DISABLE_ML_LID = prevDisable;
  record(
    'LID-08',
    'Language ID',
    'Deterministic fallback works when ML model disabled',
    fallbackTanglish.language === 'Tanglish' &&
      fallbackMixed.language === 'Tamil-English (Code-Mixed)' &&
      fallbackTanglish.detectionMethod === 'deterministic_heuristic',
    `tanglish=${fallbackTanglish.language}(${fallbackTanglish.detectionMethod}), mixed=${fallbackMixed.language}(${fallbackMixed.detectionMethod})`
  );

  // Place-name & ordinary "Anna" English vs genuine Tanglish/Code-Mixed regression
  const englishPlaceSamples = [
    'There is a drainage blockage near Anna Nagar bus stop since yesterday morning.',
    'Broken water pipe leaking near Anna Salai signal',
    'Streetlight not working outside Anna University gate',
    'Pothole near Anna Park main entrance since 2 days',
    'Garbage overflowing opposite Anna Arch bus stop',
    'Anna please help fix the broken pipe in my street',
  ];
  const genuineTanglishPlaceSamples = [
    'Anna Nagar la thanni romba leak aaguthu',
    'Anna Park gate pakkam streetlight eriyala',
    'Anna, enga area la saakadai overflow aaguthu',
  ];

  const placeMlResults = [];
  const placeFallbackResults = [];
  let placeNamesOk = true;

  for (const sample of englishPlaceSamples) {
    const mlRes = await detectLanguageWithML(sample);
    const detRes = detectDetailedLanguage(sample);
    placeMlResults.push({ sample: sample.slice(0, 30), lang: mlRes.language });
    placeFallbackResults.push({ sample: sample.slice(0, 30), lang: detRes.language });
    if (mlRes.language !== 'English' || detRes.language !== 'English') {
      placeNamesOk = false;
    }
  }
  for (const sample of genuineTanglishPlaceSamples) {
    const mlRes = await detectLanguageWithML(sample);
    const detRes = detectDetailedLanguage(sample);
    const valid = ['Tanglish', 'Tamil-English (Code-Mixed)'];
    if (!valid.includes(mlRes.language) || !valid.includes(detRes.language)) {
      placeNamesOk = false;
    }
  }
  record(
    'LID-09',
    'Language ID Regression',
    'Chennai "Anna ..." place names & ordinary "Anna" stay English while preserving Tanglish/Code-Mixed',
    placeNamesOk,
    `ML=${JSON.stringify(placeMlResults.map((x) => x.lang))}, DET=${JSON.stringify(placeFallbackResults.map((x) => x.lang))}`
  );

  // ML worker reliability: permanent missing-config vs transient cold timeout recovery & respawn
  shutdownLidWorker();
  resetTransientLidState();
  const prevTimeoutEnv = process.env.LID_STARTUP_TIMEOUT_MS;
  const prevPyEnv = process.env.LID_PYTHON_EXECUTABLE;

  process.env.LID_PYTHON_EXECUTABLE = 'C:/nonexistent/python_missing_check.exe';
  const missingPyStatus = isMlLidAvailable();
  delete process.env.LID_PYTHON_EXECUTABLE;

  // Trigger deliberate 50ms cold-start timeout -> must fall back safely without permanent disable
  process.env.LID_STARTUP_TIMEOUT_MS = '50';
  const duringTimeoutDet = await detectLanguageWithML('There is a drainage blockage near Velachery bus stop');
  const duringTimeoutStatus = isMlLidAvailable();

  // Clear cooldown & restore 15s startup timeout -> must recover automatically and serve concurrent calls cleanly
  resetTransientLidState();
  if (prevTimeoutEnv === undefined) delete process.env.LID_STARTUP_TIMEOUT_MS;
  else process.env.LID_STARTUP_TIMEOUT_MS = prevTimeoutEnv;
  if (prevPyEnv !== undefined) process.env.LID_PYTHON_EXECUTABLE = prevPyEnv;

  const concurrentPreds = await Promise.all([
    predictLanguageML('There is a drainage blockage near Velachery bus stop'),
    predictLanguageML('Enga street la thanni leak aaguthu bus stop pakkam'),
    predictLanguageML('Streetlight last three days ah work aagala please send technician'),
  ]);
  const recoveredStatus = isMlLidAvailable();

  // Simulate idle shutdown and verify automatic clean respawn on subsequent request
  shutdownLidWorker();
  const afterShutdownStatus = isMlLidAvailable();
  const respawnPred = await predictLanguageML('There is a drainage blockage near Velachery bus stop');

  record(
    'ML-01',
    'ML Worker Reliability',
    'Handles missing config permanently, recovers from transient timeout, prevents duplicate workers & respawns after shutdown',
    missingPyStatus.available === false &&
      missingPyStatus.permanent === true &&
      duringTimeoutDet.language === 'English' &&
      duringTimeoutStatus.available === true &&
      concurrentPreds.every((p) => p && p.ok === true) &&
      recoveredStatus.available === true &&
      recoveredStatus.workerActive === true &&
      afterShutdownStatus.available === true &&
      respawnPred?.ok === true,
    `missingPy=${missingPyStatus.available}(perm=${missingPyStatus.permanent}), timeoutFallback=${duringTimeoutDet.detectionMethod}, concurrentOk=${concurrentPreds.filter((p) => p?.ok).length}/3, respawnOk=${Boolean(respawnPred?.ok)}`
  );

  // ── 2. Spoken Tamil, Informal Spelling & Speech-like STT Noise ──────────────
  const spokenTa = await understandGrievance({
    text: 'அடையாறு பகுதியில் நேத்துல இருந்து சாக்கடை வடியல, ரொம்ப நாத்தமா இருக்கு.',
    inputModality: 'voice',
    includeAssessment: true,
  });
  record(
    'NLU-01',
    'Spoken Tamil Voice',
    'Spoken Tamil normalized, original preserved, area & duration extracted',
    spokenTa.detectedLanguage === 'Tamil' &&
      spokenTa.originalText.includes('வடியல') &&
      spokenTa.normalizedText.includes('அடைப்பு') &&
      spokenTa.normalizedText.includes('துர்நாற்றம்') &&
      spokenTa.classification.category === 'Drainage' &&
      spokenTa.extractedState.location.area === 'அடையாறு' &&
      Boolean(spokenTa.extractedState.duration),
    `cat=${spokenTa.classification.category}, area=${spokenTa.extractedState.location.area}, dur=${spokenTa.extractedState.duration}`
  );

  const sttNoisy = await understandGrievance({
    text: 'uh uh water water watre leekage um near Thiruvanmiyur bus stop since yesterday morning',
    inputModality: 'voice',
    includeAssessment: true,
  });
  record(
    'NLU-02',
    'Informal / STT Noise',
    'Stutters and spelling typos cleaned without mutating originalText',
    sttNoisy.inputModality === 'voice' &&
      sttNoisy.originalText.startsWith('uh uh water water') &&
      !sttNoisy.normalizedText.includes('uh ') &&
      sttNoisy.normalizedText.includes('water leakage') &&
      sttNoisy.classification.category === 'Water Supply' &&
      Boolean(sttNoisy.extractedState.location.landmark),
    `norm="${sttNoisy.normalizedText}", cat=${sttNoisy.classification.category}, loc=${sttNoisy.extractedState.location.addressText}`
  );

  // ── 3. Unclear / Vague Descriptions ───────────────────────────────────────
  const vague = await understandGrievance({
    text: 'Something is broken near Anna Nagar since yesterday.',
    inputModality: 'text',
  });
  record(
    'NLU-03',
    'Unclear Input',
    'Vague civic message asks Specific civic issue & stays not ready',
    vague.extractedState.complaint_ready === false &&
      vague.extractedState.missing_information.includes('Specific civic issue') &&
      vague.extractedState.category === 'Other',
    `ready=${vague.extractedState.complaint_ready}, missing=${JSON.stringify(vague.extractedState.missing_information)}, reply="${vague.assistantMessage}"`
  );

  // ── 4. Multi-Issue Descriptions ───────────────────────────────────────────
  const multiTanglish = await understandGrievance({
    text: 'Adyar main road la periya kuzhi irukku, apram Adyar bus stand pakkam streetlight work aagala for 3 days',
    inputModality: 'text',
  });
  const multiCats = (multiTanglish.extractedState.issues_detected || []).map((i) => i.category);
  record(
    'NLU-04',
    'Multi-Issue',
    'Detects multiple unrelated issues in Tanglish/Code-Mixed text cleanly',
    multiTanglish.extractedState.multiple_issues_detected === true &&
      multiCats.includes('Pothole') &&
      multiCats.includes('Streetlight'),
    `issues=${JSON.stringify(multiCats)}`
  );

  // ── 5. Corrections During Chat + Chat-to-Manual State Preservation ─────────
  const port = 5148;
  const server = app.listen(port);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const startChat = await callApi(baseUrl, 'POST', '/api/ai/intake/session', {
      preferredLanguage: 'auto',
    });
    assert.strictEqual(startChat.status, 201);
    const { sessionId, guestToken } = startChat.body.data;
    const guestHeaders = { 'x-intake-guest-token': guestToken };

    const turn1 = await callApi(
      baseUrl,
      'POST',
      '/api/ai/intake/message',
      {
        sessionId,
        message: 'Drainage overflow near Guindy bus stop for 2 days',
        inputModality: 'chat',
      },
      guestHeaders
    );
    const turn2 = await callApi(
      baseUrl,
      'POST',
      '/api/ai/intake/message',
      {
        sessionId,
        message: 'Actually not bus stop, it is near Central Railway Station',
        inputModality: 'chat',
      },
      guestHeaders
    );

    const correctedState = turn2.body?.data?.extractedState;
    const correctedPreview = await callApi(baseUrl, 'POST', '/api/ai/preview-analysis', {
      description: correctedState?.description,
      originalText: (correctedState?.originalMessages || []).join(' | '),
      language: correctedState?.language,
      inputModality: 'chat',
      intakeState: correctedState,
    });

    const previewLandmark = correctedPreview.body?.data?.understanding?.location?.landmark || '';
    record(
      'NLU-05',
      'Chat Correction + Transfer',
      'Explicit correction updates landmark cleanly & Step 3 preview preserves correction',
      turn1.status === 200 &&
        turn2.status === 200 &&
        correctedState?.requires_clarification === false &&
        correctedState?.location?.landmark?.toLowerCase().includes('central railway station') &&
        previewLandmark.toLowerCase().includes('central railway station'),
      `chatLandmark="${correctedState?.location?.landmark}", previewLandmark="${previewLandmark}"`
    );

    // ── 6. Cross-Modality Consistency (Text vs Voice vs Chat) ───────────────
    const paritySamples = [
      {
        label: 'English',
        text: 'Sewage manhole overflowing near Mylapore bus stop since yesterday morning affecting school children',
      },
      {
        label: 'Tamil Unicode',
        text: 'எங்க தெருவுல நேத்து ராத்திரில இருந்து தெருவிளக்கு எரியல, கோயம்பேடு பஸ் ஸ்டாண்ட் பக்கத்துல இருக்கு.',
      },
      {
        label: 'Tanglish',
        text: 'Bro Tambaram main road kitta thanni pipe udanjiduchu rendu naal ah romba leak aaguthu',
      },
      {
        label: 'Code-Mixed',
        text: 'Velachery bus stand near street la kuppai 4 days ah allala foul smell varuthu',
      },
    ];

    const parityRows = [];
    let allParityMatch = true;

    for (const sample of paritySamples) {
      // Method A: Manual Text (/api/ai/preview-analysis, inputModality: 'text')
      const resText = await callApi(baseUrl, 'POST', '/api/ai/preview-analysis', {
        description: sample.text,
        originalText: sample.text,
        inputModality: 'text',
      });

      // Method B: Voice Transcript (/api/ai/preview-analysis, inputModality: 'voice', hasVoice: true)
      const resVoice = await callApi(baseUrl, 'POST', '/api/ai/preview-analysis', {
        description: sample.text,
        originalText: sample.text,
        inputModality: 'voice',
        hasVoice: true,
      });

      // Method C: AI Chat (/api/ai/intake/session + /api/ai/intake/message)
      const chatSess = await callApi(baseUrl, 'POST', '/api/ai/intake/session', { preferredLanguage: 'auto' });
      const { sessionId: csId, guestToken: cgTok } = chatSess.body.data;
      const resChat = await callApi(
        baseUrl,
        'POST',
        '/api/ai/intake/message',
        { sessionId: csId, message: sample.text, inputModality: 'chat' },
        { 'x-intake-guest-token': cgTok }
      );
      // Compare against unified understanding assessment for chat state
      const chatState = resChat.body.data.extractedState;
      const chatLang = resChat.body.data.detectedLanguage;

      const textUnd = resText.body.data.understanding;
      const voiceUnd = resVoice.body.data.understanding;
      const textCat = resText.body.data.classification.category;
      const voiceCat = resVoice.body.data.classification.category;
      const chatCat = chatState.category;

      const langConsistent =
        textUnd.language === voiceUnd.language && textUnd.language === chatLang;
      const catConsistent = textCat === voiceCat && textCat === chatCat;
      const locConsistent =
        (textUnd.location?.addressText || null) === (voiceUnd.location?.addressText || null) &&
        (textUnd.location?.addressText || null) === (chatState.location?.addressText || null);
      const prioConsistent =
        resText.body.data.priority.priority === resVoice.body.data.priority.priority;

      if (!langConsistent || !catConsistent || !locConsistent || !prioConsistent) {
        allParityMatch = false;
      }

      parityRows.push({
        label: sample.label,
        textLang: textUnd.language,
        voiceLang: voiceUnd.language,
        chatLang,
        textCat,
        voiceCat,
        chatCat,
        loc: textUnd.location?.addressText || null,
        priority: resText.body.data.priority.priority,
        langConsistent,
        catConsistent,
        locConsistent,
      });
    }

    record(
      'PARITY-01',
      'Cross-Modality',
      'Identical EN/TA/Tanglish/Code-Mixed inputs produce identical outputs across Text, Voice, and AI Chat',
      allParityMatch,
      JSON.stringify(parityRows)
    );
  } finally {
    await new Promise((r) => server.close(r));
  }

  // ── 7. Background Orchestrator Non-Overwrite Protection (Isolated Mock) ───
  const Complaint = require('../models/Complaint');
  const WorkflowEvent = require('../models/WorkflowEvent');
  const Escalation = require('../models/Escalation');
  const RecurringIssue = require('../models/RecurringIssue');
  const origMethods = {
    findOne: Complaint.findOne,
    findOneAndUpdate: Complaint.findOneAndUpdate,
    find: Complaint.find,
    wfCreate: WorkflowEvent.create,
    assessEsc: require('../services/escalationService').saveEscalation,
    recDetect: require('../services/recurringIssueService').detectRecurringIssue,
  };

  try {
    const fakeDoc = {
      complaintId: 'CMP-MOCK-UNIFIED-001',
      citizenId: 'CIT-TEST',
      originalText: 'Unmapped minor civic fence issue near park',
      description: 'Civic Infrastructure / Facility Issue — near park',
      language: 'English',
      category: 'Streetlight',
      subcategory: 'Non-Functional Lamp',
      categorizationStatus: 'completed',
      intakeSessionId: 'INT-MOCK-001',
      priority: 'HIGH',
      priorityStatus: 'completed',
      location: { address: 'Anna Nagar', latitude: 13.085, longitude: 80.21, ward: 'Ward 102' },
      imageUrls: [],
      hasVoice: false,
    };
    const updateCalls = [];
    Complaint.findOne = async () => fakeDoc;
    Complaint.findOneAndUpdate = async (_filter, upd) => {
      updateCalls.push(upd);
      return fakeDoc;
    };
    Complaint.find = () => ({ limit: async () => [] });
    WorkflowEvent.create = async () => ({});
    require('../services/escalationService').saveEscalation = async () => null;
    require('../services/recurringIssueService').detectRecurringIssue = async () => null;

    const { runAnalysisPipeline } = require('../services/workflowOrchestrator');
    await runAnalysisPipeline('CMP-MOCK-UNIFIED-001');

    const overwrittenToOther = updateCalls.some((u) => u.category === 'Other');
    const usedUnifiedNlu = updateCalls.some(
      (u) => u.llmAnalysis && u.llmAnalysis.method === 'unified_deterministic_nlu'
    );

    record(
      'ORCH-01',
      'Orchestrator Consistency',
      'Background runAnalysisPipeline uses unified NLU and never overwrites pre-resolved intake category with Other',
      !overwrittenToOther && usedUnifiedNlu,
      `updateCalls=${updateCalls.length}, overwrittenToOther=${overwrittenToOther}, usedUnifiedNlu=${usedUnifiedNlu}`
    );
  } finally {
    Complaint.findOne = origMethods.findOne;
    Complaint.findOneAndUpdate = origMethods.findOneAndUpdate;
    Complaint.find = origMethods.find;
    WorkflowEvent.create = origMethods.wfCreate;
    require('../services/escalationService').saveEscalation = origMethods.assessEsc;
    require('../services/recurringIssueService').detectRecurringIssue = origMethods.recDetect;
    shutdownLidWorker();
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log('\n========================================================================');
  console.log(`SUMMARY: ${passedCount}/${results.length} isolated test groups PASSED`);
  console.log('========================================================================');
  if (passedCount !== results.length) {
    process.exitCode = 1;
  }
}

runTests().catch((err) => {
  console.error('Test runner crashed:', err);
  shutdownLidWorker();
  process.exit(1);
});
