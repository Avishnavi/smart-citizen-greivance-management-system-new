'use strict';

const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { authenticateToken } = require('../middleware/auth');

/**
 * Helper: Build role-scoped notification filter & enforce ownership.
 */
function resolveNotificationScope(user, targetParam) {
  if (!user) {
    return { authorized: false, status: 401, message: 'Authentication required.' };
  }

  if (user.role === 'citizen') {
    const matchesCitizen =
      targetParam === 'me' ||
      (user.citizenId && targetParam === user.citizenId) ||
      targetParam === user._id.toString();

    if (!matchesCitizen) {
      return {
        authorized: false,
        status: 403,
        message: 'Access denied. Citizens may only access their own notifications.',
      };
    }

    const citizenFilters = [{ userId: user._id, recipientRole: 'citizen' }];
    if (user.citizenId) {
      citizenFilters.push({ citizenId: user.citizenId, recipientRole: 'citizen' });
    }

    return {
      authorized: true,
      filter: { $or: citizenFilters },
    };
  }

  if (['central_admin', 'department_supervisor', 'department_employee'].includes(user.role)) {
    const matchesStaff = targetParam === 'me' || targetParam === user._id.toString();
    if (!matchesStaff) {
      return {
        authorized: false,
        status: 403,
        message: 'Access denied. You may only access your own notifications.',
      };
    }

    return {
      authorized: true,
      filter: {
        userId: user._id,
        recipientRole: user.role,
      },
    };
  }

  return {
    authorized: false,
    status: 403,
    message: 'Access denied.',
  };
}

// GET /api/notifications/me
router.get('/me', authenticateToken, async (req, res, next) => {
  try {
    const scope = resolveNotificationScope(req.user, 'me');
    if (!scope.authorized) {
      return res.status(scope.status).json({ success: false, message: scope.message });
    }

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(scope.filter).sort({ createdAt: -1 }).limit(30),
      Notification.countDocuments({ ...scope.filter, read: false }),
    ]);

    return res.json({
      success: true,
      unreadCount,
      count: notifications.length,
      data: notifications,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/notifications/:citizenId
router.get('/:citizenId', authenticateToken, async (req, res, next) => {
  try {
    const scope = resolveNotificationScope(req.user, req.params.citizenId);
    if (!scope.authorized) {
      return res.status(scope.status).json({ success: false, message: scope.message });
    }

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(scope.filter).sort({ createdAt: -1 }).limit(30),
      Notification.countDocuments({ ...scope.filter, read: false }),
    ]);

    return res.json({
      success: true,
      unreadCount,
      count: notifications.length,
      data: notifications,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', authenticateToken, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid notification ID.' });
    }

    const existing = await Notification.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Notification not found.' });
    }

    let isOwner = false;
    if (req.user.role === 'citizen') {
      isOwner =
        existing.recipientRole === 'citizen' &&
        ((existing.userId && existing.userId.toString() === req.user._id.toString()) ||
          (req.user.citizenId && existing.citizenId === req.user.citizenId));
    } else {
      isOwner =
        Boolean(existing.userId) &&
        existing.userId.toString() === req.user._id.toString() &&
        existing.recipientRole === req.user.role;
    }

    if (!isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You cannot modify another user’s notification.',
      });
    }

    existing.read = true;
    existing.readAt = new Date();
    await existing.save();

    return res.json({ success: true, data: existing });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/me/read-all
router.post('/me/read-all', authenticateToken, async (req, res, next) => {
  try {
    const scope = resolveNotificationScope(req.user, 'me');
    if (!scope.authorized) {
      return res.status(scope.status).json({ success: false, message: scope.message });
    }

    await Notification.updateMany(
      { ...scope.filter, read: false },
      { read: true, readAt: new Date() }
    );
    return res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/:citizenId/read-all
router.post('/:citizenId/read-all', authenticateToken, async (req, res, next) => {
  try {
    const scope = resolveNotificationScope(req.user, req.params.citizenId);
    if (!scope.authorized) {
      return res.status(scope.status).json({ success: false, message: scope.message });
    }

    await Notification.updateMany(
      { ...scope.filter, read: false },
      { read: true, readAt: new Date() }
    );
    return res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
