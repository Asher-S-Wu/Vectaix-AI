import { defineModel, ObjectId, Mixed, refId, reqStr, ts } from "./_define.js";
export default defineModel("BackupJob", {
  userId: { type: ObjectId, required: true, index: true }, type: { type: String, enum: ["backup", "restore", "inspect"], default: "backup" },
  status: reqStr({ enum: ["running", "completed", "failed"] }), selection: [String], destination: { connectionId: String, path: String },
  filename: String, error: String, counts: Mixed, completedAt: Date, scheduleId: refId("BackupSchedule"),
}, ts, [[{ status: 1 }, { unique: true, partialFilterExpression: { status: "running" } }]]);
