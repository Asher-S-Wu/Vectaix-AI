import { defineModel, Mixed, refId, userRef, reqStr, ts } from "./_define.js";
export default defineModel("WorkspaceDocument", {
  userId: userRef(), projectId: refId("WorkspaceProject", { default: null, index: true }), conversationId: refId("Conversation", { default: null, index: true }),
  fileId: reqStr({ unique: true }), tables: { type: [Mixed], default: [] }, ocrSourceHash: String, chunks: [{ _id: false, locator: reqStr(), text: reqStr() }],
}, ts);
