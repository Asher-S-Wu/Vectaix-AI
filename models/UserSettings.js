import mongoose from "mongoose";
import { defineModel, Mixed, refId, reqStr } from "./_define.js";
import { DEFAULT_ASSISTANT, DEFAULT_APPEARANCE, DEFAULT_PERMISSIONS } from "@/lib/shared/preferences.mjs";
const SystemPromptSchema = new mongoose.Schema({ name: reqStr(), content: reqStr() });
export default defineModel("UserSettings", {
  userId: refId("User", { required: true, unique: true }), avatarFileId: { type: String, default: null }, nickname: { type: String, default: "" },
  chatSystemPrompt: { type: String, default: "" }, systemPrompts: [SystemPromptSchema],
  assistant: { type: Mixed, default: () => ({ ...DEFAULT_ASSISTANT }) }, appearance: { type: Mixed, default: () => ({ ...DEFAULT_APPEARANCE }) },
  permissions: { type: Mixed, default: () => ({ ...DEFAULT_PERMISSIONS }) }, updatedAt: { type: Date, default: Date.now },
}, { minimize: false });
