import crypto from "node:crypto";
import { defineModel, userRef, reqStr, ts } from "./_define.js";
export default defineModel("ElevenLabsVoice", {
  profileId: reqStr({ unique: true, immutable: true, default: () => crypto.randomUUID() }), userId: userRef(),
  voiceId: reqStr({ unique: true, maxlength: 64 }), displayName: reqStr({ trim: true, maxlength: 60 }),
  status: reqStr({ enum: ["trained", "verification_required"] }), languages: { type: [String], default: [] },
  consentConfirmedAt: { type: Date, required: true }, sampleFileName: reqStr({ maxlength: 200 }), lastStatusCheckedAt: { type: Date, required: true },
}, ts, [[{ userId: 1, createdAt: -1 }]]);
