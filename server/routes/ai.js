'use strict';

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { body, param } = require('express-validator');
const { validateRequest } = require('../middleware/validateRequest');
const { authenticateToken, requireRole, optionalAuth } = require('../middleware/auth');
const Complaint = require('../models/Complaint');
const { checkDuplicate } = require('../services/duplicateDetectionService');
const { understandGrievance } = require('../services/grievanceUnderstandingService');
const intakeController = require('../controllers/intakeController');

// Dedicated abuse protection for guest & citizen intake endpoints
const intakeSessionCreateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many intake sessions created. Please wait before starting another chat.' },
});

const intakeTurnLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many conversational intake requests. Please slow down.' },
});

// ── Conversational Grievance Intake AI Routes (Isolated Guest + Authenticated Citizen) ──

router.post(
  '/intake/session',
  intakeSessionCreateLimiter,
  optionalAuth,
  [
    body('preferredLanguage')
      .optional()
      .isIn(['auto', 'English', 'Tamil', 'Tanglish'])
      .withMessage('Invalid preferredLanguage'),
    validateRequest,
  ],
  intakeController.createIntakeSession
);

router.get(
  '/intake/session/:sessionId',
  intakeTurnLimiter,
  optionalAuth,
  [param('sessionId').trim().notEmpty().isLength({ max: 100 }).withMessage('Valid sessionId is required'), validateRequest],
  intakeController.getIntakeSession
);

router.post(
  '/intake/message',
  intakeTurnLimiter,
  optionalAuth,
  [
    body('sessionId').trim().notEmpty().isLength({ max: 100 }).withMessage('Valid sessionId is required'),
    body('message').trim().notEmpty().isLength({ max: 3000 }).withMessage('Message must be 1-3000 characters'),
    body('inputModality')
      .optional()
      .isIn(['text', 'voice', 'chat', 'chip', 'edit'])
      .withMessage('Invalid inputModality'),
    body('preferredLanguage')
      .optional()
      .isIn(['auto', 'English', 'Tamil', 'Tanglish'])
      .withMessage('Invalid preferredLanguage'),
    body('attachments')
      .optional()
      .isArray({ max: 8 })
      .withMessage('At most 8 attachments are allowed per message'),
    validateRequest,
  ],
  intakeController.handleIntakeMessage
);

router.patch(
  '/intake/session/:sessionId',
  intakeTurnLimiter,
  optionalAuth,
  [
    param('sessionId').trim().notEmpty().isLength({ max: 100 }).withMessage('Valid sessionId is required'),
    body('description').optional().isString().isLength({ max: 3000 }).withMessage('Description exceeds maximum length'),
    body('duration').optional().isString().isLength({ max: 300 }).withMessage('Duration exceeds maximum length'),
    body('impact').optional().isString().isLength({ max: 500 }).withMessage('Impact exceeds maximum length'),
    body('preferredLanguage')
      .optional()
      .isIn(['auto', 'English', 'Tamil', 'Tanglish'])
      .withMessage('Invalid preferredLanguage'),
    validateRequest,
  ],
  intakeController.updateIntakeSummary
);

router.post(
  '/intake/claim',
  intakeTurnLimiter,
  authenticateToken,
  requireRole(['citizen']),
  [
    body('sessionId').trim().notEmpty().isLength({ max: 100 }).withMessage('sessionId is required'),
    body('guestToken').trim().isLength({ min: 32, max: 256 }).withMessage('Valid guestToken is required'),
    validateRequest,
  ],
  intakeController.claimGuestIntakeSession
);

router.post(
  '/intake/submit',
  intakeTurnLimiter,
  authenticateToken,
  requireRole(['citizen']),
  [
    body('sessionId').trim().notEmpty().isLength({ max: 100 }).withMessage('sessionId is required'),
    body('confirmedByCitizen').isBoolean().withMessage('confirmedByCitizen boolean is required'),
    validateRequest,
  ],
  intakeController.confirmAndSubmitIntake
);

// POST /api/ai/preview-analysis
// Runs unified multilingual understanding + classification/duplicate/priority/routing preview
// Accessible to guests for draft preview without mutating DB or exposing private data
router.post('/preview-analysis', async (req, res, next) => {
  try {
    const {
      description = '',
      originalText = '',
      location,
      imageUrls = [],
      hasVoice = false,
      inputModality,
      language = 'auto',
      intakeState = null,
    } = req.body || {};

    const inputText = (typeof originalText === 'string' && originalText.trim()) || description;
    if (!inputText || typeof inputText !== 'string' || !inputText.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Complaint description text or voice transcript is required for analysis.',
      });
    }

    const startTime = Date.now();
    const hasStructuredIntake = Boolean(intakeState && typeof intakeState === 'object');

    // 1. Unified Understanding + Classification + Priority + Department Recommendation
    const pipeline = await understandGrievance({
      text: inputText,
      inputModality: inputModality || (hasVoice ? 'voice' : 'text'),
      language,
      location: location || null,
      attachments: imageUrls,
      hasVoice: Boolean(hasVoice),
      currentState: hasStructuredIntake ? intakeState : undefined,
      preserveStructuredState: hasStructuredIntake,
      includeAssessment: true,
    });

    const classification = pipeline.classification;
    const priority = pipeline.priority;
    const departments = pipeline.departments;

    // 2. Duplicate Detection against recent active complaints (returns only non-PII match summary)
    let duplicate = { isDuplicate: false, duplicateLevel: 'none', recommendation: 'No duplicate detected.' };
    const isDbReady = require('mongoose').connection.readyState === 1;
    if (isDbReady && location && location.latitude && location.longitude) {
      const recentComplaints = await Complaint.find({
        status: { $nin: ['CLOSED', 'REJECTED'] },
        createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
      })
        .select('complaintId description category location status createdAt')
        .limit(50);

      duplicate = await checkDuplicate(
        pipeline.normalizedText || inputText,
        location,
        recentComplaints,
        {
          category: classification.category,
          subcategory: classification.subcategory,
        }
      );
    }

    const processingTimeMs = Date.now() - startTime;

    res.json({
      success: true,
      data: {
        understanding: pipeline.understanding,
        extractedState: pipeline.extractedState,
        classification,
        duplicate,
        priority,
        departments,
        processingTimeMs,
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
