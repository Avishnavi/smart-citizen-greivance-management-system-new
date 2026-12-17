'use strict';

/**
 * Unified Grievance Understanding Service
 * ─────────────────────────────────────────────────────────────────────────────
 * Single shared backend understanding pipeline consumed by:
 *   1. Manual Text submission & AI Preview (/api/ai/preview-analysis, /api/complaints)
 *   2. Voice Transcript input (inputModality: 'voice')
 *   3. Multilingual Conversational Intake sessions (/api/ai/intake/*)
 *
 * Ensures every channel executes the exact same sequence:
 *   preserve original text -> sanitize & normalize -> detect language ->
 *   understand issue & extract slots -> detect multi-issue splits ->
 *   compute missing/unknown/clarification -> optional M3/M5/M6 assessment.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const { detectLanguageWithML } = require('../utils/languageDetector');
const {
  sanitizeCitizenInput,
  normalizeInformalCivicText,
  processIntakeTurn,
  validateExtractedState,
  inferBestCategory,
} = require('./conversationalIntakeService');
const { CATEGORY_DEPARTMENT_MAP } = require('./categorizationService');
const { predictPriority } = require('./priorityService');
const { recommendDepartments } = require('./routingService');

const ALLOWED_MODALITIES = new Set(['text', 'voice', 'chat', 'chip', 'edit']);

function normalizeInputModality(modality) {
  if (typeof modality === 'string' && ALLOWED_MODALITIES.has(modality)) {
    return modality;
  }
  return 'text';
}

function mergeExternalLocation(extractedLoc = {}, providedLoc = null) {
  if (!providedLoc || typeof providedLoc !== 'object') {
    return extractedLoc;
  }
  const merged = { ...extractedLoc };
  if (typeof providedLoc.latitude === 'number' && !Number.isNaN(providedLoc.latitude)) {
    merged.latitude = providedLoc.latitude;
  }
  if (typeof providedLoc.longitude === 'number' && !Number.isNaN(providedLoc.longitude)) {
    merged.longitude = providedLoc.longitude;
  }
  if (typeof providedLoc.ward === 'string' && providedLoc.ward.trim() && !merged.ward) {
    merged.ward = providedLoc.ward.trim();
  }
  if (typeof providedLoc.landmark === 'string' && providedLoc.landmark.trim() && !merged.landmark) {
    merged.landmark = providedLoc.landmark.trim();
  }
  if (typeof providedLoc.address === 'string' && providedLoc.address.trim() && !merged.addressText) {
    merged.addressText = providedLoc.address.trim();
  }
  return merged;
}

/**
 * Execute the shared grievance understanding pipeline across any input modality.
 * @param {object} input
 */
async function understandGrievance(input = {}) {
  const originalText = typeof input.text === 'string' ? input.text.trim().slice(0, 3000) : '';
  const inputModality = normalizeInputModality(input.inputModality || (input.hasVoice ? 'voice' : 'text'));
  const preferredLanguage = ['auto', 'English', 'Tamil', 'Tanglish'].includes(input.language)
    ? input.language
    : 'auto';
  const attachments = Array.isArray(input.attachments)
    ? input.attachments.filter((a) => typeof a === 'string')
    : [];
  const conversationHistory = Array.isArray(input.conversationHistory) ? input.conversationHistory : [];
  const currentState =
    input.currentState && typeof input.currentState === 'object' ? { ...input.currentState } : {};

  // Step 1–2: Preserve raw input, sanitize prompt injections, normalize informal text
  const { cleanText, injectionDetected } = sanitizeCitizenInput(originalText);
  const normalizedText = normalizeInformalCivicText(cleanText);

  // Step 3: Hybrid ML + script-guarded language identification
  const languageProfile = await detectLanguageWithML(originalText || cleanText);

  // Step 4–7: Understand issue, extract location/duration/impact/severity, multi-issue & unknowns
  // If caller already transferred validated multi-turn state (e.g. chat -> Step 3 preview), preserve citizen edits/corrections
  let turnResult;
  if (input.preserveStructuredState && currentState && (currentState.issue || currentState.description)) {
    const preservedLang =
      currentState.language && currentState.language !== 'Unknown'
        ? currentState.language
        : languageProfile.language;
    turnResult = {
      assistantMessage: '',
      suggestedOptions: [],
      detectedLanguage: preservedLang,
      responseMode: languageProfile.responseMode,
      llmProviderUsed: 'preserved_intake_state',
      extractedState: validateExtractedState({
        ...currentState,
        language: preservedLang,
        description: currentState.description || originalText,
      }),
    };
  } else {
    turnResult = await processIntakeTurn({
      conversationHistory,
      currentState,
      userMessage: originalText,
      attachments,
      preferredLanguage,
      precomputedLangProfile: languageProfile,
    });
  }

  // Step 8: Merge any caller-provided GPS/ward coordinates safely without overwriting extracted address
  const mergedState = {
    ...turnResult.extractedState,
    location: mergeExternalLocation(turnResult.extractedState.location, input.location),
  };
  const extractedState = validateExtractedState(mergedState);

  const isDeterministicFallback =
    turnResult.llmProviderUsed === 'deterministic_multilingual_nlu';

  const understanding = {
    summary: extractedState.description || originalText,
    issueType: extractedState.issue || 'General Civic Grievance',
    affectedService:
      extractedState.inferred_fields?.suggestedDepartment || 'Public Health & Sanitation',
    requestedAction: 'Inspect and resolve reported issue',
    extractedLocation:
      extractedState.location?.addressText ||
      extractedState.location?.landmark ||
      extractedState.location?.area ||
      null,
    urgencyIndicators: extractedState.severity_indicators || [],
    extractedEntities: extractedState.issue ? [extractedState.issue] : ['Civic amenity'],
    contextualDetails: [
      extractedState.duration ? `Duration: ${extractedState.duration}` : null,
      extractedState.impact ? `Impact: ${extractedState.impact}` : null,
      extractedState.multiple_issues_detected
        ? `Multiple issues detected (${extractedState.issues_detected?.length || 0})`
        : null,
    ].filter(Boolean),
    confidence:
      extractedState.inferred_fields?.categoryConfidence ||
      languageProfile.confidence ||
      0.75,
    language: turnResult.detectedLanguage,
    languageProfile,
    inputModality,
    originalText,
    normalizedText,
    location: extractedState.location,
    duration: extractedState.duration,
    impact: extractedState.impact,
    severity_indicators: extractedState.severity_indicators,
    missing_information: extractedState.missing_information,
    unknown_information: extractedState.unknown_information,
    multiple_issues_detected: extractedState.multiple_issues_detected,
    issues_detected: extractedState.issues_detected,
    requires_clarification: extractedState.requires_clarification,
    clarification_reason: extractedState.clarification_reason,
    injection_flagged: Boolean(extractedState.injection_flagged || injectionDetected),
    providerUsed: turnResult.llmProviderUsed,
    isDeterministicFallback,
  };

  let classification = null;
  let priority = null;
  let departments = null;

  if (input.includeAssessment) {
    const analysisText = [
      extractedState.issue && extractedState.issue !== 'General Civic Issue' ? extractedState.issue : null,
      normalizedText || originalText,
      extractedState.location?.addressText,
    ]
      .filter(Boolean)
      .join(' — ');

    classification = await inferBestCategory(analysisText, attachments);

    // Align classification with explicit extracted state when more specific than 'Other'
    if (
      classification &&
      classification.category === 'Other' &&
      extractedState.category &&
      extractedState.category !== 'Other'
    ) {
      classification = {
        ...classification,
        category: extractedState.category,
        department:
          CATEGORY_DEPARTMENT_MAP[extractedState.category] || classification.department,
        confidence: Math.max(
          classification.confidence || 0.5,
          extractedState.inferred_fields?.categoryConfidence || 0.72
        ),
      };
    }

    const locForAssessment = input.location || extractedState.location || {};
    const hasEvidence =
      Boolean(input.hasVoice) || inputModality === 'voice' || attachments.length > 0;

    priority = await predictPriority(
      classification.category,
      analysisText,
      locForAssessment,
      hasEvidence
    );

    departments = await recommendDepartments(classification.category, analysisText);
  }

  return {
    originalText,
    normalizedText,
    inputModality,
    detectedLanguage: turnResult.detectedLanguage,
    languageProfile,
    responseMode: turnResult.responseMode,
    llmProviderUsed: turnResult.llmProviderUsed,
    isDeterministicFallback,
    assistantMessage: turnResult.assistantMessage,
    suggestedOptions: turnResult.suggestedOptions,
    extractedState,
    understanding,
    classification,
    priority,
    departments,
  };
}

module.exports = {
  understandGrievance,
  normalizeInputModality,
  validateExtractedState,
};
