'use strict';

const express = require('express');
const router = express.Router();
const { param, body } = require('express-validator');
const { validateRequest } = require('../middleware/validateRequest');
const { authenticateToken, optionalAuth, requireRole } = require('../middleware/auth');
const controller = require('../controllers/announcementController');

// GET /api/announcements/public (Public & Citizen-scoped active announcements)
router.get('/public', optionalAuth, controller.getPublicAnnouncements);

// GET /api/announcements/admin (Central Admin only: published, scheduled, expired, deactivated, pending/rejected)
router.get(
  '/admin',
  authenticateToken,
  requireRole(['central_admin']),
  controller.getAdminAnnouncements
);

// GET /api/announcements/supervisor (Department Supervisor only: own submitted announcements)
router.get(
  '/supervisor',
  authenticateToken,
  requireRole(['department_supervisor']),
  controller.getSupervisorAnnouncements
);

// POST /api/announcements/supervisor (Department Supervisor only: submit department notice for approval)
router.post(
  '/supervisor',
  authenticateToken,
  requireRole(['department_supervisor']),
  [
    body('title').trim().notEmpty().withMessage('Title is required'),
    body('description').trim().notEmpty().withMessage('Description is required'),
    validateRequest,
  ],
  controller.createSupervisorAnnouncement
);

// PATCH /api/announcements/supervisor/:id (Department Supervisor only: edit/resubmit own notice -> Pending Approval)
router.patch(
  '/supervisor/:id',
  authenticateToken,
  requireRole(['department_supervisor']),
  [param('id').trim().notEmpty().withMessage('Announcement ID is required'), validateRequest],
  controller.updateSupervisorAnnouncement
);

// POST /api/announcements (Central Admin only)
router.post(
  '/',
  authenticateToken,
  requireRole(['central_admin']),
  [
    body('title').trim().notEmpty().withMessage('Title is required'),
    body('description').trim().notEmpty().withMessage('Description is required'),
    validateRequest,
  ],
  controller.createAnnouncement
);

// PATCH /api/announcements/:id/approve (Central Admin only)
router.patch(
  '/:id/approve',
  authenticateToken,
  requireRole(['central_admin']),
  [param('id').trim().notEmpty().withMessage('Announcement ID is required'), validateRequest],
  controller.approveAnnouncement
);

// PATCH /api/announcements/:id/reject (Central Admin only)
router.patch(
  '/:id/reject',
  authenticateToken,
  requireRole(['central_admin']),
  [
    param('id').trim().notEmpty().withMessage('Announcement ID is required'),
    body('rejectionReason').trim().notEmpty().withMessage('Rejection reason is required'),
    validateRequest,
  ],
  controller.rejectAnnouncement
);

// PATCH /api/announcements/:id (Central Admin only: edit or reactivate/deactivate)
router.patch(
  '/:id',
  authenticateToken,
  requireRole(['central_admin']),
  [param('id').trim().notEmpty().withMessage('Announcement ID is required'), validateRequest],
  controller.updateAnnouncement
);

// PATCH /api/announcements/:id/deactivate (Central Admin only)
router.patch(
  '/:id/deactivate',
  authenticateToken,
  requireRole(['central_admin']),
  [param('id').trim().notEmpty().withMessage('Announcement ID is required'), validateRequest],
  controller.deactivateAnnouncement
);

module.exports = router;
