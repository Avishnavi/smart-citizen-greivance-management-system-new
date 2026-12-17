'use strict';

const mongoose = require('mongoose');

// ─── Sub-schemas ────────────────────────────────────────────────────────────

const LocationSchema = new mongoose.Schema({
  address: { type: String, required: true },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  ward: { type: String, default: '' },
  zone: { type: String, default: '' },
  landmark: { type: String, default: '' },
}, { _id: false });

const DuplicateAnalysisSchema = new mongoose.Schema({
  isDuplicate: { type: Boolean, default: false },
  duplicateLevel: {
    type: String,
    enum: ['likely_duplicate', 'related', 'none'],
    default: 'none',
  },
  duplicateComplaintIds: [{ type: String }],
  similarityScore: { type: Number, default: 0 },
  distanceMeters: { type: Number },
  reason: { type: String, default: '' },
  status: {
    type: String,
    enum: ['pending', 'checked', 'confirmed_duplicate', 'confirmed_new'],
    default: 'pending',
  },
}, { _id: false });

const RoutingSchema = new mongoose.Schema({
  departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
  departmentName: { type: String, default: '' },
  assignedOfficerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Officer' },
  assignedOfficerName: { type: String, default: '' },
  routingReason: { type: String, default: '' },
  routedAt: { type: Date },
}, { _id: false });

const AdminApprovalSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'clarification_required'],
      default: 'pending',
    },
    reviewedAt: { type: Date },
    reviewedBy: { type: String, default: '' },
    reviewedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    adminNotes: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
  },
  { _id: false }
);

const DepartmentRefSchema = new mongoose.Schema(
  {
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
    departmentName: { type: String, required: true },
    reason: { type: String, default: '' },
  },
  { _id: false }
);

const MultiDepartmentSchema = new mongoose.Schema(
  {
    primary: { type: DepartmentRefSchema, default: null },
    supporting: [DepartmentRefSchema],
  },
  { _id: false }
);

const LLMAnalysisSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['pending', 'completed', 'failed', 'not_configured'],
    default: 'pending',
  },
  summary: { type: String },
  issueType: { type: String },
  affectedService: { type: String },
  requestedAction: { type: String },
  urgencyIndicators: [{ type: String }],
  extractedLocation: { type: String },
  extractedEntities: [{ type: String }],
  contextualDetails: [{ type: String }],
  confidence: { type: Number },
  provider: { type: String, default: null }, // e.g., 'openai', 'gemini', null
  method: { type: String, default: 'heuristic_fallback' },
  processedAt: { type: Date },
}, { _id: false });

// ─── 14-Stage Complete Lifecycle Statuses ──────────────────────────────────────

const COMPLAINT_STATUSES = [
  'SUBMITTED',
  'AI_PROCESSING',
  'AWAITING_ADMIN_REVIEW',
  'CLARIFICATION_REQUIRED',
  'REJECTED',
  'APPROVED',
  'DEPARTMENT_ASSIGNMENT',
  'IN_PROGRESS',
  'PARTIALLY_RESOLVED',
  'AWAITING_VERIFICATION',
  'REQUIRES_REVIEW',
  'RESOLVED',
  'CLOSED',
  'REOPENED',

  // Legacy & Alias Compatibility
  'UNDER_REVIEW',
  'Under Review',
  'UNDER_ANALYSIS',
  'CATEGORIZED',
  'PRIORITIZED',
  'ROUTED',
  'ASSIGNED',
  'RESOLUTION_SUBMITTED',
  'UNDER_VERIFICATION',
  'VERIFIED',
  'Pending',
  'In Progress',
  'Resolved',
  'Rejected',
];

// ─── Main Complaint Schema ───────────────────────────────────────────────────

const ComplaintSchema = new mongoose.Schema(
  {
    complaintId: {
      type: String,
      unique: true,
      required: true,
      index: true,
    },
    citizenId: {
      type: String,
      required: true,
      index: true,
    },
    citizenRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    intakeSessionId: {
      type: String,
      default: null,
      index: true,
    },
    intakeIssueKey: {
      type: String,
      default: null,
    },
    pipelineDispatchedAt: {
      type: Date,
      default: null,
    },

    // Input
    originalText: { type: String, default: '' },
    language: { type: String, default: 'English' },
    inputType: {
      type: String,
      enum: ['text', 'voice', 'image', 'text+voice', 'text+image', 'voice+image', 'text+voice+image'],
      default: 'text',
    },
    hasVoice: { type: Boolean, default: false },
    voiceUrl: { type: String },
    voiceDuration: { type: Number },
    imageUrls: [{ type: String }],

    // Structured complaint content
    description: { type: String, required: true },

    // Location
    location: { type: LocationSchema, required: true },

    // AI Analysis
    llmAnalysis: { type: LLMAnalysisSchema, default: () => ({ status: 'pending' }) },

    // Classification
    category: {
      type: String,
      enum: [
        'Pothole', 'Water Supply', 'Drainage', 'Streetlight',
        'Garbage', 'Traffic', 'Stray Animals', 'Tree Fall',
        'Illegal Construction', 'Air & Noise', 'Other',
      ],
      default: 'Other',
    },
    subcategory: { type: String, default: '' },
    categorizationStatus: {
      type: String,
      enum: ['pending', 'completed', 'manual'],
      default: 'pending',
    },

    // Priority
    priority: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'MEDIUM',
    },
    priorityScore: { type: Number, min: 0, max: 100, default: 50 },
    priorityReason: { type: String, default: '' },
    priorityFactors: [{ type: String }],
    priorityStatus: {
      type: String,
      enum: ['pending', 'completed', 'manual'],
      default: 'pending',
    },

    // Duplicate Detection
    duplicateAnalysis: { type: DuplicateAnalysisSchema, default: () => ({}) },

    // Central Admin Governance & Approval
    adminApproval: { type: AdminApprovalSchema, default: () => ({ status: 'pending' }) },

    // Multi-Department Coordination & Tasks
    departments: { type: MultiDepartmentSchema, default: () => ({ primary: null, supporting: [] }) },
    taskCount: { type: Number, default: 0 },
    tasksCompleted: { type: Number, default: 0 },

    // Routing / Assignment (Preserved for compatibility)
    routing: { type: RoutingSchema, default: () => ({}) },

    // Status & Workflow
    status: {
      type: String,
      enum: COMPLAINT_STATUSES,
      default: 'SUBMITTED',
      index: true,
    },
    workflowStage: { type: String, default: 'SUBMITTED' },

    // Resolution reference
    resolutionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Resolution' },

    // Escalation
    escalationRisk: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'LOW',
    },
    escalationLevel: { type: Number, default: 0 },

    // Recurring issue reference
    recurringIssueId: { type: mongoose.Schema.Types.ObjectId, ref: 'RecurringIssue' },

    // Timing
    expectedResolutionTime: { type: Date },
    actualResolutionTime: { type: Date },
    closedAt: { type: Date },

    // Citizen feedback
    feedback: {
      rating: { type: Number, min: 1, max: 5 },
      comment: { type: String },
      tags: [{ type: String }],
      submittedAt: { type: Date },
    },

    // Citizen clarification response
    clarificationResponse: {
      responseNotes: { type: String, default: '' },
      additionalImageUrls: [{ type: String }],
      respondedAt: { type: Date },
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────

ComplaintSchema.index({ 'location.ward': 1, category: 1, createdAt: -1 });
ComplaintSchema.index({ status: 1, priority: 1 });
ComplaintSchema.index({ citizenId: 1, createdAt: -1 });
ComplaintSchema.index({ citizenRef: 1, createdAt: -1 });
ComplaintSchema.index({ 'routing.departmentId': 1, status: 1 });
ComplaintSchema.index({ 'location.latitude': 1, 'location.longitude': 1 });
ComplaintSchema.index({ expectedResolutionTime: 1 });
ComplaintSchema.index(
  { intakeIssueKey: 1 },
  { unique: true, partialFilterExpression: { intakeIssueKey: { $type: 'string' } } }
);

// ─── Virtuals ────────────────────────────────────────────────────────────────

ComplaintSchema.virtual('tasks', {
  ref: 'ComplaintTask',
  localField: 'complaintId',
  foreignField: 'complaintId',
});

// ─── Statics ─────────────────────────────────────────────────────────────────

function getComplaintSequenceModels() {
  return {
    Counter: mongoose.models.Counter || require('./Counter'),
    Escalation: mongoose.models.Escalation || require('./Escalation'),
    WorkflowEvent: mongoose.models.WorkflowEvent || require('./WorkflowEvent'),
    ComplaintTask: mongoose.models.ComplaintTask || require('./ComplaintTask'),
    Notification: mongoose.models.Notification || require('./Notification'),
    Resolution: mongoose.models.Resolution || require('./Resolution'),
    ComplaintMessage: mongoose.models.ComplaintMessage || require('./ComplaintMessage'),
    IntakeConversation: mongoose.models.IntakeConversation || require('./IntakeConversation'),
  };
}

function parseComplaintSeqForYear(complaintId, year) {
  if (!complaintId || typeof complaintId !== 'string') return null;
  const match = complaintId.trim().match(new RegExp(`^CMP-${year}-(\\d+)$`));
  if (!match) return null;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

async function scanMaxSeq(model, fieldName, year, isArrayField = false) {
  const idRegex = new RegExp(`^CMP-${year}-\\d+$`);
  const docs = isArrayField
    ? await model.find({ [fieldName]: idRegex }, { [fieldName]: 1 }).lean()
    : await model.find({ [fieldName]: idRegex }, { [fieldName]: 1 }).sort({ [fieldName]: -1 }).limit(100).lean();

  let max = 0;
  for (const doc of docs) {
    const val = doc[fieldName];
    if (Array.isArray(val)) {
      for (const item of val) {
        const parsed = parseComplaintSeqForYear(item, year);
        if (parsed !== null && parsed > max) max = parsed;
      }
    } else {
      const parsed = parseComplaintSeqForYear(val, year);
      if (parsed !== null && parsed > max) max = parsed;
    }
  }
  return max;
}

ComplaintSchema.statics.computeHighestIssuedComplaintSeq = async function (targetYear) {
  const year = targetYear || new Date().getFullYear();
  const models = getComplaintSequenceModels();
  const maxima = await Promise.all([
    scanMaxSeq(this, 'complaintId', year, false),
    scanMaxSeq(models.Escalation, 'complaintId', year, false),
    scanMaxSeq(models.WorkflowEvent, 'complaintId', year, false),
    scanMaxSeq(models.ComplaintTask, 'complaintId', year, false),
    scanMaxSeq(models.Notification, 'complaintId', year, false),
    scanMaxSeq(models.Resolution, 'complaintId', year, false),
    scanMaxSeq(models.ComplaintMessage, 'complaintId', year, false),
    scanMaxSeq(models.IntakeConversation, 'submittedComplaintIds', year, true),
  ]);
  return Math.max(1000, ...maxima);
};

ComplaintSchema.statics.checkComplaintIdCollision = async function (candidate) {
  const models = getComplaintSequenceModels();
  const hits = await Promise.all([
    this.exists({ complaintId: candidate }).then((h) => (h ? 'Complaint' : null)),
    models.Escalation.exists({ complaintId: candidate }).then((h) => (h ? 'Escalation' : null)),
    models.WorkflowEvent.exists({ complaintId: candidate }).then((h) => (h ? 'WorkflowEvent' : null)),
    models.ComplaintTask.exists({ complaintId: candidate }).then((h) => (h ? 'ComplaintTask' : null)),
    models.Notification.exists({ complaintId: candidate }).then((h) => (h ? 'Notification' : null)),
    models.Resolution.exists({ complaintId: candidate }).then((h) => (h ? 'Resolution' : null)),
    models.ComplaintMessage.exists({ complaintId: candidate }).then((h) => (h ? 'ComplaintMessage' : null)),
    models.IntakeConversation.exists({ submittedComplaintIds: candidate }).then((h) =>
      h ? 'IntakeConversation' : null
    ),
  ]);
  return hits.find(Boolean) || null;
};

ComplaintSchema.statics.generateComplaintId = async function (targetYear) {
  const year = targetYear || new Date().getFullYear();
  const { Counter } = getComplaintSequenceModels();
  const counterKey = `complaint_${year}`;

  let counterDoc = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { new: true }
  );

  // Concurrent-safe lazy initialization beyond the highest ID across ALL collections (including orphans)
  if (!counterDoc) {
    const baselineSeq = await this.computeHighestIssuedComplaintSeq(year);
    try {
      await Counter.updateOne(
        { _id: counterKey },
        { $setOnInsert: { _id: counterKey, seq: baselineSeq } },
        { upsert: true }
      );
    } catch (upsertErr) {
      if (upsertErr.code !== 11000) throw upsertErr;
    }

    counterDoc = await Counter.findOneAndUpdate(
      { _id: counterKey },
      { $inc: { seq: 1 } },
      { new: true }
    );
  }

  if (!counterDoc || typeof counterDoc.seq !== 'number') {
    throw new Error(`Unable to increment complaint sequence counter for ${year}.`);
  }

  const candidate = `CMP-${year}-${String(counterDoc.seq).padStart(6, '0')}`;
  const collidingCollection = await this.checkComplaintIdCollision(candidate);
  if (collidingCollection) {
    const err = new Error(
      `Complaint ID collision detected for ${candidate} in ${collidingCollection}. Aborting to prevent overwriting existing records.`
    );
    err.code = 'COMPLAINT_ID_COLLISION';
    err.status = 409;
    err.statusCode = 409;
    err.complaintId = candidate;
    err.collidingCollection = collidingCollection;
    throw err;
  }

  return candidate;
};

module.exports = mongoose.model('Complaint', ComplaintSchema);
