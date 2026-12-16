'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Department = require('../models/Department');
const Complaint = require('../models/Complaint');
const Notification = require('../models/Notification');
const AdminSupervisorMessage = require('../models/AdminSupervisorMessage');

function sanitizeMessage(msg) {
  return {
    _id: msg._id,
    adminId: msg.adminId,
    supervisorId: msg.supervisorId,
    departmentId: msg.departmentId,
    departmentName: msg.departmentName || '',
    complaintId: msg.complaintId || null,
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderRole: msg.senderRole,
    message: msg.message,
    attachments: msg.attachments || [],
    isInternal: true,
    readByAdmin: Boolean(msg.readByAdmin),
    readBySupervisor: Boolean(msg.readBySupervisor),
    readAt: msg.readAt || null,
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };
}

function validateAttachments(rawAttachments) {
  if (rawAttachments === undefined || rawAttachments === null) {
    return { valid: true, attachments: [] };
  }
  if (!Array.isArray(rawAttachments)) {
    return { valid: false, message: 'Attachments must be provided as an array of URLs.' };
  }
  if (rawAttachments.length > 10) {
    return { valid: false, message: 'Maximum of 10 attachments allowed per message.' };
  }

  const cleaned = [];
  for (const item of rawAttachments) {
    if (typeof item !== 'string') {
      return { valid: false, message: 'Each attachment must be a valid URL string.' };
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    const isSafe = /^https?:\/\/[^\s]+$/i.test(trimmed) || trimmed.startsWith('/uploads/');
    if (!isSafe || trimmed.length > 1000) {
      return {
        valid: false,
        message: 'Attachments must use valid http(s) URLs or uploaded file paths.',
      };
    }
    if (!cleaned.includes(trimmed)) cleaned.push(trimmed);
  }
  return { valid: true, attachments: cleaned };
}

/**
 * Authorize caller for a specific supervisor's Admin-Supervisor 1-to-1 channel.
 */
async function authorizeChannelAccess(reqUser, targetSupervisorId) {
  if (!reqUser) {
    return { authorized: false, status: 401, message: 'Authentication required.' };
  }

  if (!['central_admin', 'department_supervisor'].includes(reqUser.role)) {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. Admin–Supervisor Communication is restricted to Central Admin and Department Supervisors.',
    };
  }

  if (!mongoose.Types.ObjectId.isValid(targetSupervisorId)) {
    return { authorized: false, status: 400, message: 'Invalid supervisor ID.' };
  }

  if (
    reqUser.role === 'department_supervisor' &&
    reqUser._id.toString() !== targetSupervisorId.toString()
  ) {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. Supervisors can only access their own Admin–Supervisor conversation.',
    };
  }

  const supervisor = await User.findOne({
    _id: targetSupervisorId,
    role: 'department_supervisor',
    active: true,
  })
    .select('_id name role departmentId departmentName designation active')
    .lean();

  if (!supervisor) {
    return {
      authorized: false,
      status: 404,
      message: 'Active department supervisor not found.',
    };
  }

  return { authorized: true, supervisor };
}

/**
 * GET /api/admin-supervisor-chat/supervisors
 * Central Admin only: lists all active department supervisors with unread indicators.
 */
async function listSupervisors(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.user.role !== 'central_admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only Central Admin can list all department supervisors.',
      });
    }

    const supervisors = await User.find({
      role: 'department_supervisor',
      active: true,
    })
      .select('_id name role departmentId departmentName designation employeeId')
      .sort({ departmentName: 1, name: 1 })
      .lean();

    const deptIds = [
      ...new Set(supervisors.map((s) => s.departmentId?.toString()).filter(Boolean)),
    ];
    const deptDocs =
      deptIds.length > 0
        ? await Department.find({ _id: { $in: deptIds } }).select('_id name code').lean()
        : [];
    const deptMap = new Map(deptDocs.map((d) => [d._id.toString(), d]));

    const summaries = await Promise.all(
      supervisors.map(async (sup) => {
        const msgQuery = {
          adminId: req.user._id,
          supervisorId: sup._id,
        };
        const [unreadCount, lastMsg] = await Promise.all([
          AdminSupervisorMessage.countDocuments({
            ...msgQuery,
            senderRole: 'department_supervisor',
            readByAdmin: false,
          }),
          AdminSupervisorMessage.findOne(msgQuery)
            .sort({ createdAt: -1, _id: -1 })
            .select('message senderName senderRole complaintId createdAt')
            .lean(),
        ]);

        const deptDoc = sup.departmentId ? deptMap.get(sup.departmentId.toString()) : null;
        return {
          supervisorId: sup._id,
          name: sup.name,
          designation: sup.designation || 'Department Supervisor',
          employeeId: sup.employeeId || '',
          departmentId: sup.departmentId,
          departmentName: deptDoc?.name || sup.departmentName || 'Department',
          departmentCode: deptDoc?.code || '',
          unreadCount,
          lastMessageSnippet: lastMsg?.message
            ? lastMsg.message.length > 75
              ? lastMsg.message.substring(0, 72) + '...'
              : lastMsg.message
            : '',
          lastMessageAt: lastMsg?.createdAt || null,
          lastMessageBy: lastMsg?.senderName || '',
        };
      })
    );

    return res.json({
      success: true,
      count: summaries.length,
      data: summaries,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin-supervisor-chat/threads
 * - Central Admin: returns supervisor threads (same scoped list).
 * - Department Supervisor: returns ONLY their own 1-to-1 channel(s) with active Central Admin(s).
 * - Citizens & employees: 403.
 */
async function listThreads(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.user.role === 'central_admin') {
      return listSupervisors(req, res, next);
    }
    if (req.user.role !== 'department_supervisor') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only Central Admin and Department Supervisors can view Admin–Supervisor threads.',
      });
    }

    const admins = await User.find({
      role: 'central_admin',
      active: true,
    })
      .select('_id name designation')
      .sort({ name: 1 })
      .lean();

    const threads = await Promise.all(
      admins.map(async (adm) => {
        const msgQuery = {
          adminId: adm._id,
          supervisorId: req.user._id,
        };
        const [unreadCount, lastMsg] = await Promise.all([
          AdminSupervisorMessage.countDocuments({
            ...msgQuery,
            senderRole: 'central_admin',
            readBySupervisor: false,
          }),
          AdminSupervisorMessage.findOne(msgQuery)
            .sort({ createdAt: -1, _id: -1 })
            .select('message senderName senderRole complaintId createdAt')
            .lean(),
        ]);

        return {
          adminId: adm._id,
          adminName: adm.name,
          adminDesignation: adm.designation || 'Central Administrator',
          supervisorId: req.user._id,
          departmentId: req.user.departmentId,
          departmentName: req.user.departmentName || '',
          unreadCount,
          lastMessageSnippet: lastMsg?.message
            ? lastMsg.message.length > 75
              ? lastMsg.message.substring(0, 72) + '...'
              : lastMsg.message
            : '',
          lastMessageAt: lastMsg?.createdAt || null,
          lastMessageBy: lastMsg?.senderName || '',
        };
      })
    );

    const totalUnread = threads.reduce((acc, t) => acc + t.unreadCount, 0);
    return res.json({
      success: true,
      unreadCount: totalUnread,
      count: threads.length,
      data: threads,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin-supervisor-chat/conversations/:supervisorId/messages
 * Retrieves chronological 1-to-1 messages between Central Admin and the specified supervisor.
 */
async function getMessages(req, res, next) {
  try {
    const auth = await authorizeChannelAccess(req.user, req.params.supervisorId);
    if (!auth.authorized) {
      return res.status(auth.status).json({ success: false, message: auth.message });
    }

    const supervisor = auth.supervisor;
    let adminIdFilter = null;

    if (req.user.role === 'central_admin') {
      adminIdFilter = req.user._id;
    } else if (req.query.adminId && typeof req.query.adminId === 'string') {
      if (!mongoose.Types.ObjectId.isValid(req.query.adminId.trim())) {
        return res.status(400).json({ success: false, message: 'Invalid adminId parameter.' });
      }
      adminIdFilter = new mongoose.Types.ObjectId(req.query.adminId.trim());
    }

    const query = { supervisorId: supervisor._id };
    if (adminIdFilter) {
      query.adminId = adminIdFilter;
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const skip = (page - 1) * limit;

    const [total, rawMessages] = await Promise.all([
      AdminSupervisorMessage.countDocuments(query),
      AdminSupervisorMessage.find(query)
        .sort({ createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    // Mark incoming messages from the other party as read unless markRead=false
    if (req.query.markRead !== 'false') {
      const now = new Date();
      if (req.user.role === 'central_admin') {
        await AdminSupervisorMessage.updateMany(
          {
            ...query,
            senderRole: 'department_supervisor',
            readByAdmin: false,
          },
          { readByAdmin: true, readAt: now }
        );
      } else {
        await AdminSupervisorMessage.updateMany(
          {
            ...query,
            senderRole: 'central_admin',
            readBySupervisor: false,
          },
          { readBySupervisor: true, readAt: now }
        );
      }
    }

    return res.json({
      success: true,
      supervisor: {
        supervisorId: supervisor._id,
        name: supervisor.name,
        departmentId: supervisor.departmentId,
        departmentName: supervisor.departmentName || '',
      },
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 1,
      },
      data: rawMessages.map(sanitizeMessage),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin-supervisor-chat/conversations/:supervisorId/messages
 * Sends an internal 1-to-1 message between Central Admin and the specified supervisor.
 */
async function postMessage(req, res, next) {
  try {
    const auth = await authorizeChannelAccess(req.user, req.params.supervisorId);
    if (!auth.authorized) {
      return res.status(auth.status).json({ success: false, message: auth.message });
    }

    const supervisor = auth.supervisor;
    let targetAdmin = null;

    if (req.user.role === 'central_admin') {
      targetAdmin = req.user;
    } else {
      const requestedAdminId = req.body.adminId;
      if (requestedAdminId) {
        if (!mongoose.Types.ObjectId.isValid(String(requestedAdminId))) {
          return res.status(400).json({ success: false, message: 'Invalid adminId.' });
        }
        targetAdmin = await User.findOne({
          _id: requestedAdminId,
          role: 'central_admin',
          active: true,
        })
          .select('_id name role active')
          .lean();
      } else {
        targetAdmin = await User.findOne({
          role: 'central_admin',
          active: true,
        })
          .select('_id name role active')
          .lean();
      }

      if (!targetAdmin) {
        return res.status(404).json({
          success: false,
          message: 'Active Central Admin recipient not found.',
        });
      }
    }

    if (!supervisor.departmentId) {
      return res.status(400).json({
        success: false,
        message: 'Target supervisor has no assigned department.',
      });
    }

    const rawMessage = req.body.message;
    if (!rawMessage || typeof rawMessage !== 'string' || rawMessage.trim().length === 0) {
      return res.status(400).json({ success: false, message: 'Message text is required.' });
    }
    const cleanMessage = rawMessage.trim();
    if (cleanMessage.length > 3000) {
      return res.status(400).json({
        success: false,
        message: 'Message text exceeds the 3000 character limit.',
      });
    }

    const attachmentCheck = validateAttachments(req.body.attachments);
    if (!attachmentCheck.valid) {
      return res.status(400).json({ success: false, message: attachmentCheck.message });
    }

    // Optional complaint reference validation (purely metadata; no chat permission escalation)
    let validComplaintId = null;
    if (req.body.complaintId && typeof req.body.complaintId === 'string' && req.body.complaintId.trim()) {
      const cleanCmpId = req.body.complaintId.trim();
      const cmp = await Complaint.findOne({ complaintId: cleanCmpId }).select('complaintId').lean();
      if (!cmp) {
        return res.status(404).json({
          success: false,
          message: `Referenced complaint "${cleanCmpId}" not found.`,
        });
      }
      validComplaintId = cmp.complaintId;
    }

    const deptDoc = await Department.findById(supervisor.departmentId).select('name').lean();
    const deptName = deptDoc?.name || supervisor.departmentName || '';

    const isSenderAdmin = req.user.role === 'central_admin';
    const created = await AdminSupervisorMessage.create({
      adminId: targetAdmin._id,
      supervisorId: supervisor._id,
      departmentId: supervisor.departmentId,
      departmentName: deptName,
      complaintId: validComplaintId,
      senderId: req.user._id,
      senderName: req.user.name || (isSenderAdmin ? 'Central Admin' : 'Department Supervisor'),
      senderRole: req.user.role,
      message: cleanMessage,
      attachments: attachmentCheck.attachments,
      isInternal: true,
      readByAdmin: isSenderAdmin,
      readBySupervisor: !isSenderAdmin,
    });

    // Non-blocking notification strictly to the single intended recipient (never citizens/employees/other supervisors)
    try {
      const snippet = cleanMessage.length > 80 ? cleanMessage.substring(0, 77) + '...' : cleanMessage;
      const recipientId = isSenderAdmin ? supervisor._id : targetAdmin._id;
      const recipientRole = isSenderAdmin ? 'department_supervisor' : 'central_admin';
      const senderLabel = isSenderAdmin
        ? `Central Admin (${req.user.name || 'Admin'})`
        : `${req.user.name || 'Supervisor'} (${deptName})`;

      await Notification.create({
        citizenId: 'staff-notification',
        userId: recipientId,
        recipientRole,
        complaintId: validComplaintId,
        taskId: null,
        title: validComplaintId
          ? `Admin–Supervisor Note (${validComplaintId})`
          : 'Admin–Supervisor Internal Message',
        message: `${senderLabel}: "${snippet}"`,
        type: 'reminder',
      });
    } catch (notifErr) {
      console.error('Non-blocking Admin-Supervisor notification error:', notifErr.message);
    }

    return res.status(201).json({
      success: true,
      message: 'Internal message sent successfully.',
      data: sanitizeMessage(created),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listSupervisors,
  listThreads,
  getMessages,
  postMessage,
  authorizeChannelAccess,
};
