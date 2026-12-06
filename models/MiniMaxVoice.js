import crypto from "node:crypto";
import { defineModel, userRef, reqStr, ts } from "./_define.js";
export default defineModel("MiniMaxVoice", {
  profileId: reqStr({ unique: true, immutable: true, default: () => crypto.randomUUID() }), userId: userRef(),
  voiceId: reqStr({ unique: true, maxlength: 256 }), displayName: reqStr({ trim: true, maxlength: 60 }), languages: { type: [String], default: [] },
  consentConfirmedAt: { type: Date, required: true }, sampleFileName: reqStr({ maxlength: 200 }),
  needNoiseReduction: { type: Boolean, required: true }, needVolumeNormalization: { type: Boolean, required: true },
  activatedAt: { type: Date, default: null }, lastStatusCheckedAt: { type: Date, required: true },
}, ts, [[{ userId: 1, createdAt: -1 }]]);
