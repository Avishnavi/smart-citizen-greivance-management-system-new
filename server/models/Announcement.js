'use strict';

const mongoose = require('mongoose');

/**
 * Announcement — official municipal public notices published by Central Admin.
 * Strictly separated from internal staff chat and ComplaintMessage threads.
 */
const AnnouncementSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Announcement title is required'],
      trim: true,
      minlength: [3, 'Title must be at least 3 characters'],
      maxlength: [160, 'Title cannot exceed 160 characters'],
    },
    description: {
      type: String,
      required: [true, 'Announcement description is required'],
      trim: true,
      minlength: [5, 'Description must be at least 5 characters'],
      maxlength: [2000, 'Description cannot exceed 2000 characters'],
    },
    audienceType: {
      type: String,
      enum: ['all_citizens', 'department', 'area'],
      default: 'all_citizens',
      index: true,
    },
    targetDepartmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
      index: true,
    },
    targetDepartmentName: {
      type: String,
      default: '',
      trim: true,
    },
    targetArea: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    severity: {
      type: String,
      enum: ['info', 'warning', 'urgent'],
      default: 'info',
    },
    publishAt: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Creator reference is required'],
    },
    createdByName: {
      type: String,
      default: 'Central Admin',
      trim: true,
    },
    submittedByRole: {
      type: String,
      enum: ['central_admin', 'department_supervisor'],
      default: 'central_admin',
      index: true,
    },
    submittedByDepartmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
      index: true,
    },
    submittedByDepartmentName: {
      type: String,
      default: '',
      trim: true,
    },
    approvalStatus: {
      type: String,
      enum: ['pending_approval', 'approved', 'rejected'],
      default: 'approved',
      index: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedByName: {
      type: String,
      default: '',
      trim: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

AnnouncementSchema.index({ isActive: 1, publishAt: 1, expiresAt: 1 });
AnnouncementSchema.index({ audienceType: 1, isActive: 1, publishAt: -1 });
AnnouncementSchema.index({ approvalStatus: 1, isActive: 1, publishAt: -1 });
AnnouncementSchema.index({ createdBy: 1, submittedByRole: 1, createdAt: -1 });
AnnouncementSchema.index({ submittedByDepartmentId: 1, approvalStatus: 1, createdAt: -1 });

module.exports = mongoose.model('Announcement', AnnouncementSchema);
