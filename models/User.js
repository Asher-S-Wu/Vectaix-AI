import { defineModel, reqStr } from "./_define.js";
const User = defineModel("User", {
  email: reqStr(), password: reqStr(), deletionInProgress: { type: Boolean, default: false }, deletionStartedAt: { type: Date, default: null },
  deletionCleanupLeaseId: { type: String, default: null }, deletionCleanupLeaseExpiresAt: { type: Date, default: null },
  mediaWriteLeases: { type: [{ _id: false, leaseId: reqStr(), expiresAt: { type: Date, required: true } }], default: [] },
  voiceCreationLeaseId: { type: String, default: null }, voiceCreationLeaseExpiresAt: { type: Date, default: null }, createdAt: { type: Date, default: Date.now },
}, { autoIndex: false }, [[{ email: 1 }, { name: "member_email_unique", unique: true }]]);
export const ensureUserIndexes = () => User.collection.createIndex({ email: 1 }, { name: "member_email_unique", unique: true });
export default User;
