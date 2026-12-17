'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const IntakeConversation = require('../models/IntakeConversation');
const Complaint = require('../models/Complaint');
const WorkflowEvent = require('../models/WorkflowEvent');
const {
  understandGrievance,
  normalizeInputModality,
  validateExtractedState,
} = require('../services/grievanceUnderstandingService');
const { categorizeComplaint } = require('../services/categorizationService');
const { predictPriority } = require('../services/priorityService');
const { recommendDepartments } = require('../services/routingService');
const workflowOrchestrator = require('../services/workflowOrchestrator');

// Fallback in-memory session store ONLY when MongoDB is disconnected in dev tests
const memorySessionStore = new Map();

const GUEST_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SUBMISSION_LOCK_STALE_MS = 30 * 1000;

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

function getEffectiveCitizenId(user) {
  return user.citizenId || `CIT-${user._id.toString().slice(-6).toUpperCase()}`;
}

function hashGuestToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function verifyGuestToken(providedToken, expectedHash) {
  if (!providedToken || !expectedHash || typeof providedToken !== 'string' || typeof expectedHash !== 'string') {
    return false;
  }
  const actualHash = hashGuestToken(providedToken.trim());
  const actualBuf = Buffer.from(actualHash, 'utf8');
  const expectedBuf = Buffer.from(expectedHash, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function serializeSessionResponse(session) {
  return {
    sessionId: session.sessionId,
    status: session.status,
    isGuest: Boolean(session.isGuest),
    preferredLanguage: session.preferredLanguage,
    messages: session.messages,
    extractedState: session.extractedState,
    submittedComplaintIds: session.submittedComplaintIds || [],
  };
}

async function findSessionById(sessionId) {
  const cleanId = sessionId.trim();
  if (isDbConnected()) {
    return IntakeConversation.findOne({ sessionId: cleanId });
  }
  return memorySessionStore.get(cleanId) || null;
}

async function loadSessionForActor(sessionId, req) {
  if (!sessionId || typeof sessionId !== 'string' || !sessionId.trim() || sessionId.trim().length > 100) {
    return { errorStatus: 400, errorMessage: 'Valid sessionId is required.' };
  }

  const user = req.user || null;
  if (user && user.role !== 'citizen') {
    return {
      errorStatus: 403,
      errorMessage: 'Access denied. Only citizens or active intake guests may access intake conversations.',
    };
  }

  const rawGuestToken = req.headers?.['x-intake-guest-token'];
  const providedToken = typeof rawGuestToken === 'string' ? rawGuestToken.trim() : '';

  if (!user && providedToken.length < 32) {
    return {
      errorStatus: 401,
      errorMessage: 'Authentication or a valid guest session token is required.',
    };
  }

  const session = await findSessionById(sessionId);
  if (!session) {
    return { errorStatus: 404, errorMessage: 'Intake conversation session not found.' };
  }

  if (user) {
    if (session.isGuest || !session.userId) {
      return {
        errorStatus: 403,
        errorMessage: 'This guest intake conversation must be claimed by your citizen account first.',
      };
    }
    if (session.userId.toString() !== user._id.toString()) {
      return {
        errorStatus: 403,
        errorMessage: "Access denied. You cannot access another citizen's intake conversation.",
      };
    }
    return { session };
  }

  if (!session.isGuest || session.userId || !session.guestTokenHash) {
    return {
      errorStatus: 403,
      errorMessage: 'Access denied. This intake conversation belongs to an authenticated citizen account.',
    };
  }

  if (!verifyGuestToken(providedToken, session.guestTokenHash)) {
    return {
      errorStatus: 403,
      errorMessage: 'Invalid guest session token. Access denied.',
    };
  }

  if (session.guestExpiresAt && new Date(session.guestExpiresAt).getTime() < Date.now()) {
    return {
      errorStatus: 401,
      errorMessage: 'Guest intake session has expired. Please start a new conversation.',
    };
  }

  return { session };
}

/**
 * POST /api/ai/intake/session
 * Start a new multilingual conversational intake session for an authenticated citizen or an isolated guest.
 */
async function createIntakeSession(req, res, next) {
  try {
    if (req.user && req.user.role !== 'citizen') {
      return res.status(403).json({
        success: false,
        message: 'Only citizens or guests may start an intake conversation.',
      });
    }

    const preferredLanguage = ['auto', 'English', 'Tamil', 'Tanglish'].includes(req.body?.preferredLanguage)
      ? req.body.preferredLanguage
      : 'auto';

    const sessionId = `INT-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const isGuest = !req.user;
    const rawGuestToken = isGuest ? crypto.randomBytes(32).toString('hex') : null;
    const citizenId = isGuest ? null : getEffectiveCitizenId(req.user);

    const welcomeMap = {
      Tamil:
        'வணக்கம்! உங்கள் பகுதியில் உள்ள நகராட்சிப் பிரச்சனையை தமிழ், ஆங்கிலம் அல்லது தங்கிலீஷில் உங்கள் சொந்த வார்த்தைகளில் கூறலாம். எங்கு, என்ன நடந்தது என்பதைத் தெரிவிக்கவும்.',
      Tanglish:
        'Vanakkam! Ungal area la enna municipal problem irukku nu Tamil, English illa Tanglish la sollunga. Enga irukku, enna nadandhuchu nu free ah type pannunga.',
      English:
        'Hello! Please describe your civic problem naturally in English, Tamil, or Tanglish. You do not need to fill everything manually—just tell me what happened.',
      auto:
        'Hello / வணக்கம்! Describe your civic problem naturally in English, Tamil, or Tanglish. I will understand the details and guide you step by step.',
    };

    const initialPayload = {
      sessionId,
      userId: isGuest ? null : req.user._id,
      citizenId,
      isGuest,
      guestTokenHash: rawGuestToken ? hashGuestToken(rawGuestToken) : null,
      guestExpiresAt: isGuest ? new Date(Date.now() + GUEST_SESSION_TTL_MS) : null,
      status: 'active',
      preferredLanguage,
      messages: [
        {
          id: `asst-${Date.now()}`,
          sender: 'assistant',
          text: welcomeMap[preferredLanguage] || welcomeMap.auto,
          detectedLanguage: preferredLanguage === 'auto' ? 'English' : preferredLanguage,
          responseMode: preferredLanguage === 'Tamil' ? 'ta' : preferredLanguage === 'Tanglish' ? 'tanglish' : 'en',
          suggestedOptions: [
            'Water is leaking near the bus stop',
            'எங்க வீட்டுக்கு பக்கத்துல சாக்கடை அடைஞ்சிருக்கு',
            'Enga street la road romba damage aagiruku',
          ],
          inputModality: 'text',
          timestamp: new Date(),
        },
      ],
      extractedState: validateExtractedState({
        preferredResponseLanguage: preferredLanguage,
      }),
    };

    let created;
    if (isDbConnected()) {
      created = await IntakeConversation.create(initialPayload);
    } else {
      created = { ...initialPayload, save: async () => created };
      memorySessionStore.set(sessionId, created);
    }

    const responseData = serializeSessionResponse(created);
    if (rawGuestToken) {
      responseData.guestToken = rawGuestToken;
    }

    return res.status(201).json({
      success: true,
      data: responseData,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/ai/intake/session/:sessionId
 * Retrieve an intake conversation belonging strictly to the authenticated citizen or matching guest token.
 */
async function getIntakeSession(req, res, next) {
  try {
    const { session, errorStatus, errorMessage } = await loadSessionForActor(
      req.params.sessionId,
      req
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ success: false, message: errorMessage });
    }

    return res.json({
      success: true,
      data: serializeSessionResponse(session),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/ai/intake/message
 * Process one conversational citizen turn with multi-turn context retention.
 */
async function handleIntakeMessage(req, res, next) {
  try {
    const { sessionId, message, attachments = [], inputModality = 'text', preferredLanguage } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Message text cannot be empty.' });
    }

    const { session, errorStatus, errorMessage } = await loadSessionForActor(sessionId, req);
    if (errorStatus) {
      return res.status(errorStatus).json({ success: false, message: errorMessage });
    }

    if (session.status === 'submitted') {
      return res.status(409).json({
        success: false,
        message: 'This intake conversation has already been submitted as a formal complaint.',
        submittedComplaintIds: session.submittedComplaintIds,
      });
    }

    const activePreferredLang =
      preferredLanguage && ['auto', 'English', 'Tamil', 'Tanglish'].includes(preferredLanguage)
        ? preferredLanguage
        : session.preferredLanguage || 'auto';

    if (preferredLanguage && ['auto', 'English', 'Tamil', 'Tanglish'].includes(preferredLanguage)) {
      session.preferredLanguage = preferredLanguage;
    }

    const safeModality = normalizeInputModality(inputModality);
    const turnResult = await understandGrievance({
      text: message,
      inputModality: safeModality,
      language: activePreferredLang,
      conversationHistory: session.messages || [],
      currentState: session.extractedState?.toObject ? session.extractedState.toObject() : session.extractedState || {},
      attachments: Array.isArray(attachments) ? attachments.filter((a) => typeof a === 'string') : [],
      includeAssessment: false,
    });

    const safeCitizenMsg = {
      id: `cit-${Date.now()}`,
      sender: 'citizen',
      text: message.trim().slice(0, 3000),
      detectedLanguage: turnResult.detectedLanguage,
      responseMode: turnResult.responseMode,
      inputModality: safeModality,
      attachments: Array.isArray(attachments) ? attachments.filter((a) => typeof a === 'string') : [],
      timestamp: new Date(),
    };

    const assistantMsg = {
      id: `asst-${Date.now() + 1}`,
      sender: 'assistant',
      text: turnResult.assistantMessage,
      detectedLanguage: turnResult.detectedLanguage,
      responseMode: turnResult.responseMode,
      suggestedOptions: turnResult.suggestedOptions || [],
      inputModality: 'text',
      timestamp: new Date(),
    };

    session.messages.push(safeCitizenMsg, assistantMsg);
    session.extractedState = turnResult.extractedState;
    session.status = turnResult.extractedState.complaint_ready ? 'ready' : 'active';

    if (isDbConnected()) {
      await session.save();
    } else {
      memorySessionStore.set(session.sessionId, session);
    }

    return res.json({
      success: true,
      data: {
        sessionId: session.sessionId,
        status: session.status,
        detectedLanguage: turnResult.detectedLanguage,
        responseMode: turnResult.responseMode,
        llmProviderUsed: turnResult.llmProviderUsed,
        citizenMessage: safeCitizenMsg,
        assistantMessage: assistantMsg,
        extractedState: session.extractedState,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/ai/intake/session/:sessionId
 * Allow citizen to directly edit / correct structured extracted fields prior to submission.
 */
async function updateIntakeSummary(req, res, next) {
  try {
    const { session, errorStatus, errorMessage } = await loadSessionForActor(
      req.params.sessionId,
      req
    );
    if (errorStatus) {
      return res.status(errorStatus).json({ success: false, message: errorMessage });
    }

    if (session.status === 'submitted') {
      return res.status(409).json({
        success: false,
        message: 'Submitted sessions cannot be edited.',
      });
    }

    const current = session.extractedState?.toObject
      ? session.extractedState.toObject()
      : { ...(session.extractedState || {}) };

    const {
      description,
      location,
      duration,
      impact,
      issues_detected,
      preferredLanguage,
    } = req.body || {};

    if (typeof description === 'string' && description.trim()) {
      current.description = description.trim().slice(0, 3000);
    }
    if (location && typeof location === 'object') {
      current.location = {
        ...(current.location || {}),
        area: typeof location.area === 'string' ? location.area.trim() || null : current.location?.area || null,
        street: typeof location.street === 'string' ? location.street.trim() || null : current.location?.street || null,
        landmark: typeof location.landmark === 'string' ? location.landmark.trim() || null : current.location?.landmark || null,
        ward: typeof location.ward === 'string' ? location.ward.trim() || null : current.location?.ward || null,
        addressText:
          typeof location.addressText === 'string'
            ? location.addressText.trim() || null
            : current.location?.addressText || null,
        exact_location_known:
          typeof location.exact_location_known === 'boolean'
            ? location.exact_location_known
            : current.location?.exact_location_known ?? null,
        latitude: typeof location.latitude === 'number' ? location.latitude : current.location?.latitude ?? null,
        longitude: typeof location.longitude === 'number' ? location.longitude : current.location?.longitude ?? null,
      };
    }
    if (typeof duration === 'string') {
      current.duration = duration.trim() || null;
    }
    if (typeof impact === 'string') {
      current.impact = impact.trim() || null;
    }
    if (Array.isArray(issues_detected)) {
      current.issues_detected = issues_detected.map((item, idx) => ({
        id: String(item.id || `issue-${idx + 1}`),
        category: typeof item.category === 'string' ? item.category : 'Other',
        issue: typeof item.issue === 'string' ? item.issue.slice(0, 200) : 'Civic Issue',
        suggestedDepartment: typeof item.suggestedDepartment === 'string' ? item.suggestedDepartment : '',
        description: typeof item.description === 'string' ? item.description.slice(0, 1500) : '',
        selectedForSubmission: Boolean(item.selectedForSubmission !== false),
      }));
    }
    if (preferredLanguage && ['auto', 'English', 'Tamil', 'Tanglish'].includes(preferredLanguage)) {
      session.preferredLanguage = preferredLanguage;
      current.preferredResponseLanguage = preferredLanguage;
    }

    current.requires_clarification = false;
    current.clarification_reason = null;

    session.extractedState = validateExtractedState(current);
    session.citizenEditedSummary = true;
    session.status = session.extractedState.complaint_ready ? 'ready' : 'active';

    if (isDbConnected()) {
      await session.save();
    } else {
      memorySessionStore.set(session.sessionId, session);
    }

    return res.json({
      success: true,
      data: serializeSessionResponse(session),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/ai/intake/claim
 * Bind a previously created guest intake conversation to the newly logged-in citizen account.
 */
async function claimGuestIntakeSession(req, res, next) {
  try {
    if (!req.user || req.user.role !== 'citizen') {
      return res.status(403).json({
        success: false,
        message: 'Authenticated citizen account is required to claim a guest conversation.',
      });
    }

    const { sessionId, guestToken } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string' || !sessionId.trim()) {
      return res.status(400).json({ success: false, message: 'sessionId is required.' });
    }
    if (!guestToken || typeof guestToken !== 'string' || guestToken.trim().length < 32) {
      return res.status(400).json({ success: false, message: 'Valid guestToken is required.' });
    }

    const cleanSessionId = sessionId.trim();
    const expectedHash = hashGuestToken(guestToken.trim());
    const now = new Date();

    let claimedSession = null;

    if (isDbConnected()) {
      // Atomic conditional claim guarantees at most one citizen can ever claim a guest session
      claimedSession = await IntakeConversation.findOneAndUpdate(
        {
          sessionId: cleanSessionId,
          isGuest: true,
          userId: null,
          guestTokenHash: expectedHash,
          $or: [{ guestExpiresAt: null }, { guestExpiresAt: { $gt: now } }],
        },
        {
          $set: {
            isGuest: false,
            userId: req.user._id,
            citizenId: getEffectiveCitizenId(req.user),
            guestTokenHash: null,
            guestExpiresAt: null,
          },
        },
        { new: true }
      );
    } else {
      const memSession = memorySessionStore.get(cleanSessionId) || null;
      if (
        memSession &&
        memSession.isGuest === true &&
        !memSession.userId &&
        verifyGuestToken(guestToken.trim(), memSession.guestTokenHash) &&
        (!memSession.guestExpiresAt || new Date(memSession.guestExpiresAt).getTime() > now.getTime())
      ) {
        memSession.isGuest = false;
        memSession.userId = req.user._id;
        memSession.citizenId = getEffectiveCitizenId(req.user);
        memSession.guestTokenHash = null;
        memSession.guestExpiresAt = null;
        await memSession.save();
        claimedSession = memSession;
      }
    }

    if (claimedSession) {
      return res.json({
        success: true,
        data: serializeSessionResponse(claimedSession),
      });
    }

    // Disambiguate why atomic claim did not match
    const existing = await findSessionById(cleanSessionId);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Intake conversation session not found.' });
    }

    if (!existing.isGuest && existing.userId && existing.userId.toString() === req.user._id.toString()) {
      return res.json({
        success: true,
        alreadyClaimed: true,
        data: serializeSessionResponse(existing),
      });
    }

    if (existing.userId && existing.userId.toString() !== req.user._id.toString()) {
      return res.status(409).json({
        success: false,
        message: 'Conflict: this intake conversation has already been claimed or is owned by another citizen account.',
      });
    }

    if (!existing.isGuest || !existing.guestTokenHash) {
      return res.status(409).json({
        success: false,
        message: 'Conflict: this intake conversation is no longer a claimable guest session.',
      });
    }

    if (!verifyGuestToken(guestToken.trim(), existing.guestTokenHash)) {
      return res.status(403).json({
        success: false,
        message: 'Invalid guest session token. Claim rejected.',
      });
    }

    if (existing.guestExpiresAt && new Date(existing.guestExpiresAt).getTime() <= now.getTime()) {
      return res.status(401).json({
        success: false,
        message: 'Guest intake session has expired.',
      });
    }

    return res.status(409).json({
      success: false,
      message: 'Conflict: unable to claim guest intake session due to concurrent state change.',
    });
  } catch (err) {
    next(err);
  }
}

async function checkpointSessionIssue(session, lockToken, entry, isDb) {
  if (isDb) {
    // Update existing issue entry if present, otherwise push atomically without duplicating issueKey
    const existingHit = await IntakeConversation.findOneAndUpdate(
      {
        sessionId: session.sessionId,
        submissionLockId: lockToken,
        'submittedIssues.issueKey': entry.issueKey,
      },
      {
        $set: {
          'submittedIssues.$.complaintId': entry.complaintId,
          'submittedIssues.$.eventLogged': Boolean(entry.eventLogged),
          'submittedIssues.$.pipelineDispatched': Boolean(entry.pipelineDispatched),
        },
        $addToSet: { submittedComplaintIds: entry.complaintId },
      },
      { new: true }
    );
    if (existingHit) return existingHit;

    return IntakeConversation.findOneAndUpdate(
      {
        sessionId: session.sessionId,
        submissionLockId: lockToken,
      },
      {
        $push: { submittedIssues: entry },
        $addToSet: { submittedComplaintIds: entry.complaintId },
      },
      { new: true }
    );
  }

  const list = Array.isArray(session.submittedIssues) ? session.submittedIssues : [];
  const idx = list.findIndex((i) => i.issueKey === entry.issueKey);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...entry };
  } else {
    list.push(entry);
  }
  session.submittedIssues = list;
  session.submittedComplaintIds = Array.from(
    new Set([...(session.submittedComplaintIds || []), entry.complaintId])
  );
  await session.save();
  return session;
}

/**
 * POST /api/ai/intake/submit
 * Requires explicit citizen confirmation. Atomically acquires a submission lock,
 * enforces durable per-issue idempotency (`intakeIssueKey`), recovers partial failures
 * without duplicating complaints or background jobs, and triggers M2-M7 once per complaint.
 */
async function confirmAndSubmitIntake(req, res, next) {
  let lockToken = null;
  let cleanSessionId = null;
  let lockAcquired = false;
  const createdOrReusedComplaints = [];

  try {
    const {
      sessionId,
      confirmedByCitizen,
      idempotencyKey,
      locationOverride,
      voiceUrl,
      voiceDuration,
      imageUrls = [],
    } = req.body || {};

    if (!req.user || req.user.role !== 'citizen') {
      return res.status(401).json({
        success: false,
        message: 'Citizen login is required before submitting an official complaint.',
      });
    }

    if (confirmedByCitizen !== true) {
      return res.status(400).json({
        success: false,
        message: 'Explicit citizen confirmation is required before creating an official complaint.',
      });
    }

    if (!sessionId || typeof sessionId !== 'string' || !sessionId.trim() || sessionId.trim().length > 100) {
      return res.status(400).json({ success: false, message: 'Valid sessionId is required.' });
    }
    cleanSessionId = sessionId.trim();

    const cleanKey =
      idempotencyKey && typeof idempotencyKey === 'string' && idempotencyKey.trim()
        ? idempotencyKey.trim().slice(0, 128)
        : `sub-session-${cleanSessionId}`;

    const isDb = isDbConnected();

    // Pre-check ownership & validate session before locking
    const { session: ownedSession, errorStatus, errorMessage } = await loadSessionForActor(cleanSessionId, req);
    if (errorStatus) {
      return res.status(errorStatus).json({ success: false, message: errorMessage });
    }

    // Completed session fast path (idempotent return with original IDs)
    if (
      ownedSession.status === 'submitted' &&
      Array.isArray(ownedSession.submittedComplaintIds) &&
      ownedSession.submittedComplaintIds.length > 0
    ) {
      return res.status(200).json({
        success: true,
        alreadySubmitted: true,
        message: 'Complaint was already submitted for this intake session (duplicate retry safely prevented).',
        data: {
          sessionId: ownedSession.sessionId,
          submittedComplaintIds: ownedSession.submittedComplaintIds,
        },
      });
    }

    // Enforce idempotency-key session isolation (different session reusing an already claimed key)
    if (isDb) {
      const existingByKey = await IntakeConversation.findOne({
        userId: req.user._id,
        submissionIdempotencyKey: cleanKey,
      });
      if (existingByKey && existingByKey.sessionId !== cleanSessionId) {
        if (existingByKey.status === 'submitted') {
          return res.status(409).json({
            success: false,
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'This idempotency key was already finalized for a different intake session.',
          });
        }
        return res.status(409).json({
          success: false,
          code: 'IDEMPOTENCY_KEY_IN_USE',
          message: 'This idempotency key is currently bound to a different intake session.',
        });
      }
    }

    const state = ownedSession.extractedState || {};
    if (!state.description && (!state.originalMessages || state.originalMessages.length === 0)) {
      return res.status(400).json({
        success: false,
        message: 'Cannot submit an empty grievance. Please describe the issue first.',
      });
    }

    // Atomic submission claim / lock acquisition (prevents concurrent double-submit races)
    lockToken = crypto.randomBytes(12).toString('hex');
    const now = new Date();
    const staleThreshold = new Date(now.getTime() - SUBMISSION_LOCK_STALE_MS);

    let lockedSession = null;
    if (isDb) {
      lockedSession = await IntakeConversation.findOneAndUpdate(
        {
          sessionId: cleanSessionId,
          userId: req.user._id,
          isGuest: false,
          status: { $ne: 'submitted' },
          $and: [
            {
              $or: [
                { submissionStatus: { $in: ['idle', 'partial'] } },
                { submissionStatus: { $exists: false } },
                { submissionStatus: null },
                { submissionStatus: 'processing', submissionStartedAt: { $lte: staleThreshold } },
                { submissionStatus: 'processing', submissionStartedAt: null },
              ],
            },
            {
              $or: [
                { submissionIdempotencyKey: null },
                { submissionIdempotencyKey: { $exists: false } },
                { submissionIdempotencyKey: cleanKey },
                { submissionStatus: 'partial' },
              ],
            },
          ],
        },
        {
          $set: {
            submissionStatus: 'processing',
            submissionStartedAt: now,
            submissionLockId: lockToken,
            submissionError: null,
            submissionIdempotencyKey:
              ownedSession.submissionStatus === 'partial' && ownedSession.submissionIdempotencyKey
                ? ownedSession.submissionIdempotencyKey
                : cleanKey,
          },
        },
        { new: true }
      );
    } else {
      const mem = memorySessionStore.get(cleanSessionId);
      const isStale =
        mem &&
        mem.submissionStatus === 'processing' &&
        (!mem.submissionStartedAt || new Date(mem.submissionStartedAt).getTime() <= staleThreshold.getTime());
      const canClaimMem =
        mem &&
        mem.status !== 'submitted' &&
        (!mem.submissionStatus || mem.submissionStatus === 'idle' || mem.submissionStatus === 'partial' || isStale) &&
        (!mem.submissionIdempotencyKey || mem.submissionIdempotencyKey === cleanKey || mem.submissionStatus === 'partial');
      if (canClaimMem) {
        mem.submissionStatus = 'processing';
        mem.submissionStartedAt = now;
        mem.submissionLockId = lockToken;
        mem.submissionError = null;
        if (!mem.submissionIdempotencyKey) mem.submissionIdempotencyKey = cleanKey;
        await mem.save();
        lockedSession = mem;
      }
    }

    if (!lockedSession) {
      const latest = await findSessionById(cleanSessionId);
      if (latest?.status === 'submitted' && Array.isArray(latest.submittedComplaintIds) && latest.submittedComplaintIds.length > 0) {
        return res.status(200).json({
          success: true,
          alreadySubmitted: true,
          message: 'Complaint was already submitted for this intake session (duplicate retry safely prevented).',
          data: {
            sessionId: latest.sessionId,
            submittedComplaintIds: latest.submittedComplaintIds,
          },
        });
      }
      if (latest?.submissionStatus === 'processing') {
        return res.status(409).json({
          success: false,
          code: 'SUBMISSION_IN_PROGRESS',
          message: 'A submission for this intake session is currently in progress. Please wait before retrying.',
        });
      }
      return res.status(409).json({
        success: false,
        code: 'SUBMISSION_CONFLICT',
        message: 'Unable to claim intake session for submission due to an active idempotency or state conflict.',
      });
    }

    lockAcquired = true;
    const activeState = lockedSession.extractedState || {};

    // Resolve location safely (optional override from interactive Map picker)
    const locObj = locationOverride || {};
    const lat = typeof locObj.latitude === 'number' ? locObj.latitude : activeState.location?.latitude ?? 13.0827;
    const lng = typeof locObj.longitude === 'number' ? locObj.longitude : activeState.location?.longitude ?? 80.2707;
    const addressStr =
      (typeof locObj.address === 'string' && locObj.address.trim()) ||
      activeState.location?.addressText ||
      [activeState.location?.street, activeState.location?.landmark, activeState.location?.area].filter(Boolean).join(', ') ||
      'Approximate municipal location (exact address not known)';

    const safeLocation = {
      address: addressStr,
      latitude: lat,
      longitude: lng,
      ward: locObj.ward || activeState.location?.ward || '',
      zone: locObj.zone || '',
      landmark: locObj.landmark || activeState.location?.landmark || '',
    };

    // Determine whether single complaint or multiple independent complaints with stable per-issue keys
    const selectedMultiIssues =
      activeState.multiple_issues_detected && Array.isArray(activeState.issues_detected)
        ? activeState.issues_detected.filter((i) => i.selectedForSubmission !== false)
        : [];

    const usedIssueKeys = new Set();
    const submissionPayloads =
      selectedMultiIssues.length >= 2
        ? selectedMultiIssues.map((item, idx) => {
            const baseKey = String(item.id || `issue-${idx + 1}`).trim() || `issue-${idx + 1}`;
            const issueKey = usedIssueKeys.has(baseKey) ? `${baseKey}-${idx}` : baseKey;
            usedIssueKeys.add(issueKey);
            return {
              issueKey,
              issueLabel: item.issue,
              issueCategory: item.category,
              description: `${item.description}${safeLocation.landmark ? ` (Near ${safeLocation.landmark})` : ''}${activeState.duration ? ` [${activeState.duration}]` : ''}`,
              originalText: (activeState.originalMessages || []).join(' | ') || activeState.description,
            };
          })
        : [
            {
              issueKey: 'single',
              issueLabel: activeState.issue || '',
              issueCategory: activeState.category || null,
              description: activeState.description || (activeState.originalMessages || []).join(' | '),
              originalText: (activeState.originalMessages || []).join(' | ') || activeState.description,
            },
          ];

    const citizenId = getEffectiveCitizenId(req.user);
    const mergedImages = Array.from(
      new Set([
        ...(Array.isArray(activeState.supporting_evidence) ? activeState.supporting_evidence : []),
        ...(Array.isArray(imageUrls) ? imageUrls.filter((u) => typeof u === 'string') : []),
      ])
    );

    const hasVoice = Boolean(voiceUrl);
    const hasImages = mergedImages.length > 0;
    const inputType = hasVoice && hasImages ? 'text+voice+image' : hasVoice ? 'text+voice' : hasImages ? 'text+image' : 'text';

    const existingCheckpoints = new Map(
      (lockedSession.submittedIssues || []).map((entry) => [entry.issueKey, entry])
    );

    for (const payload of submissionPayloads) {
      const intakeIssueKey = `${lockedSession.sessionId}::${payload.issueKey}`;
      let checkpoint = existingCheckpoints.get(payload.issueKey) || null;
      let savedDoc = null;

      // 1. Discover any already-saved complaint (handles crash-between-save-and-checkpoint and retries)
      if (isDb) {
        savedDoc = await Complaint.findOne({ intakeIssueKey });
      }
      if (!savedDoc && checkpoint?.complaintId && isDb) {
        savedDoc = await Complaint.findOne({ complaintId: checkpoint.complaintId });
      }

      // 2. Otherwise classify, allocate ID, and persist using the exact unified understanding pipeline
      if (!savedDoc) {
        const enrichedAnalysisText = payload.issueLabel ? `${payload.issueLabel}: ${payload.description}` : payload.description;
        const issuePipeline = await understandGrievance({
          text: enrichedAnalysisText,
          inputModality: hasVoice ? 'voice' : 'chat',
          language: activeState.language || 'auto',
          location: safeLocation,
          attachments: mergedImages,
          hasVoice,
          currentState: {
            ...activeState,
            category: payload.issueCategory || activeState.category,
            issue: payload.issueLabel || activeState.issue,
            description: payload.description,
          },
          preserveStructuredState: true,
          includeAssessment: true,
        });

        const authCat = issuePipeline.classification;
        const finalCategory =
          authCat?.category && authCat.category !== 'Other'
            ? authCat.category
            : payload.issueCategory || authCat?.category || 'Other';
        const refinedPriority = issuePipeline.priority;
        const authRouting = issuePipeline.departments;

        let attempts = 0;
        while (!savedDoc && attempts < 5) {
          attempts++;
          const complaintId = await Complaint.generateComplaintId();
          const doc = new Complaint({
            complaintId,
            citizenId,
            citizenRef: req.user._id,
            intakeSessionId: lockedSession.sessionId,
            intakeIssueKey,
            originalText: payload.originalText,
            description: payload.description,
            language: activeState.language || 'English',
            inputType,
            hasVoice,
            voiceUrl: voiceUrl || undefined,
            voiceDuration: voiceDuration || undefined,
            imageUrls: mergedImages,
            location: safeLocation,
            category: finalCategory,
            subcategory: authCat?.subcategory || '',
            categorizationStatus: authCat?.isAmbiguous && finalCategory === 'Other' ? 'manual' : 'completed',
            priority: refinedPriority?.priority || 'MEDIUM',
            priorityScore: refinedPriority?.score || 50,
            priorityFactors: refinedPriority?.factors || [],
            priorityReason: refinedPriority?.priorityReason || '',
            priorityStatus: 'completed',
            routing: {
              departmentName: authRouting?.primaryDepartment?.departmentName || null,
              departmentId: authRouting?.primaryDepartment?.departmentId || null,
              routingReason: authRouting?.primaryDepartment?.reason || '',
            },
            departments: {
              primary: authRouting?.primaryDepartment?.departmentName
                ? {
                    departmentId: authRouting.primaryDepartment.departmentId,
                    departmentName: authRouting.primaryDepartment.departmentName,
                    reason: authRouting.primaryDepartment.reason,
                  }
                : null,
              supporting: (authRouting?.supportingDepartments || []).map((s) => ({
                departmentId: s.departmentId,
                departmentName: s.departmentName,
                reason: s.reason,
              })),
            },
            status: 'SUBMITTED',
            workflowStage: 'SUBMITTED',
          });

          try {
            savedDoc = await doc.save();
          } catch (err) {
            if (err.code === 11000 && err.keyPattern?.intakeIssueKey) {
              // Concurrent / crash recovery fallback: fetch the already-committed complaint
              savedDoc = await Complaint.findOne({ intakeIssueKey });
              break;
            }
            if (err.code === 11000 && err.keyPattern?.complaintId && attempts < 5) continue;
            throw err;
          }
        }
      }

      if (!savedDoc) {
        const err = new Error('Failed to persist or recover complaint for intake issue.');
        err.status = 409;
        throw err;
      }

      createdOrReusedComplaints.push(savedDoc);

      // 3. Durable per-issue checkpoint immediately after complaint persistence
      let eventLogged = Boolean(checkpoint?.eventLogged);
      let pipelineDispatched = Boolean(checkpoint?.pipelineDispatched || savedDoc.pipelineDispatchedAt);

      await checkpointSessionIssue(
        lockedSession,
        lockToken,
        {
          issueKey: payload.issueKey,
          complaintId: savedDoc.complaintId,
          eventLogged,
          pipelineDispatched,
        },
        isDb
      );

      // 4. Idempotent workflow event logging (avoids duplicate COMPLAINT_SUBMITTED events on retry)
      if (!eventLogged) {
        const existingEvent = isDb
          ? await WorkflowEvent.exists({ complaintId: savedDoc.complaintId, eventType: 'COMPLAINT_SUBMITTED' })
          : false;
        if (!existingEvent) {
          await workflowOrchestrator.logEvent(
            savedDoc.complaintId,
            'COMPLAINT_SUBMITTED',
            'Complaint registered via Multilingual Conversational AI Intake Assistant.',
            {
              intakeSessionId: lockedSession.sessionId,
              detectedLanguage: activeState.language,
              exactLocationKnown: activeState.location?.exact_location_known,
              unknownInformation: activeState.unknown_information,
            },
            { type: 'citizen', id: citizenId, name: req.user.name || 'Citizen' }
          );
        }
        eventLogged = true;
        await checkpointSessionIssue(
          lockedSession,
          lockToken,
          {
            issueKey: payload.issueKey,
            complaintId: savedDoc.complaintId,
            eventLogged: true,
            pipelineDispatched,
          },
          isDb
        );
      }

      // 5. Database-claimed background pipeline dispatch (prevents duplicate background jobs on retry)
      if (!pipelineDispatched) {
        let dispatchClaim = null;
        if (isDb) {
          dispatchClaim = await Complaint.findOneAndUpdate(
            { complaintId: savedDoc.complaintId, pipelineDispatchedAt: null },
            { $set: { pipelineDispatchedAt: new Date() } },
            { new: true }
          );
        } else if (!savedDoc.pipelineDispatchedAt) {
          savedDoc.pipelineDispatchedAt = new Date();
          dispatchClaim = savedDoc;
        }

        if (dispatchClaim) {
          try {
            setImmediate(() => {
              workflowOrchestrator.runAnalysisPipeline(savedDoc.complaintId).catch((err) =>
                console.error(`Pipeline error for ${savedDoc.complaintId}:`, err)
              );
            });
            pipelineDispatched = true;
          } catch (schedErr) {
            if (isDb) {
              await Complaint.findOneAndUpdate(
                { complaintId: savedDoc.complaintId },
                { $set: { pipelineDispatchedAt: null } }
              );
            } else {
              savedDoc.pipelineDispatchedAt = null;
            }
            throw schedErr;
          }
        } else {
          // Previously dispatched by another attempt or pre-existing claim
          pipelineDispatched = true;
        }

        await checkpointSessionIssue(
          lockedSession,
          lockToken,
          {
            issueKey: payload.issueKey,
            complaintId: savedDoc.complaintId,
            eventLogged,
            pipelineDispatched,
          },
          isDb
        );
      }
    }

    const finalComplaintIds = createdOrReusedComplaints.map((c) => c.complaintId);

    // 6. Finalize session strictly AFTER all expected complaints are persisted & linked
    if (isDb) {
      await IntakeConversation.findOneAndUpdate(
        { sessionId: cleanSessionId, submissionLockId: lockToken },
        {
          $set: {
            status: 'submitted',
            submissionStatus: 'submitted',
            submissionLockId: null,
            submissionError: null,
            submittedComplaintIds: finalComplaintIds,
          },
        },
        { new: true }
      );
    } else {
      lockedSession.status = 'submitted';
      lockedSession.submissionStatus = 'submitted';
      lockedSession.submissionLockId = null;
      lockedSession.submissionError = null;
      lockedSession.submittedComplaintIds = finalComplaintIds;
      await lockedSession.save();
    }
    lockAcquired = false;

    return res.status(201).json({
      success: true,
      alreadySubmitted: false,
      message:
        createdOrReusedComplaints.length > 1
          ? `${createdOrReusedComplaints.length} separate grievances created cleanly for distinct municipal issues.`
          : 'Complaint submitted successfully via AI Intake Assistant.',
      data: {
        sessionId: lockedSession.sessionId,
        submittedComplaintIds: finalComplaintIds,
        complaints: createdOrReusedComplaints,
      },
    });
  } catch (err) {
    if (lockAcquired && cleanSessionId && lockToken) {
      const nextSubStatus = createdOrReusedComplaints.length > 0 ? 'partial' : 'idle';
      try {
        if (isDbConnected()) {
          await IntakeConversation.findOneAndUpdate(
            { sessionId: cleanSessionId, submissionLockId: lockToken, status: { $ne: 'submitted' } },
            {
              $set: {
                submissionStatus: nextSubStatus,
                submissionLockId: null,
                submissionError: err?.message || 'Submission interrupted prior to completion.',
              },
            }
          );
        } else {
          const mem = memorySessionStore.get(cleanSessionId);
          if (mem && mem.submissionLockId === lockToken && mem.status !== 'submitted') {
            mem.submissionStatus = nextSubStatus;
            mem.submissionLockId = null;
            mem.submissionError = err?.message || 'Submission interrupted prior to completion.';
            await mem.save();
          }
        }
      } catch (releaseErr) {
        console.error('Failed to release submission lock cleanly:', releaseErr.message);
      }
    }
    next(err);
  }
}

module.exports = {
  createIntakeSession,
  getIntakeSession,
  handleIntakeMessage,
  updateIntakeSummary,
  claimGuestIntakeSession,
  confirmAndSubmitIntake,
};
