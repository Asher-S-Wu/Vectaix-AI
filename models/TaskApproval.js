import { defineModel, ObjectId, Mixed, reqStr, ts } from "./_define.js";
export default defineModel("TaskApproval", {
  userId: { type: ObjectId, required: true, immutable: true, index: true }, taskId: { type: ObjectId, required: true, immutable: true, index: true },
  callId: reqStr({ immutable: true }), tool: reqStr({ immutable: true }), arguments: { type: Mixed, required: true, immutable: true },
  snapshot: { type: Mixed, immutable: true, select: false }, status: { type: String, enum: ["pending", "approved", "rejected", "executing", "completed", "expired", "unknown"], default: "pending" },
  expiresAt: { type: Date, required: true, immutable: true }, decidedAt: Date, executionStartedAt: Date,
}, ts, [[{ taskId: 1, callId: 1 }, { unique: true }]]);
