import { defineModel, Mixed, userRef, reqStr, ts } from "./_define.js";
export default defineModel("UserConnection", {
  userId: userRef(), name: reqStr({ maxlength: 80 }), kind: reqStr({ enum: ["mcp", "webdav", "s3", "sftp", "smb", "ftp"] }), enabled: { type: Boolean, default: true },
  config: { type: Mixed, default: {} }, secret: { type: Mixed, select: false }, tools: { type: [Mixed], default: [] },
  resources: { type: [Mixed], default: [] }, prompts: { type: [Mixed], default: [] }, testedAt: Date, oauthPending: { type: Mixed, select: false },
}, ts);
