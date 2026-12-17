'use strict';

const mongoose = require('mongoose');

const IntakeMessageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    sender: { type: String, enum: ['citizen', 'assistant'], required: true },
    text: { type: String, required: true, maxlength: 4000 },
    detectedLanguage: { type: String, default: 'English' },
    responseMode: { type: String, default: 'en' },
    suggestedOptions: [{ type: String }],
    inputModality: { type: String, enum: ['text', 'voice', 'chat', 'chip', 'edit'], default: 'text' },
    attachments: [{ type: String }],
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DetectedIssueSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    category: { type: String, default: 'Other' },
    issue: { type: String, default: '' },
    suggestedDepartment: { type: String, default: '' },
    description: { type: String, default: '' },
    selectedForSubmission: { type: Boolean, default: true },
  },
  { _id: false }
);

const ExtractedStateSchema = new mongoose.Schema(
  {
    language: { type: String, default: 'English' },
    preferredResponseLanguage: { type: String, default: 'auto' },
    category: { type: String, default: null },
    issue: { type: String, default: null },
    description: { type: String, default: '' },
    originalMessages: [{ type: String }],
    location: {
      area: { type: String, default: null },
      street: { type: String, default: null },
      landmark: { type: String, default: null },
      ward: { type: String, default: null },
      addressText: { type: String, default: null },
      exact_location_known: { type: Boolean, default: null },
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
    },
    duration: { type: String, default: null },
    severity_indicators: [{ type: String }],
    impact: { type: String, default: null },
    supporting_evidence: [{ type: String }],
    missing_information: [{ type: String }],
    unknown_information: [{ type: String }],
    contradictions: [{ type: String }],
    confirmed_fields: {
      location: { type: Boolean, default: false },
      duration: { type: Boolean, default: false },
      impact: { type: Boolean, default: false },
      issue: { type: Boolean, default: false },
    },
    inferred_fields: {
      categoryConfidence: { type: Number, default: 0 },
      suggestedDepartment: { type: String, default: null },
      supportingDepartments: [{ type: String }],
    },
    multiple_issues_detected: { type: Boolean, default: false },
    issues_detected: [DetectedIssueSchema],
    requires_clarification: { type: Boolean, default: false },
    clarification_reason: { type: String, default: null },
    non_complaint_flag: { type: Boolean, default: false },
    injection_flagged: { type: Boolean, default: false },
    complaint_ready: { type: Boolean, default: false },
  },
  { _id: false }
);

const IntakeConversationSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: false, default: null, index: true },
    citizenId: { type: String, required: false, default: null, index: true },
    isGuest: { type: Boolean, default: false, index: true },
    guestTokenHash: { type: String, default: null },
    guestExpiresAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['active', 'ready', 'submitted', 'abandoned'],
      default: 'active',
      index: true,
    },
    preferredLanguage: {
      type: String,
      enum: ['auto', 'English', 'Tamil', 'Tanglish'],
      default: 'auto',
    },
    messages: [IntakeMessageSchema],
    extractedState: { type: ExtractedStateSchema, default: () => ({}) },
    citizenEditedSummary: { type: Boolean, default: false },
    submissionStatus: {
      type: String,
      enum: ['idle', 'processing', 'partial', 'submitted'],
      default: 'idle',
    },
    submissionStartedAt: { type: Date, default: null },
    submissionLockId: { type: String, default: null },
    submissionError: { type: String, default: null },
    submissionIdempotencyKey: { type: String, default: null },
    submittedIssues: [
      {
        issueKey: { type: String, required: true },
        complaintId: { type: String, required: true },
        eventLogged: { type: Boolean, default: false },
        pipelineDispatched: { type: Boolean, default: false },
        _id: false,
      },
    ],
    submittedComplaintIds: [{ type: String }],
  },
  { timestamps: true }
);

IntakeConversationSchema.index({ userId: 1, status: 1, updatedAt: -1 });
IntakeConversationSchema.index(
  { userId: 1, submissionIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { submissionIdempotencyKey: { $type: 'string' } } }
);
IntakeConversationSchema.index(
  { guestExpiresAt: 1 },
  {
    expireAfterSeconds: 0,
    partialFilterExpression: {
      isGuest: true,
      guestExpiresAt: { $type: 'date' },
    },
  }
);

module.exports = mongoose.model('IntakeConversation', IntakeConversationSchema);
