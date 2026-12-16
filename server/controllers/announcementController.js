'use strict';

const mongoose = require('mongoose');
const Announcement = require('../models/Announcement');
const Department = require('../models/Department');
const Complaint = require('../models/Complaint');
const ComplaintTask = require('../models/ComplaintTask');

function resolveEffectiveApprovalStatus(doc) {
  if (doc?.approvalStatus === 'pending_approval' || doc?.approvalStatus === 'rejected') {
    return doc.approvalStatus;
  }
  return 'approved';
}

function computeLifecycleStatus(doc, now = new Date()) {
  if (!doc.isActive) return 'deactivated';
  const approvalStatus = resolveEffectiveApprovalStatus(doc);
  if (approvalStatus === 'pending_approval') return 'pending_approval';
  if (approvalStatus === 'rejected') return 'rejected';
  if (doc.expiresAt && new Date(doc.expiresAt) <= now) return 'expired';
  if (doc.publishAt && new Date(doc.publishAt) > now) return 'scheduled';
  return 'published';
}

function sanitizeAnnouncement(doc, now = new Date()) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const approvalStatus = resolveEffectiveApprovalStatus(obj);
  return {
    _id: obj._id,
    title: obj.title,
    description: obj.description,
    audienceType: obj.audienceType || 'all_citizens',
    targetDepartmentId: obj.targetDepartmentId || null,
    targetDepartmentName: obj.targetDepartmentName || '',
    targetArea: obj.targetArea || '',
    severity: obj.severity || 'info',
    publishAt: obj.publishAt,
    expiresAt: obj.expiresAt || null,
    isActive: Boolean(obj.isActive),
    approvalStatus,
    lifecycleStatus: computeLifecycleStatus(obj, now),
    createdBy: obj.createdBy,
    createdByName: obj.createdByName || 'Central Admin',
    submittedByRole: obj.submittedByRole || 'central_admin',
    submittedByDepartmentId: obj.submittedByDepartmentId || null,
    submittedByDepartmentName: obj.submittedByDepartmentName || '',
    reviewedBy: obj.reviewedBy || null,
    reviewedByName: obj.reviewedByName || '',
    reviewedAt: obj.reviewedAt || null,
    rejectionReason: obj.rejectionReason || '',
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve departments associated with an authenticated citizen via their filed complaints.
 */
async function resolveCitizenDepartmentIds(user) {
  if (!user) return [];
  const ownerConditions = [];
  if (user._id) ownerConditions.push({ citizenRef: user._id });
  if (user.citizenId) ownerConditions.push({ citizenId: user.citizenId });
  if (ownerConditions.length === 0) return [];

  const userComplaints = await Complaint.find({ $or: ownerConditions })
    .select('complaintId routing.departmentId departments')
    .lean();

  const deptIdSet = new Set();
  const complaintIds = [];

  for (const c of userComplaints) {
    if (c.complaintId) complaintIds.push(c.complaintId);
    if (c.routing?.departmentId) deptIdSet.add(c.routing.departmentId.toString());
    if (c.departments?.primary?.departmentId) {
      deptIdSet.add(c.departments.primary.departmentId.toString());
    }
    if (Array.isArray(c.departments?.supporting)) {
      for (const sup of c.departments.supporting) {
        if (sup?.departmentId) deptIdSet.add(sup.departmentId.toString());
      }
    }
  }

  if (complaintIds.length > 0) {
    const tasks = await ComplaintTask.find({ complaintId: { $in: complaintIds } })
      .select('departmentId')
      .lean();
    for (const t of tasks) {
      if (t.departmentId) deptIdSet.add(t.departmentId.toString());
    }
  }

  return Array.from(deptIdSet).map((id) => new mongoose.Types.ObjectId(id));
}

/**
 * GET /api/announcements/public (optionalAuth)
 * Returns strictly active, published, non-expired announcements matching the caller's audience.
 */
async function getPublicAnnouncements(req, res, next) {
  try {
    const now = new Date();
    const audienceClauses = [{ audienceType: 'all_citizens' }];

    if (req.user) {
      // Area targeting based on authenticated user's profile zone / ward
      const areaCandidates = [req.user.zone, req.user.ward]
        .filter((v) => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim());

      for (const area of areaCandidates) {
        audienceClauses.push({
          audienceType: 'area',
          targetArea: { $regex: `^${escapeRegex(area)}$`, $options: 'i' },
        });
      }

      // Department targeting based on departments linked to the citizen's submitted complaints
      const citizenDeptIds = await resolveCitizenDepartmentIds(req.user);
      if (citizenDeptIds.length > 0) {
        audienceClauses.push({
          audienceType: 'department',
          targetDepartmentId: { $in: citizenDeptIds },
        });
      }
    }

    const query = {
      isActive: true,
      publishAt: { $lte: now },
      $and: [
        {
          $or: [
            { approvalStatus: 'approved' },
            { approvalStatus: { $exists: false } },
            { approvalStatus: null },
          ],
        },
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: audienceClauses },
      ],
    };

    const items = await Announcement.find(query)
      .sort({ publishAt: -1, createdAt: -1 })
      .limit(20)
      .lean();

    return res.json({
      success: true,
      count: items.length,
      data: items.map((doc) => sanitizeAnnouncement(doc, now)),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/announcements/admin (Central Admin only)
 * Lists all announcements across published, scheduled, expired, and deactivated states.
 */
async function getAdminAnnouncements(req, res, next) {
  try {
    const now = new Date();
    const allItems = await Announcement.find({})
      .sort({ createdAt: -1 })
      .lean();

    const sanitized = allItems.map((doc) => sanitizeAnnouncement(doc, now));
    const counts = {
      all: sanitized.length,
      published: sanitized.filter((a) => a.lifecycleStatus === 'published').length,
      scheduled: sanitized.filter((a) => a.lifecycleStatus === 'scheduled').length,
      expired: sanitized.filter((a) => a.lifecycleStatus === 'expired').length,
      deactivated: sanitized.filter((a) => a.lifecycleStatus === 'deactivated').length,
      pending_approval: sanitized.filter((a) => a.approvalStatus === 'pending_approval').length,
      approved: sanitized.filter((a) => a.approvalStatus === 'approved').length,
      rejected: sanitized.filter((a) => a.approvalStatus === 'rejected').length,
    };

    const statusFilter = req.query.status;
    const filtered =
      statusFilter && statusFilter !== 'all'
        ? sanitized.filter(
            (a) => a.lifecycleStatus === statusFilter || a.approvalStatus === statusFilter
          )
        : sanitized;

    return res.json({
      success: true,
      counts,
      count: filtered.length,
      data: filtered,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Validate and resolve target fields for announcement create/update.
 */
async function validateAnnouncementPayload(body, existing = null) {
  const title =
    body.title !== undefined ? String(body.title).trim() : existing?.title || '';
  const description =
    body.description !== undefined ? String(body.description).trim() : existing?.description || '';
  const audienceType = body.audienceType || existing?.audienceType || 'all_citizens';
  const severity = body.severity || existing?.severity || 'info';

  if (title.length < 3 || title.length > 160) {
    return { valid: false, status: 400, message: 'Title must be between 3 and 160 characters.' };
  }
  if (description.length < 5 || description.length > 2000) {
    return {
      valid: false,
      status: 400,
      message: 'Description must be between 5 and 2000 characters.',
    };
  }
  if (!['all_citizens', 'department', 'area'].includes(audienceType)) {
    return { valid: false, status: 400, message: 'Invalid audience type.' };
  }
  if (!['info', 'warning', 'urgent'].includes(severity)) {
    return { valid: false, status: 400, message: 'Invalid announcement severity.' };
  }

  let targetDepartmentId = null;
  let targetDepartmentName = '';
  let targetArea = '';

  if (audienceType === 'department') {
    const deptCandidate =
      body.targetDepartmentId !== undefined
        ? body.targetDepartmentId
        : existing?.targetDepartmentId;

    if (!deptCandidate || !mongoose.Types.ObjectId.isValid(String(deptCandidate))) {
      return {
        valid: false,
        status: 400,
        message: 'A valid target department is required for department-targeted announcements.',
      };
    }

    const deptDoc = await Department.findById(deptCandidate).select('_id name active').lean();
    if (!deptDoc) {
      return { valid: false, status: 404, message: 'Selected target department not found.' };
    }
    targetDepartmentId = deptDoc._id;
    targetDepartmentName = deptDoc.name;
  } else if (audienceType === 'area') {
    const areaVal =
      body.targetArea !== undefined ? String(body.targetArea).trim() : existing?.targetArea || '';
    if (areaVal.length < 2 || areaVal.length > 120) {
      return {
        valid: false,
        status: 400,
        message: 'Target zone or ward name is required for area-targeted announcements.',
      };
    }
    targetArea = areaVal;
  }

  const publishAt =
    body.publishAt !== undefined && body.publishAt !== '' && body.publishAt !== null
      ? new Date(body.publishAt)
      : existing?.publishAt
        ? new Date(existing.publishAt)
        : new Date();

  if (Number.isNaN(publishAt.getTime())) {
    return { valid: false, status: 400, message: 'Invalid publication date.' };
  }

  let expiresAt = null;
  if (body.expiresAt === '' || body.expiresAt === null) {
    expiresAt = null;
  } else if (body.expiresAt !== undefined) {
    expiresAt = new Date(body.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) {
      return { valid: false, status: 400, message: 'Invalid expiry date.' };
    }
  } else if (existing?.expiresAt) {
    expiresAt = new Date(existing.expiresAt);
  }

  if (expiresAt && expiresAt <= publishAt) {
    return {
      valid: false,
      status: 400,
      message: 'Expiry date must be strictly after the publication date.',
    };
  }

  return {
    valid: true,
    fields: {
      title,
      description,
      audienceType,
      targetDepartmentId,
      targetDepartmentName,
      targetArea,
      severity,
      publishAt,
      expiresAt,
    },
  };
}

/**
 * POST /api/announcements (Central Admin only)
 */
async function createAnnouncement(req, res, next) {
  try {
    const validation = await validateAnnouncementPayload(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ success: false, message: validation.message });
    }

    const isActive = req.body.isActive !== undefined ? Boolean(req.body.isActive) : true;
    const created = await Announcement.create({
      ...validation.fields,
      isActive,
      approvalStatus: 'approved',
      submittedByRole: 'central_admin',
      createdBy: req.user._id,
      createdByName: req.user.name || 'Central Admin',
      reviewedBy: req.user._id,
      reviewedByName: req.user.name || 'Central Admin',
      reviewedAt: new Date(),
      rejectionReason: '',
    });

    return res.status(201).json({
      success: true,
      message: 'Announcement saved successfully.',
      data: sanitizeAnnouncement(created),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/announcements/:id (Central Admin only)
 */
async function updateAnnouncement(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement ID.' });
    }

    const existing = await Announcement.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Announcement not found.' });
    }

    const validation = await validateAnnouncementPayload(req.body, existing);
    if (!validation.valid) {
      return res.status(validation.status).json({ success: false, message: validation.message });
    }

    Object.assign(existing, validation.fields);
    if (req.body.isActive !== undefined) {
      existing.isActive = Boolean(req.body.isActive);
    }
    existing.updatedBy = req.user._id;
    await existing.save();

    return res.json({
      success: true,
      message: 'Announcement updated successfully.',
      data: sanitizeAnnouncement(existing),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/announcements/:id/deactivate (Central Admin only)
 */
async function deactivateAnnouncement(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement ID.' });
    }

    const existing = await Announcement.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Announcement not found.' });
    }

    existing.isActive = false;
    existing.updatedBy = req.user._id;
    await existing.save();

    return res.json({
      success: true,
      message: 'Announcement deactivated successfully.',
      data: sanitizeAnnouncement(existing),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Shared security guard for supervisor announcement mutations:
 * rejects non-department audiences, cross-department targets, or direct approval attempts.
 */
function checkSupervisorSubmissionGuards(body, authenticatedDeptId) {
  if (body.audienceType !== undefined && body.audienceType !== 'department') {
    return {
      ok: false,
      status: 403,
      message: 'Department supervisors can only create department-specific announcements.',
    };
  }
  if (body.targetArea !== undefined && String(body.targetArea).trim().length > 0) {
    return {
      ok: false,
      status: 403,
      message: 'Department supervisors cannot create area-wide announcements.',
    };
  }
  if (
    body.targetDepartmentId !== undefined &&
    body.targetDepartmentId !== null &&
    String(body.targetDepartmentId).trim() !== '' &&
    String(body.targetDepartmentId).trim() !== String(authenticatedDeptId)
  ) {
    return {
      ok: false,
      status: 403,
      message: 'You cannot submit or target announcements for another department.',
    };
  }
  if (body.approvalStatus === 'approved' || body.approvalStatus === 'rejected') {
    return {
      ok: false,
      status: 403,
      message: 'Department supervisors cannot self-approve or reject announcements.',
    };
  }
  return { ok: true };
}

/**
 * GET /api/announcements/supervisor (Department Supervisor only)
 * Lists only announcements submitted by the authenticated supervisor for their own department.
 */
async function getSupervisorAnnouncements(req, res, next) {
  try {
    const supDeptId = req.user.departmentId;
    if (!supDeptId || !mongoose.Types.ObjectId.isValid(String(supDeptId))) {
      return res.status(403).json({
        success: false,
        message: 'Your supervisor account is not linked to a valid department.',
      });
    }

    const now = new Date();
    const deptDoc = await Department.findById(supDeptId).select('_id name').lean();
    const items = await Announcement.find({
      createdBy: req.user._id,
      submittedByRole: 'department_supervisor',
      submittedByDepartmentId: supDeptId,
    })
      .sort({ createdAt: -1 })
      .lean();

    const sanitized = items.map((doc) => sanitizeAnnouncement(doc, now));
    const counts = {
      all: sanitized.length,
      pending_approval: sanitized.filter((a) => a.approvalStatus === 'pending_approval').length,
      approved: sanitized.filter((a) => a.approvalStatus === 'approved').length,
      rejected: sanitized.filter((a) => a.approvalStatus === 'rejected').length,
    };

    return res.json({
      success: true,
      departmentId: supDeptId.toString(),
      departmentName: deptDoc?.name || req.user.departmentName || '',
      counts,
      count: sanitized.length,
      data: sanitized,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/announcements/supervisor (Department Supervisor only)
 * Submits a department-scoped announcement strictly in pending_approval state.
 */
async function createSupervisorAnnouncement(req, res, next) {
  try {
    const supDeptId = req.user.departmentId;
    if (!supDeptId || !mongoose.Types.ObjectId.isValid(String(supDeptId))) {
      return res.status(403).json({
        success: false,
        message: 'Your supervisor account is not linked to a valid department.',
      });
    }

    const guard = checkSupervisorSubmissionGuards(req.body, supDeptId);
    if (!guard.ok) {
      return res.status(guard.status).json({ success: false, message: guard.message });
    }

    const deptDoc = await Department.findById(supDeptId).select('_id name active').lean();
    if (!deptDoc) {
      return res.status(404).json({ success: false, message: 'Supervisor department not found.' });
    }

    // Derive target strictly from authenticated supervisor department
    const scopedBody = {
      ...req.body,
      audienceType: 'department',
      targetDepartmentId: deptDoc._id.toString(),
      targetArea: '',
    };

    const validation = await validateAnnouncementPayload(scopedBody);
    if (!validation.valid) {
      return res.status(validation.status).json({ success: false, message: validation.message });
    }

    const created = await Announcement.create({
      ...validation.fields,
      audienceType: 'department',
      targetDepartmentId: deptDoc._id,
      targetDepartmentName: deptDoc.name,
      targetArea: '',
      isActive: true,
      approvalStatus: 'pending_approval',
      submittedByRole: 'department_supervisor',
      submittedByDepartmentId: deptDoc._id,
      submittedByDepartmentName: deptDoc.name,
      createdBy: req.user._id,
      createdByName: req.user.name || 'Department Supervisor',
      reviewedBy: null,
      reviewedByName: '',
      reviewedAt: null,
      rejectionReason: '',
    });

    return res.status(201).json({
      success: true,
      message: 'Announcement submitted for Central Admin approval.',
      data: sanitizeAnnouncement(created),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/announcements/supervisor/:id (Department Supervisor only)
 * Allows editing own pending/approved/rejected submissions; always resets approval to pending_approval.
 */
async function updateSupervisorAnnouncement(req, res, next) {
  try {
    const supDeptId = req.user.departmentId;
    if (!supDeptId || !mongoose.Types.ObjectId.isValid(String(supDeptId))) {
      return res.status(403).json({
        success: false,
        message: 'Your supervisor account is not linked to a valid department.',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement ID.' });
    }

    const existing = await Announcement.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Announcement not found.' });
    }

    // Strict ownership + role + department enforcement
    const ownsRecord = existing.createdBy.toString() === req.user._id.toString();
    const isSupervisorRecord = existing.submittedByRole === 'department_supervisor';
    const matchesDepartment =
      String(existing.submittedByDepartmentId || existing.targetDepartmentId || '') ===
      String(supDeptId);

    if (!ownsRecord || !isSupervisorRecord || !matchesDepartment) {
      return res.status(403).json({
        success: false,
        message: 'You are only authorized to edit your own department announcement submissions.',
      });
    }

    const guard = checkSupervisorSubmissionGuards(req.body, supDeptId);
    if (!guard.ok) {
      return res.status(guard.status).json({ success: false, message: guard.message });
    }

    const deptDoc = await Department.findById(supDeptId).select('_id name active').lean();
    if (!deptDoc) {
      return res.status(404).json({ success: false, message: 'Supervisor department not found.' });
    }

    const scopedBody = {
      ...req.body,
      audienceType: 'department',
      targetDepartmentId: deptDoc._id.toString(),
      targetArea: '',
    };

    const validation = await validateAnnouncementPayload(scopedBody, existing);
    if (!validation.valid) {
      return res.status(validation.status).json({ success: false, message: validation.message });
    }

    Object.assign(existing, validation.fields);
    existing.audienceType = 'department';
    existing.targetDepartmentId = deptDoc._id;
    existing.targetDepartmentName = deptDoc.name;
    existing.targetArea = '';
    existing.submittedByDepartmentId = deptDoc._id;
    existing.submittedByDepartmentName = deptDoc.name;
    // Any supervisor edit or resubmission returns the notice to Pending Approval
    existing.approvalStatus = 'pending_approval';
    existing.isActive = true;
    existing.reviewedBy = null;
    existing.reviewedByName = '';
    existing.reviewedAt = null;
    existing.rejectionReason = '';
    existing.updatedBy = req.user._id;
    await existing.save();

    return res.json({
      success: true,
      message: 'Announcement updated and submitted for Central Admin approval.',
      data: sanitizeAnnouncement(existing),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/announcements/:id/approve (Central Admin only)
 */
async function approveAnnouncement(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement ID.' });
    }

    const existing = await Announcement.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Announcement not found.' });
    }

    existing.approvalStatus = 'approved';
    existing.isActive = true;
    existing.reviewedBy = req.user._id;
    existing.reviewedByName = req.user.name || 'Central Admin';
    existing.reviewedAt = new Date();
    existing.rejectionReason = '';
    existing.updatedBy = req.user._id;
    await existing.save();

    return res.json({
      success: true,
      message: 'Announcement approved for publication.',
      data: sanitizeAnnouncement(existing),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/announcements/:id/reject (Central Admin only)
 */
async function rejectAnnouncement(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid announcement ID.' });
    }

    const reason =
      req.body?.rejectionReason !== undefined ? String(req.body.rejectionReason).trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'A rejection reason between 3 and 500 characters is required.',
      });
    }

    const existing = await Announcement.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Announcement not found.' });
    }

    existing.approvalStatus = 'rejected';
    existing.rejectionReason = reason;
    existing.reviewedBy = req.user._id;
    existing.reviewedByName = req.user.name || 'Central Admin';
    existing.reviewedAt = new Date();
    existing.updatedBy = req.user._id;
    await existing.save();

    return res.json({
      success: true,
      message: 'Announcement rejected with feedback.',
      data: sanitizeAnnouncement(existing),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getPublicAnnouncements,
  getAdminAnnouncements,
  getSupervisorAnnouncements,
  createAnnouncement,
  createSupervisorAnnouncement,
  updateAnnouncement,
  updateSupervisorAnnouncement,
  deactivateAnnouncement,
  approveAnnouncement,
  rejectAnnouncement,
  computeLifecycleStatus,
  resolveEffectiveApprovalStatus,
};
