import { defineModel, Mixed, refId, userRef, reqStr } from "./_define.js";
export default defineModel("WorkbenchTask", {
  userId: userRef(), projectId: refId("WorkspaceProject", { default: null, index: true }), requestId: reqStr(), fingerprint: reqStr(),
  conversationId: refId("Conversation", { required: true, index: true }), userMessageId: reqStr(), modelMessageId: reqStr(),
  webSearch: { type: Mixed, default: { enabled: false } }, chatSystemPrompt: { type: String, default: "" }, thought: { type: String, default: "" },
  sourceConversationId: refId("Conversation", { default: null }), sourceContext: { type: String, default: "" }, parentTaskId: refId("WorkbenchTask", { default: null }),
  prompt: { type: String, default: "", maxlength: 16000 }, model: reqStr(), mediaSettings: { type: Mixed, default: {} },
  status: { type: String, enum: ["queued", "running", "waiting_media", "waiting_approval", "completed", "failed", "stopped", "interrupted"], default: "queued", index: true },
  stopRequested: { type: Boolean, default: false }, workerId: String, startedAt: Date, finishedAt: Date, output: { type: String, default: "" }, error: { type: String, default: "" },
  plan: { type: [{ id: String, title: String, status: { type: String, enum: ["pending", "in_progress", "completed"] } }], default: [] },
  summary: { type: String, default: "" }, eventSeq: { type: Number, default: 0 }, artifacts: { type: [Mixed], default: [] }, citations: { type: [Mixed], default: [] }, mediaTasks: { type: [Mixed], default: [] },
}, { timestamps: true, minimize: false }, [[{ userId: 1, requestId: 1 }, { unique: true }], [{ projectId: 1, userId: 1, createdAt: -1 }]]);
