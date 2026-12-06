import mongoose from "mongoose";
import { defineModel, Mixed, refId, reqStr } from "./_define.js";
const MessageSchema = new mongoose.Schema({
  id: String, role: reqStr(), content: { type: String, default: "" }, taskId: refId("WorkbenchTask"), taskStatus: String,
  artifacts: [Mixed], thought: String, thinkingTimeline: [Mixed], citations: [Mixed], tools: [Mixed], providerState: Mixed,
  type: { type: String, default: "text", enum: ["text", "parts", "error"] }, parts: [Mixed], createdAt: { type: Date, default: Date.now },
});
export default defineModel("Conversation", {
  userId: refId("User", { required: true }), title: { type: String, default: "New Chat" },
  projectId: refId("WorkspaceProject", { default: null, index: true }), model: { type: String, default: null },
  settings: { webSearch: { type: Mixed, default: null } }, pinned: { type: Boolean, default: false },
  activeTaskId: refId("WorkbenchTask", { default: null }), messages: [MessageSchema], updatedAt: { type: Date, default: Date.now },
});
