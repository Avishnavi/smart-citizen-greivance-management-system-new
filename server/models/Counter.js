'use strict';

const mongoose = require('mongoose');

/**
 * Atomic monotonic sequence counter (e.g. _id: 'complaint_2026').
 * Prevents ID reuse after deletions and guarantees concurrency-safe increments.
 */
const CounterSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  {
    timestamps: true,
    _id: false,
  }
);

module.exports = mongoose.model('Counter', CounterSchema);
