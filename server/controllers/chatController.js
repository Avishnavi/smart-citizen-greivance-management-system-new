'use strict';

/**
 * chatController.js
 * Official Department-Wise Citizen–Department Chat Controller.
 * Provides authenticated, department-scoped messaging with role-based access control,
 * task association, internal staff notes, and non-blocking notifications.
 */

const mongoose = require('mongoose');
const Complaint = require('../models/Complaint');
const ComplaintTask = require('../models/ComplaintTask');
const ComplaintMessage = require('../models/ComplaintMessage');
const DepartmentChatGroup = require('../models/DepartmentChatGroup');
const Department = require('../models/Department');
const User = require('../models/User');
const Notification = require('../models/Notification');

// ─── Helper: Find Complaint by ID or Ticket Reference ──────────────────────────

async function findComplaint(id) {
  if (!id || typeof id !== 'string') return null;
  const cleanId = id.trim();

  let complaint = await Complaint.findOne({ complaintId: cleanId });
  if (!complaint && mongoose.Types.ObjectId.isValid(cleanId)) {
    complaint = await Complaint.findById(cleanId);
  }
  return complaint;
}

// ─── Helper: Find Department by ObjectId, Code, or Name ────────────────────────

async function findDepartment(deptId) {
  if (!deptId || typeof deptId !== 'string') return null;
  const cleanId = deptId.trim();

  if (mongoose.Types.ObjectId.isValid(cleanId)) {
    const dept = await Department.findById(cleanId);
    if (dept) return dept;
  }

  return Department.findOne({
    $or: [{ code: cleanId }, { name: cleanId }],
  });
}

// ─── Helper: Verify Complaint-Department Association ─────────────────────────

async function verifyDepartmentAssociation(complaint, department) {
  const deptObjectIdStr = department._id.toString();

  // 1. Primary department check
  if (
    complaint.departments?.primary?.departmentId &&
    complaint.departments.primary.departmentId.toString() === deptObjectIdStr
  ) {
    return true;
  }

  // 2. Supporting departments check
  if (
    Array.isArray(complaint.departments?.supporting) &&
    complaint.departments.supporting.some(
      (d) => d.departmentId && d.departmentId.toString() === deptObjectIdStr
    )
  ) {
    return true;
  }

  // 3. Routing department check (compatibility)
  if (
    complaint.routing?.departmentId &&
    complaint.routing.departmentId.toString() === deptObjectIdStr
  ) {
    return true;
  }

  // 4. ComplaintTask department check
  const taskExists = await ComplaintTask.exists({
    complaintId: complaint.complaintId,
    departmentId: department._id,
  });

  return Boolean(taskExists);
}

// ─── Helper: Role-Based Authorization Check ──────────────────────────────────

async function authorizeChatAccess(user, complaint, department) {
  if (!user) {
    return { authorized: false, status: 401, message: 'Authentication required.' };
  }

  const role = user.role;
  const deptObjectIdStr = department._id.toString();

  // 1. Citizens are strictly blocked from Official Department Chat
  if (role === 'citizen') {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. Citizens cannot access Official Department Chat.',
    };
  }

  // 2. Central Admin authorization (Existing municipality-wide oversight)
  if (role === 'central_admin') {
    return { authorized: true, role, isAdmin: true, canSendInternal: true };
  }

  // 3. Department Supervisor authorization (Own department only)
  if (role === 'department_supervisor') {
    const userDeptId = user.departmentId ? user.departmentId.toString() : null;
    if (!userDeptId || userDeptId !== deptObjectIdStr) {
      return {
        authorized: false,
        status: 403,
        message:
          'Access denied. Department supervisors can only access conversations for their assigned department.',
      };
    }
    return { authorized: true, role, isSupervisor: true, canSendInternal: true };
  }

  // 4. Department Employee authorization (Own department + explicitly assigned task(s) only)
  if (role === 'department_employee') {
    const userDeptId = user.departmentId ? user.departmentId.toString() : null;
    if (!userDeptId || userDeptId !== deptObjectIdStr) {
      return {
        authorized: false,
        status: 403,
        message: 'Access denied. You do not belong to this department.',
      };
    }

    // Verify assigned employee ID on task (strictly by ID, not by name fallback)
    const assignedTasks = await ComplaintTask.find({
      complaintId: complaint.complaintId,
      departmentId: department._id,
      assignedEmployeeId: user._id,
    })
      .select('taskId departmentId departmentName assignedEmployeeId')
      .lean();

    if (!assignedTasks || assignedTasks.length === 0) {
      return {
        authorized: false,
        status: 403,
        message:
          'Access denied. Field employees can only access conversations for tasks explicitly assigned to them.',
      };
    }

    return {
      authorized: true,
      role,
      isEmployee: true,
      canSendInternal: true,
      assignedTask: assignedTasks[0],
      assignedTaskIds: assignedTasks.map((t) => t.taskId),
    };
  }

  return {
    authorized: false,
    status: 403,
    message: `Access denied. Role "${role}" is not authorized for department chat.`,
  };
}

// ─── Helper: Non-Blocking Internal Notification Dispatcher ────────────────────

async function dispatchChatNotification({ complaint, department, message, sender, taskId }) {
  try {
    const cleanSnippet =
      message.message.length > 80
        ? message.message.substring(0, 77) + '...'
        : message.message;

    const senderIdStr = sender?._id ? sender._id.toString() : null;
    const recipientsMap = new Map();

    const enqueueRecipient = ({ userId, recipientRole, title, body, targetTaskId }) => {
      if (!userId) return;
      const key = userId.toString();
      if (senderIdStr && key === senderIdStr) return;
      if (recipientsMap.has(key)) return;

      recipientsMap.set(key, {
        citizenId: complaint.citizenId || 'staff-notification',
        userId,
        recipientRole,
        complaintId: complaint.complaintId,
        taskId: targetTaskId || taskId || null,
        title,
        message: body,
        type: 'reminder',
      });
    };

    if (sender.role === 'department_supervisor') {
      // Supervisor sent internal message: notify assigned employee(s) in this department
      const taskQuery = {
        complaintId: complaint.complaintId,
        departmentId: department._id,
        assignedEmployeeId: { $ne: null },
      };
      if (taskId) {
        taskQuery.taskId = taskId;
      }

      const targetTasks = await ComplaintTask.find(taskQuery).select('taskId assignedEmployeeId').lean();
      const candidateEmpIds = [
        ...new Set(targetTasks.map((t) => t.assignedEmployeeId?.toString()).filter(Boolean)),
      ];

      if (candidateEmpIds.length > 0) {
        const activeEmployees = await User.find({
          _id: { $in: candidateEmpIds },
          departmentId: department._id,
          role: 'department_employee',
          active: true,
        })
          .select('_id')
          .lean();

        const activeEmpSet = new Set(activeEmployees.map((u) => u._id.toString()));
        for (const t of targetTasks) {
          const empIdStr = t.assignedEmployeeId?.toString();
          if (empIdStr && activeEmpSet.has(empIdStr)) {
            enqueueRecipient({
              userId: t.assignedEmployeeId,
              recipientRole: 'department_employee',
              targetTaskId: t.taskId,
              title: `Department Chat - ${t.taskId || complaint.complaintId}`,
              body: `${sender.name} (${department.name} Supervisor): "${cleanSnippet}"`,
            });
          }
        }
      }
    } else if (sender.role === 'department_employee') {
      // Employee replied: notify active supervisor(s) in the same department
      const supervisors = await User.find({
        departmentId: department._id,
        role: 'department_supervisor',
        active: true,
      })
        .select('_id')
        .lean();

      for (const sup of supervisors) {
        enqueueRecipient({
          userId: sup._id,
          recipientRole: 'department_supervisor',
          title: `Department Chat - ${taskId || complaint.complaintId}`,
          body: `${sender.name} (${department.name}): "${cleanSnippet}"`,
        });
      }
    } else if (sender.role === 'central_admin') {
      // Central Admin internal oversight directive: notify active supervisor(s) of target department
      const supervisors = await User.find({
        departmentId: department._id,
        role: 'department_supervisor',
        active: true,
      })
        .select('_id')
        .lean();

      for (const sup of supervisors) {
        enqueueRecipient({
          userId: sup._id,
          recipientRole: 'department_supervisor',
          title: `Admin Directive - ${complaint.complaintId}`,
          body: `${sender.name} issued directive: "${cleanSnippet}"`,
        });
      }

      // If targeting a specific task with an active assigned employee in this department, notify them too
      if (taskId) {
        const task = await ComplaintTask.findOne({
          taskId,
          complaintId: complaint.complaintId,
          departmentId: department._id,
          assignedEmployeeId: { $ne: null },
        })
          .select('taskId assignedEmployeeId')
          .lean();

        if (task?.assignedEmployeeId) {
          const emp = await User.findOne({
            _id: task.assignedEmployeeId,
            departmentId: department._id,
            role: 'department_employee',
            active: true,
          })
            .select('_id')
            .lean();

          if (emp) {
            enqueueRecipient({
              userId: emp._id,
              recipientRole: 'department_employee',
              targetTaskId: task.taskId,
              title: `Admin Directive - ${task.taskId}`,
              body: `${sender.name} issued directive: "${cleanSnippet}"`,
            });
          }
        }
      }
    }

    const notificationsToInsert = Array.from(recipientsMap.values());
    if (notificationsToInsert.length > 0) {
      await Notification.insertMany(notificationsToInsert);
    }
  } catch (err) {
    // Non-blocking: log error without interrupting the message response
    console.error('Non-blocking chat notification error:', err.message);
  }
}

// ─── Helper: Sanitize Message Output ─────────────────────────────────────────

function sanitizeMessage(msg) {
  return {
    _id: msg._id,
    complaintId: msg.complaintId,
    taskId: msg.taskId || null,
    groupId: msg.groupId || null,
    conversationType: msg.conversationType || (msg.groupId ? 'group' : msg.taskId ? 'task' : 'department'),
    departmentId: msg.departmentId || null,
    departmentName: msg.departmentName || '',
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderRole: msg.senderRole,
    messageType: msg.messageType,
    message: msg.message,
    attachments: msg.attachments || [],
    isInternal: Boolean(msg.isInternal),
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };
}

// ─── Helper: Attachment Validation ───────────────────────────────────────────

function validateAttachmentsPayload(rawAttachments) {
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
    const isSafeUrl = /^https?:\/\/[^\s]+$/i.test(trimmed) || trimmed.startsWith('/uploads/');
    if (!isSafeUrl || trimmed.length > 1000) {
      return {
        valid: false,
        message: 'Attachments must use valid http(s) URLs or uploaded file paths.',
      };
    }
    if (!cleaned.includes(trimmed)) {
      cleaned.push(trimmed);
    }
  }

  return { valid: true, attachments: cleaned };
}

// ─── Helper: Resolve Unique Associated Departments for a Complaint ───────────

async function resolveComplaintDepartmentsMap(complaint) {
  const departmentMap = new Map();

  if (complaint.departments?.primary?.departmentId) {
    const dId = complaint.departments.primary.departmentId.toString();
    departmentMap.set(dId, {
      departmentId: complaint.departments.primary.departmentId,
      departmentName: complaint.departments.primary.departmentName,
      isPrimary: true,
      reason: complaint.departments.primary.reason || '',
    });
  }

  if (Array.isArray(complaint.departments?.supporting)) {
    for (const sup of complaint.departments.supporting) {
      if (sup.departmentId) {
        const dId = sup.departmentId.toString();
        if (!departmentMap.has(dId)) {
          departmentMap.set(dId, {
            departmentId: sup.departmentId,
            departmentName: sup.departmentName,
            isPrimary: false,
            reason: sup.reason || '',
          });
        }
      }
    }
  }

  if (complaint.routing?.departmentId) {
    const rId = complaint.routing.departmentId.toString();
    if (!departmentMap.has(rId)) {
      departmentMap.set(rId, {
        departmentId: complaint.routing.departmentId,
        departmentName: complaint.routing.departmentName,
        isPrimary: true,
        reason: complaint.routing.routingReason || '',
      });
    }
  }

  const tasks = await ComplaintTask.find({ complaintId: complaint.complaintId })
    .select('taskId departmentId departmentName status assignedEmployeeId assignedEmployeeName')
    .lean();

  for (const t of tasks) {
    if (t.departmentId) {
      const tId = t.departmentId.toString();
      if (!departmentMap.has(tId)) {
        departmentMap.set(tId, {
          departmentId: t.departmentId,
          departmentName: t.departmentName,
          isPrimary: false,
          reason: '',
        });
      }
    }
  }

  return { departmentMap, tasks };
}

// ─── Controller: GET /api/complaints/:id/departments/:deptId/messages ────────

/**
 * Retrieve messages for a specific department under a complaint.
 * Enforces role-based visibility, pagination, and chronological sorting.
 */
async function getDepartmentMessages(req, res, next) {
  try {
    const { id, deptId } = req.params;

    // 1. Locate Complaint
    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    // 2. Locate Department
    const department = await findDepartment(deptId);
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found.' });
    }

    // 3. Verify Complaint-Department Association
    const isAssociated = await verifyDepartmentAssociation(complaint, department);
    if (!isAssociated) {
      return res.status(400).json({
        success: false,
        message: 'Department is not associated with or assigned to this complaint.',
      });
    }

    // 4. Authorize User
    const authResult = await authorizeChatAccess(req.user, complaint, department);
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ success: false, message: authResult.message });
    }

    // 5. Build Query (Department/task messages only; exclude cross-department group threads)
    const query = {
      complaintId: complaint.complaintId,
      departmentId: department._id,
      groupId: null,
    };

    if (req.query.internalOnly === 'true') {
      query.isInternal = true;
    }

    if (req.user.role === 'department_employee') {
      const assignedTaskIds = authResult.assignedTaskIds || [];
      if (req.query.taskId && typeof req.query.taskId === 'string') {
        const requestedTaskId = req.query.taskId.trim();
        if (!assignedTaskIds.includes(requestedTaskId)) {
          return res.status(403).json({
            success: false,
            message: 'Access denied. You can only view messages for tasks assigned to you.',
          });
        }
        query.taskId = requestedTaskId;
      } else {
        query.$or = [{ taskId: { $in: assignedTaskIds } }, { taskId: null }];
      }
    } else if (req.query.taskId && typeof req.query.taskId === 'string') {
      query.taskId = req.query.taskId.trim();
    }

    // 6. Pagination & Chronological Ordering
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const [total, rawMessages] = await Promise.all([
      ComplaintMessage.countDocuments(query),
      ComplaintMessage.find(query)
        .sort({ createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    return res.json({
      success: true,
      complaintId: complaint.complaintId,
      department: {
        id: department._id,
        name: department.name,
        code: department.code,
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

// ─── Controller: POST /api/complaints/:id/departments/:deptId/messages ───────

/**
 * Send an official message or internal note for a specific department under a complaint.
 * Enforces role-based permissions, derives identity from req.user (anti-spoofing),
 * associates task when applicable, and triggers notifications without mutating workflow.
 */
async function postDepartmentMessage(req, res, next) {
  try {
    const { id, deptId } = req.params;

    // 1. Locate Complaint
    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    // 2. Locate Department
    const department = await findDepartment(deptId);
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found.' });
    }

    // 3. Verify Complaint-Department Association
    const isAssociated = await verifyDepartmentAssociation(complaint, department);
    if (!isAssociated) {
      return res.status(400).json({
        success: false,
        message: 'Department is not associated with or assigned to this complaint.',
      });
    }

    // 4. Authorize User
    const authResult = await authorizeChatAccess(req.user, complaint, department);
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ success: false, message: authResult.message });
    }

    // 5. Message Content Validation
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

    // 6. Attachments Validation
    const attachmentValidation = validateAttachmentsPayload(req.body.attachments);
    if (!attachmentValidation.valid) {
      return res.status(400).json({ success: false, message: attachmentValidation.message });
    }
    const cleanAttachments = attachmentValidation.attachments;

    // 7. Derive Sender Identity Strictly from req.user (Anti-Spoofing)
    const senderId = req.user._id;
    const senderName = req.user.name || 'Municipal Officer';
    const senderRole = req.user.role;

    // 8. Internal Message Enforcement
    // Official Department Chat is strictly internal; never trust client-supplied isInternal/messageType overrides.
    const effectiveIsInternal = true;
    const effectiveMessageType = 'internal_staff_note';

    // 10. Task Association
    let associatedTaskId = null;
    if (req.body.taskId && typeof req.body.taskId === 'string') {
      const requestedTaskId = req.body.taskId.trim();
      const validTask = await ComplaintTask.findOne({
        taskId: requestedTaskId,
        complaintId: complaint.complaintId,
        departmentId: department._id,
      });

      if (!validTask) {
        return res.status(400).json({
          success: false,
          message: 'Specified task does not belong to this complaint and department.',
        });
      }

      // If employee, ensure the requested task is assigned to this employee
      if (req.user.role === 'department_employee') {
        if (!validTask.assignedEmployeeId || validTask.assignedEmployeeId.toString() !== req.user._id.toString()) {
          return res.status(403).json({
            success: false,
            message: 'Access denied. You can only attach messages to tasks assigned to you.',
          });
        }
      }

      associatedTaskId = validTask.taskId;
    } else if (req.user.role === 'department_employee' && authResult.assignedTask) {
      // Default to employee's assigned task if not explicitly passed
      associatedTaskId = authResult.assignedTask.taskId;
    }

    // 11. Create and Persist ComplaintMessage
    const createdMessage = await ComplaintMessage.create({
      complaintId: complaint.complaintId,
      departmentId: department._id,
      departmentName: department.name,
      taskId: associatedTaskId,
      groupId: null,
      conversationType: associatedTaskId ? 'task' : 'department',
      senderId,
      senderName,
      senderRole,
      messageType: effectiveMessageType,
      message: cleanMessage,
      attachments: cleanAttachments,
      isInternal: effectiveIsInternal,
    });

    // 12. Dispatch Non-Blocking Notification
    dispatchChatNotification({
      complaint,
      department,
      message: createdMessage,
      sender: req.user,
      taskId: associatedTaskId,
    });

    // 13. Workflow Isolation Guarantee:
    // Complaint status, task status, priority, and SLA are completely untouched.

    return res.status(201).json({
      success: true,
      message: 'Message sent successfully.',
      data: sanitizeMessage(createdMessage),
    });
  } catch (err) {
    next(err);
  }
}

// ─── Controller: GET /api/complaints/:id/departments ─────────────────────────

/**
 * Retrieve list of all departments associated with a complaint.
 * Enables the frontend to render department conversation tabs dynamically.
 */
async function getComplaintDepartments(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    if (!['central_admin', 'department_supervisor', 'department_employee'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Official Department Chat is restricted to authorized staff and oversight administrators.',
      });
    }

    const { id } = req.params;

    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    // Collect all unique department ObjectIds associated with this complaint
    const departmentMap = new Map();

    if (complaint.departments?.primary?.departmentId) {
      const dId = complaint.departments.primary.departmentId.toString();
      departmentMap.set(dId, {
        departmentId: complaint.departments.primary.departmentId,
        departmentName: complaint.departments.primary.departmentName,
        isPrimary: true,
        reason: complaint.departments.primary.reason || '',
      });
    }

    if (Array.isArray(complaint.departments?.supporting)) {
      for (const sup of complaint.departments.supporting) {
        if (sup.departmentId) {
          const dId = sup.departmentId.toString();
          if (!departmentMap.has(dId)) {
            departmentMap.set(dId, {
              departmentId: sup.departmentId,
              departmentName: sup.departmentName,
              isPrimary: false,
              reason: sup.reason || '',
            });
          }
        }
      }
    }

    if (complaint.routing?.departmentId) {
      const rId = complaint.routing.departmentId.toString();
      if (!departmentMap.has(rId)) {
        departmentMap.set(rId, {
          departmentId: complaint.routing.departmentId,
          departmentName: complaint.routing.departmentName,
          isPrimary: true,
          reason: complaint.routing.routingReason || '',
        });
      }
    }

    // Also look up any departments with tasks for this complaint
    const tasks = await ComplaintTask.find({ complaintId: complaint.complaintId })
      .select('taskId departmentId departmentName status assignedEmployeeId assignedEmployeeName')
      .lean();

    for (const t of tasks) {
      if (t.departmentId) {
        const tId = t.departmentId.toString();
        if (!departmentMap.has(tId)) {
          departmentMap.set(tId, {
            departmentId: t.departmentId,
            departmentName: t.departmentName,
            isPrimary: false,
            reason: '',
          });
        }
      }
    }

    // Enforce department & task scoping for department_supervisor and department_employee
    const userDeptIdStr = req.user.departmentId ? req.user.departmentId.toString() : null;
    if (req.user.role === 'department_supervisor') {
      if (!userDeptIdStr || !departmentMap.has(userDeptIdStr)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Your department is not associated with this complaint.',
        });
      }
      const ownDept = departmentMap.get(userDeptIdStr);
      departmentMap.clear();
      departmentMap.set(userDeptIdStr, ownDept);
    } else if (req.user.role === 'department_employee') {
      const empAssignedTasks = tasks.filter(
        (t) =>
          userDeptIdStr &&
          t.departmentId &&
          t.departmentId.toString() === userDeptIdStr &&
          t.assignedEmployeeId &&
          t.assignedEmployeeId.toString() === req.user._id.toString()
      );
      if (!userDeptIdStr || empAssignedTasks.length === 0 || !departmentMap.has(userDeptIdStr)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. You have no assigned task for this complaint.',
        });
      }
      const ownDept = departmentMap.get(userDeptIdStr);
      departmentMap.clear();
      departmentMap.set(userDeptIdStr, ownDept);
    }

    // Hydrate department details and compute scoped message counts
    const result = [];
    for (const [deptIdStr, item] of departmentMap.entries()) {
      const deptRecord = await Department.findById(deptIdStr).select('code description active').lean();

      // Associated tasks under this department (employee sees only own assigned tasks)
      const deptTasks = tasks.filter((t) => {
        if (!t.departmentId || t.departmentId.toString() !== deptIdStr) return false;
        if (req.user.role === 'department_employee') {
          return t.assignedEmployeeId && t.assignedEmployeeId.toString() === req.user._id.toString();
        }
        return true;
      });

      // Query scoped department/task message count (exclude group messages)
      const msgFilter = {
        complaintId: complaint.complaintId,
        departmentId: item.departmentId,
        groupId: null,
      };
      if (req.user.role === 'department_employee') {
        const assignedTaskIds = deptTasks.map((t) => t.taskId);
        msgFilter.$or = [{ taskId: { $in: assignedTaskIds } }, { taskId: null }];
      }
      const messageCount = await ComplaintMessage.countDocuments(msgFilter);

      result.push({
        departmentId: item.departmentId,
        departmentName: item.departmentName,
        code: deptRecord?.code || '',
        description: deptRecord?.description || '',
        isPrimary: item.isPrimary,
        reason: item.reason,
        taskCount: deptTasks.length,
        tasks: deptTasks.map((t) => ({
          taskId: t.taskId,
          status: t.status,
          assignedEmployeeName: t.assignedEmployeeName,
        })),
        messageCount,
      });
    }

    return res.json({
      success: true,
      complaintId: complaint.complaintId,
      count: result.length,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

// ─── Controller: GET /api/complaints/:id/messages (Scoped & Legacy Oversight) ─

/**
 * Retrieve complaint-level messages scoped by role.
 * - Citizens are blocked (403).
 * - Department supervisors see only their own department messages.
 * - Department employees see only their own department + assigned task messages.
 * - Central Admin retains full oversight including historical legacy records (departmentId: null).
 */
async function getComplaintMessages(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    if (!['central_admin', 'department_supervisor', 'department_employee'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Citizens cannot access Official Department Chat messages.',
      });
    }

    const { id } = req.params;

    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const query = {
      complaintId: complaint.complaintId,
      groupId: null,
    };

    if (req.user.role === 'central_admin') {
      // Central Admin preserves historical legacy visibility when legacyOnly=true
      if (req.query.legacyOnly === 'true') {
        query.departmentId = null;
      }
    } else if (req.user.role === 'department_supervisor') {
      if (req.query.legacyOnly === 'true') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Historical unscoped messages are restricted to Central Admin oversight.',
        });
      }

      if (!req.user.departmentId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Supervisor has no assigned department.',
        });
      }

      const supervisorDept = await Department.findById(req.user.departmentId);
      if (!supervisorDept || !(await verifyDepartmentAssociation(complaint, supervisorDept))) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Your department is not associated with this complaint.',
        });
      }

      query.departmentId = supervisorDept._id;
    } else if (req.user.role === 'department_employee') {
      if (req.query.legacyOnly === 'true') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Historical unscoped messages are restricted to Central Admin oversight.',
        });
      }

      if (!req.user.departmentId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Employee has no assigned department.',
        });
      }

      const assignedTasks = await ComplaintTask.find({
        complaintId: complaint.complaintId,
        departmentId: req.user.departmentId,
        assignedEmployeeId: req.user._id,
      })
        .select('taskId')
        .lean();

      if (!assignedTasks || assignedTasks.length === 0) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. You have no assigned task for this complaint.',
        });
      }

      const assignedTaskIds = assignedTasks.map((t) => t.taskId);
      query.departmentId = req.user.departmentId;
      query.$or = [{ taskId: { $in: assignedTaskIds } }, { taskId: null }];
    }

    if (req.query.internalOnly === 'true') {
      query.isInternal = true;
    }

    const messages = await ComplaintMessage.find(query).sort({ createdAt: 1, _id: 1 }).lean();

    return res.json({
      success: true,
      complaintId: complaint.complaintId,
      count: messages.length,
      data: messages.map(sanitizeMessage),
    });
  } catch (err) {
    next(err);
  }
}

// ─── Cross-Department Group Chat Helpers & Controllers ─────────────────────────

/**
 * Authorize caller for reading or posting in a cross-department group conversation.
 * - Citizens are strictly blocked (403).
 * - Central Admin has read-only oversight (must be an explicit group member to write).
 * - Department supervisors & employees must belong to a participating complaint department
 *   AND be an explicit member in group.memberIds.
 */
async function authorizeGroupAccess(user, complaint, group, action = 'read') {
  if (!user) {
    return { authorized: false, status: 401, message: 'Authentication required.' };
  }

  if (!['central_admin', 'department_supervisor', 'department_employee'].includes(user.role)) {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. Citizens cannot access cross-department group conversations.',
    };
  }

  const { departmentMap } = await resolveComplaintDepartmentsMap(complaint);
  const groupDeptStrs = (group.participatingDepartmentIds || []).map((d) => d.toString());

  // Verify every participating department is genuinely associated with this complaint
  const validParticipatingDepts = groupDeptStrs.filter((dId) => departmentMap.has(dId));
  if (validParticipatingDepts.length === 0) {
    return {
      authorized: false,
      status: 403,
      message: 'Group department associations are no longer valid for this complaint.',
    };
  }

  const userIdStr = user._id.toString();
  const isMember = (group.memberIds || []).some((m) => m.toString() === userIdStr);

  if (user.role === 'central_admin') {
    if (action === 'write' && !isMember) {
      return {
        authorized: false,
        status: 403,
        message: 'Access denied. Central Admin oversight for group chat is read-only unless explicitly added as a member.',
      };
    }
    return { authorized: true, role: user.role, isAdmin: true, isMember, isOversightOnly: !isMember };
  }

  const userDeptIdStr = user.departmentId ? user.departmentId.toString() : null;
  if (!userDeptIdStr || !departmentMap.has(userDeptIdStr) || !groupDeptStrs.includes(userDeptIdStr)) {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. Your department is not an authorized participant in this group.',
    };
  }

  if (!isMember) {
    return {
      authorized: false,
      status: 403,
      message: 'Access denied. You are not an authorized member of this group conversation.',
    };
  }

  return {
    authorized: true,
    role: user.role,
    isMember: true,
    departmentId: user.departmentId,
    departmentName: departmentMap.get(userDeptIdStr)?.departmentName || user.departmentName || '',
  };
}

/**
 * Hydrate safe group metadata for API responses (no sensitive user PII or private task internals).
 */
async function hydrateChatGroup(group, departmentMap = null) {
  const groupObj = typeof group.toObject === 'function' ? group.toObject() : { ...group };
  const deptIds = (groupObj.participatingDepartmentIds || []).map((d) => d.toString());
  const memberIds = (groupObj.memberIds || []).map((m) => m.toString());

  const [deptDocs, memberDocs, messageCount] = await Promise.all([
    deptIds.length > 0
      ? Department.find({ _id: { $in: deptIds } }).select('_id name code').lean()
      : [],
    memberIds.length > 0
      ? User.find({
          _id: { $in: memberIds },
          role: { $in: ['department_supervisor', 'department_employee', 'central_admin'] },
          active: true,
        })
          .select('_id name role departmentId departmentName designation')
          .lean()
      : [],
    ComplaintMessage.countDocuments({
      complaintId: groupObj.complaintId,
      groupId: groupObj._id,
      conversationType: 'group',
      isInternal: true,
    }),
  ]);

  const deptById = new Map(deptDocs.map((d) => [d._id.toString(), d]));
  const participatingDepartments = deptIds.map((dId) => {
    const doc = deptById.get(dId);
    const mapped = departmentMap?.get(dId);
    return {
      departmentId: dId,
      departmentName: doc?.name || mapped?.departmentName || 'Department',
      code: doc?.code || '',
    };
  });

  const participants = memberDocs.map((u) => ({
    _id: u._id,
    name: u.name,
    role: u.role,
    departmentId: u.departmentId || null,
    departmentName: u.departmentName || deptById.get(u.departmentId?.toString() || '')?.name || '',
    designation: u.designation || '',
  }));

  return {
    _id: groupObj._id,
    complaintId: groupObj.complaintId,
    groupName: groupObj.groupName,
    createdBy: groupObj.createdBy,
    createdByName: groupObj.createdByName || '',
    createdByDepartmentId: groupObj.createdByDepartmentId,
    participatingDepartmentIds: groupObj.participatingDepartmentIds || [],
    participatingDepartments,
    memberIds: groupObj.memberIds || [],
    participants,
    participantCount: participants.length,
    isInternal: true,
    status: groupObj.status || 'active',
    messageCount,
    lastMessageAt: groupObj.lastMessageAt || null,
    lastMessageSnippet: groupObj.lastMessageSnippet || '',
    lastMessageByName: groupObj.lastMessageByName || '',
    createdAt: groupObj.createdAt,
    updatedAt: groupObj.updatedAt,
  };
}

/**
 * Non-blocking notifications for group creation or group messages.
 * Never notifies citizens or the sender, and deduplicates by userId.
 */
async function dispatchGroupChatNotification({
  complaint,
  group,
  sender,
  senderDeptName,
  title,
  body,
}) {
  try {
    const senderIdStr = sender?._id ? sender._id.toString() : null;
    const validDeptSet = new Set(
      (group.participatingDepartmentIds || []).map((d) => d.toString())
    );

    const activeMembers = await User.find({
      _id: { $in: group.memberIds || [] },
      role: { $in: ['department_supervisor', 'department_employee'] },
      active: true,
    })
      .select('_id role departmentId')
      .lean();

    const recipientsMap = new Map();
    for (const member of activeMembers) {
      const mIdStr = member._id.toString();
      if (senderIdStr && mIdStr === senderIdStr) continue;
      if (!member.departmentId || !validDeptSet.has(member.departmentId.toString())) continue;
      if (recipientsMap.has(mIdStr)) continue;

      recipientsMap.set(mIdStr, {
        citizenId: complaint.citizenId || 'staff-notification',
        userId: member._id,
        recipientRole: member.role,
        complaintId: complaint.complaintId,
        taskId: null,
        title,
        message: senderDeptName ? `${sender.name} (${senderDeptName}): ${body}` : body,
        type: 'reminder',
      });
    }

    const toInsert = Array.from(recipientsMap.values());
    if (toInsert.length > 0) {
      await Notification.insertMany(toInsert);
    }
  } catch (err) {
    console.error('Non-blocking group chat notification error:', err.message);
  }
}

/**
 * GET /api/complaints/:id/chat-groups/eligible-staff
 * Supervisor-only: returns active supervisors & employees belonging to departments
 * associated with this complaint so a valid cross-department group can be formed.
 */
async function getEligibleGroupStaff(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.user.role !== 'department_supervisor') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only department supervisors may inspect eligible group participants.',
      });
    }

    const complaint = await findComplaint(req.params.id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const { departmentMap } = await resolveComplaintDepartmentsMap(complaint);
    const userDeptIdStr = req.user.departmentId ? req.user.departmentId.toString() : null;

    if (!userDeptIdStr || !departmentMap.has(userDeptIdStr)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Your department is not associated with this complaint.',
      });
    }

    const participatingDeptIds = Array.from(departmentMap.values()).map((d) => d.departmentId);
    const isMultiDepartment = departmentMap.size >= 2;

    const [deptDocs, staffUsers] = await Promise.all([
      Department.find({ _id: { $in: participatingDeptIds }, active: true })
        .select('_id name code')
        .lean(),
      User.find({
        departmentId: { $in: participatingDeptIds },
        role: { $in: ['department_supervisor', 'department_employee'] },
        active: true,
      })
        .select('_id name role departmentId departmentName designation')
        .sort({ role: -1, name: 1 })
        .lean(),
    ]);

    const deptNameMap = new Map(deptDocs.map((d) => [d._id.toString(), d]));

    const departments = Array.from(departmentMap.entries()).map(([dId, info]) => ({
      departmentId: info.departmentId,
      departmentName: deptNameMap.get(dId)?.name || info.departmentName,
      code: deptNameMap.get(dId)?.code || '',
      isPrimary: info.isPrimary,
    }));

    const eligibleStaff = staffUsers.map((u) => {
      const dIdStr = u.departmentId ? u.departmentId.toString() : '';
      return {
        _id: u._id,
        name: u.name,
        role: u.role,
        departmentId: u.departmentId,
        departmentName: deptNameMap.get(dIdStr)?.name || u.departmentName || '',
        designation: u.designation || '',
      };
    });

    return res.json({
      success: true,
      data: {
        complaintId: complaint.complaintId,
        isMultiDepartment,
        departments,
        eligibleStaff,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/complaints/:id/chat-groups
 * Supervisor-only: creates a persisted internal cross-department group conversation.
 * Strictly validates all selected members and departments server-side.
 */
async function createComplaintChatGroup(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.user.role !== 'department_supervisor') {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only department supervisors may create cross-department group chats.',
      });
    }

    const complaint = await findComplaint(req.params.id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const { departmentMap } = await resolveComplaintDepartmentsMap(complaint);
    const creatorDeptIdStr = req.user.departmentId ? req.user.departmentId.toString() : null;

    if (!creatorDeptIdStr || !departmentMap.has(creatorDeptIdStr)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Your department is not associated with this complaint.',
      });
    }

    if (departmentMap.size < 2) {
      return res.status(400).json({
        success: false,
        message: 'Cross-department group chat is only available when at least two departments are associated with this complaint.',
      });
    }

    const rawGroupName = req.body.groupName;
    if (!rawGroupName || typeof rawGroupName !== 'string' || rawGroupName.trim().length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Group name must be at least 3 characters long.',
      });
    }
    const cleanGroupName = rawGroupName.trim();
    if (cleanGroupName.length > 120) {
      return res.status(400).json({
        success: false,
        message: 'Group name cannot exceed 120 characters.',
      });
    }

    const rawMemberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
    const uniqueRequestedStrs = [
      ...new Set(
        rawMemberIds
          .filter((m) => typeof m === 'string' && m.trim().length > 0)
          .map((m) => m.trim())
      ),
    ];

    for (const candidateId of uniqueRequestedStrs) {
      if (!mongoose.Types.ObjectId.isValid(candidateId)) {
        return res.status(400).json({
          success: false,
          message: `Invalid participant identifier "${candidateId}".`,
        });
      }
    }

    // Automatically include the authorized supervisor creator
    const creatorIdStr = req.user._id.toString();
    if (!uniqueRequestedStrs.includes(creatorIdStr)) {
      uniqueRequestedStrs.push(creatorIdStr);
    }

    const candidateObjectIds = uniqueRequestedStrs.map((s) => new mongoose.Types.ObjectId(s));
    const verifiedUsers = await User.find({
      _id: { $in: candidateObjectIds },
      active: true,
    })
      .select('_id name role departmentId departmentName active')
      .lean();

    if (verifiedUsers.length !== uniqueRequestedStrs.length) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. One or more selected participants do not exist or are inactive.',
      });
    }

    // Validate every participant's role and actual DB department membership against complaint departments
    const derivedDeptIdsMap = new Map();
    for (const u of verifiedUsers) {
      if (!['department_supervisor', 'department_employee'].includes(u.role)) {
        return res.status(403).json({
          success: false,
          message: `Access denied. User "${u.name}" with role "${u.role}" cannot join internal department group chat.`,
        });
      }

      const uDeptIdStr = u.departmentId ? u.departmentId.toString() : null;
      if (!uDeptIdStr || !departmentMap.has(uDeptIdStr)) {
        return res.status(403).json({
          success: false,
          message: `Access denied. Staff member "${u.name}" does not belong to a department associated with this complaint.`,
        });
      }
      derivedDeptIdsMap.set(uDeptIdStr, u.departmentId);
    }

    if (derivedDeptIdsMap.size < 2) {
      return res.status(400).json({
        success: false,
        message: 'Cross-department group must include at least one participant from another participating department.',
      });
    }

    const createdGroup = await DepartmentChatGroup.create({
      complaintId: complaint.complaintId,
      groupName: cleanGroupName,
      createdBy: req.user._id,
      createdByName: req.user.name || 'Department Supervisor',
      createdByDepartmentId: req.user.departmentId,
      participatingDepartmentIds: Array.from(derivedDeptIdsMap.values()),
      memberIds: verifiedUsers.map((u) => u._id),
      isInternal: true,
      status: 'active',
    });

    const creatorDeptName =
      departmentMap.get(creatorDeptIdStr)?.departmentName || req.user.departmentName || '';

    dispatchGroupChatNotification({
      complaint,
      group: createdGroup,
      sender: req.user,
      senderDeptName: creatorDeptName,
      title: `New Group Chat: ${createdGroup.groupName} (${complaint.complaintId})`,
      body: `Added you to internal cross-department group "${createdGroup.groupName}".`,
    });

    const hydrated = await hydrateChatGroup(createdGroup, departmentMap);
    return res.status(201).json({
      success: true,
      message: 'Cross-department group conversation created successfully.',
      data: hydrated,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/complaints/:id/chat-groups
 * Returns only groups the authenticated caller is authorized to access.
 * - Citizens blocked (403).
 * - Supervisors & employees must be in memberIds and an associated complaint department.
 * - Central Admin retains oversight of existing groups on the complaint.
 */
async function getComplaintChatGroups(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (!['central_admin', 'department_supervisor', 'department_employee'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Citizens cannot access cross-department group chats.',
      });
    }

    const complaint = await findComplaint(req.params.id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const { departmentMap } = await resolveComplaintDepartmentsMap(complaint);
    const query = {
      complaintId: complaint.complaintId,
      status: 'active',
    };

    if (req.user.role !== 'central_admin') {
      const userDeptIdStr = req.user.departmentId ? req.user.departmentId.toString() : null;
      if (!userDeptIdStr || !departmentMap.has(userDeptIdStr)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Your department is not associated with this complaint.',
        });
      }
      query.memberIds = req.user._id;
      query.participatingDepartmentIds = req.user.departmentId;
    }

    const groups = await DepartmentChatGroup.find(query)
      .sort({ lastMessageAt: -1, createdAt: -1 })
      .lean();

    const hydratedGroups = await Promise.all(
      groups.map((g) => hydrateChatGroup(g, departmentMap))
    );

    return res.json({
      success: true,
      complaintId: complaint.complaintId,
      count: hydratedGroups.length,
      data: hydratedGroups,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/complaints/:id/chat-groups/:groupId/messages
 * Retrieve internal messages strictly for a single validated cross-department group.
 */
async function getGroupMessages(req, res, next) {
  try {
    const { id, groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) {
      return res.status(400).json({ success: false, message: 'Invalid group ID.' });
    }

    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const group = await DepartmentChatGroup.findOne({
      _id: groupId,
      complaintId: complaint.complaintId,
    });
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group conversation not found for this complaint.',
      });
    }

    const authResult = await authorizeGroupAccess(req.user, complaint, group, 'read');
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ success: false, message: authResult.message });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const msgQuery = {
      complaintId: complaint.complaintId,
      groupId: group._id,
      conversationType: 'group',
      isInternal: true,
    };

    const [total, rawMessages] = await Promise.all([
      ComplaintMessage.countDocuments(msgQuery),
      ComplaintMessage.find(msgQuery)
        .sort({ createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    return res.json({
      success: true,
      complaintId: complaint.complaintId,
      group: await hydrateChatGroup(group),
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
 * POST /api/complaints/:id/chat-groups/:groupId/messages
 * Send an internal message to an active cross-department group conversation.
 * Derives sender identity & department strictly from req.user, forces isInternal=true & conversationType='group'.
 */
async function postGroupMessage(req, res, next) {
  try {
    const { id, groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) {
      return res.status(400).json({ success: false, message: 'Invalid group ID.' });
    }

    const complaint = await findComplaint(id);
    if (!complaint) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    const group = await DepartmentChatGroup.findOne({
      _id: groupId,
      complaintId: complaint.complaintId,
    });
    if (!group) {
      return res.status(404).json({
        success: false,
        message: 'Group conversation not found for this complaint.',
      });
    }

    if (group.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: 'This group conversation is archived and no longer accepts new messages.',
      });
    }

    const authResult = await authorizeGroupAccess(req.user, complaint, group, 'write');
    if (!authResult.authorized) {
      return res.status(authResult.status).json({ success: false, message: authResult.message });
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

    const attachmentValidation = validateAttachmentsPayload(req.body.attachments);
    if (!attachmentValidation.valid) {
      return res.status(400).json({ success: false, message: attachmentValidation.message });
    }

    const deptDoc = req.user.departmentId
      ? await Department.findById(req.user.departmentId).select('name').lean()
      : null;

    const senderDeptName = deptDoc?.name || authResult.departmentName || req.user.departmentName || '';
    const createdMessage = await ComplaintMessage.create({
      complaintId: complaint.complaintId,
      departmentId: req.user.departmentId || null,
      departmentName: senderDeptName,
      taskId: null,
      groupId: group._id,
      conversationType: 'group',
      senderId: req.user._id,
      senderName: req.user.name || 'Municipal Officer',
      senderRole: req.user.role,
      messageType: 'internal_staff_note',
      message: cleanMessage,
      attachments: attachmentValidation.attachments,
      isInternal: true,
    });

    const snippet =
      cleanMessage.length > 80 ? cleanMessage.substring(0, 77) + '...' : cleanMessage;
    group.lastMessageAt = createdMessage.createdAt || new Date();
    group.lastMessageSnippet = snippet;
    group.lastMessageByName = req.user.name || 'Municipal Officer';
    await group.save();

    dispatchGroupChatNotification({
      complaint,
      group,
      sender: req.user,
      senderDeptName,
      title: `Group Chat: ${group.groupName} (${complaint.complaintId})`,
      body: `"${snippet}"`,
    });

    return res.status(201).json({
      success: true,
      message: 'Group message sent successfully.',
      data: sanitizeMessage(createdMessage),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getDepartmentMessages,
  postDepartmentMessage,
  getComplaintDepartments,
  getComplaintMessages,
  getEligibleGroupStaff,
  createComplaintChatGroup,
  getComplaintChatGroups,
  getGroupMessages,
  postGroupMessage,
  // Exported helpers for isolated testing
  authorizeChatAccess,
  authorizeGroupAccess,
  verifyDepartmentAssociation,
  resolveComplaintDepartmentsMap,
  findComplaint,
  findDepartment,
  dispatchChatNotification,
  dispatchGroupChatNotification,
};

