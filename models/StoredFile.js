import { defineModel, Mixed, refId, userRef, reqStr, ts } from "./_define.js";
export default defineModel("StoredFile", {
  folderId: refId("FileFolder", { default: null, index: true }), fileId: reqStr({ unique: true, index: true }), userId: userRef(),
  storageKey: reqStr({ unique: true }), originalName: reqStr(), mimeType: reqStr(), size: { type: Number, required: true, min: 1 }, extension: reqStr(),
  category: reqStr({ enum: ["image", "video", "audio", "document"] }),
  kind: reqStr({ enum: ["library", "project-document", "project-media", "task-artifact", "chat", "avatar", "media-image", "media-video", "media-audio"] }),
  ownerType: { type: String, enum: ["library", "project", "task", "temporary", "conversation", "avatar", "image-result", "audio-generation"], default: "temporary", index: true },
  ownerId: { type: String, default: null, index: true }, audioDuration: { type: Number, default: null }, audioChannels: { type: Number, default: null },
  audioSampleRate: { type: Number, default: null }, videoDuration: { type: Number, min: 0.001, default: null }, deepseekFiles: { type: [Mixed], default: [] },
}, ts, [[{ userId: 1, ownerType: 1, createdAt: 1 }], [{ userId: 1, ownerType: 1, ownerId: 1 }], [{ kind: 1, ownerType: 1, createdAt: 1 }], [{ kind: 1, ownerType: 1, updatedAt: 1 }]]);
