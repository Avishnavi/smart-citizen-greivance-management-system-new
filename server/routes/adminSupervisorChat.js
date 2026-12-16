'use strict';

const express = require('express');
const router = express.Router();
const { param, body } = require('express-validator');
const { validateRequest } = require('../middleware/validateRequest');
const { authenticateToken, requireRole } = require('../middleware/auth');
const controller = require('../controllers/adminSupervisorChatController');

const CHANNEL_ROLES = ['central_admin', 'department_supervisor'];

// GET /api/admin-supervisor-chat/supervisors (Central Admin only)
router.get(
  '/supervisors',
  authenticateToken,
  requireRole(['central_admin']),
  controller.listSupervisors
);

// GET /api/admin-supervisor-chat/threads (Central Admin or scoped Department Supervisor)
router.get(
  '/threads',
  authenticateToken,
  requireRole(CHANNEL_ROLES),
  controller.listThreads
);

// GET /api/admin-supervisor-chat/conversations/:supervisorId/messages
router.get(
  '/conversations/:supervisorId/messages',
  authenticateToken,
  requireRole(CHANNEL_ROLES),
  [param('supervisorId').trim().notEmpty().withMessage('Supervisor ID is required'), validateRequest],
  controller.getMessages
);

// POST /api/admin-supervisor-chat/conversations/:supervisorId/messages
router.post(
  '/conversations/:supervisorId/messages',
  authenticateToken,
  requireRole(CHANNEL_ROLES),
  [
    param('supervisorId').trim().notEmpty().withMessage('Supervisor ID is required'),
    body('message').trim().notEmpty().withMessage('Message text is required'),
    validateRequest,
  ],
  controller.postMessage
);

module.exports = router;
