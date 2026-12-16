'use strict';

const mongoose = require('mongoose');

/**
 * AdminSupervisorMessage — private 1-to-1 internal administrative channel
 * strictly between Central Admin and an individual Department Supervisor.
 * Completely isolated from ComplaintMessage department/task/group threads and citizen views.
 */
const AdminSupervisorMessageSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Central Admin ID is required'],
      index: true,
    },
    supervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Department Supervisor ID is required'],
      index: true,
    },
    departmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: [true, 'Supervisor Department ID is required'],
      index: true,
    },
    departmentName: {
      type: String,
      default: '',
      trim: true,
    },
    // Optional complaint reference metadata (informational only; grants no chat permissions)
    complaintId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Sender ID is required'],
      index: true,
    },
    senderName: {
      type: String,
      required: [true, 'Sender name is required'],
      trim: true,
    },
    senderRole: {
      type: String,
      enum: ['central_admin', 'department_supervisor'],
      required: [true, 'Sender role is required'],
      index: true,
    },
    message: {
      type: String,
      required: [true, 'Message text is required'],
      trim: true,
      maxlength: [3000, 'Message text cannot exceed 3000 characters'],
    },
    attachments: [
      {
        type: String,
      },
    ],
    isInternal: {
      type: Boolean,
      default: true,
      immutable: true,
    },
    readByAdmin: {
      type: Boolean,
      default: false,
      index: true,
    },
    readBySupervisor: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

AdminSupervisorMessageSchema.index({ supervisorId: 1, createdAt: 1 });
AdminSupervisorMessageSchema.index({ adminId: 1, supervisorId: 1, createdAt: 1 });
AdminSupervisorMessageSchema.index({ supervisorId: 1, readByAdmin: 1, senderRole: 1 });
AdminSupervisorMessageSchema.index({ supervisorId: 1, readBySupervisor: 1, senderRole: 1 });

module.exports = mongoose.model('AdminSupervisorMessage', AdminSupervisorMessageSchema);
