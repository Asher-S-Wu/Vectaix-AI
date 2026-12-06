import { defineModel, ObjectId, Mixed, reqStr, ts } from "./_define.js";
export default defineModel("BackupSchedule", {
  userId: { type: ObjectId, required: true, index: true }, enabled: { type: Boolean, default: true },
  frequency: reqStr({ enum: ["daily", "weekly"] }), hour: { type: Number, min: 0, max: 23, default: 2 },
  minute: { type: Number, min: 0, max: 59, default: 0 }, weekday: { type: Number, min: 0, max: 6, default: 0 },
  timezone: { type: String, enum: ["Asia/Shanghai"], default: "Asia/Shanghai" }, selection: [String],
  destination: { connectionId: String, path: String }, encryptedPassword: { type: Mixed, required: true, select: false },
  nextRunAt: { type: Date, required: true, index: true }, lastRunAt: Date, lastError: String,
}, ts);
