'use strict';

const mongoose = require('mongoose');

/**
 * DepartmentChatGroup — persisted membership and metadata for optional internal
 * cross-department group conversations tied to multi-department complaints.
 */
const DepartmentChatGroupSchema = new mongoose.Schema(
  {
    complaintId: {
      type: String,
      required: [true, 'Complaint ID is required'],
      trim: true,
      index: true,
    },
    groupName: {
      type: String,
      required: [true, 'Group name is required'],
      trim: true,
      minlength: [3, 'Group name must be at least 3 characters'],
      maxlength: [120, 'Group name cannot exceed 120 characters'],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Creator user reference is required'],
      index: true,
    },
    createdByName: {
      type: String,
      default: '',
      trim: true,
    },
    createdByDepartmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: [true, 'Creator department reference is required'],
    },
    participatingDepartmentIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Department',
        required: true,
      },
    ],
    memberIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
    ],
    isInternal: {
      type: Boolean,
      default: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: ['active', 'archived'],
      default: 'active',
      index: true,
    },
    lastMessageAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastMessageSnippet: {
      type: String,
      default: '',
      trim: true,
      maxlength: 200,
    },
    lastMessageByName: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true }
);

DepartmentChatGroupSchema.index({ complaintId: 1, status: 1, createdAt: 1 });
DepartmentChatGroupSchema.index({ complaintId: 1, memberIds: 1, status: 1 });
DepartmentChatGroupSchema.index({ memberIds: 1, lastMessageAt: -1 });

module.exports = mongoose.model('DepartmentChatGroup', DepartmentChatGroupSchema);
