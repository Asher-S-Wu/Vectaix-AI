import crypto from "node:crypto";
import { defineModel, userRef, reqStr, ts } from "./_define.js";
import { ELEVENLABS_AUDIO_MODEL, ELEVENLABS_AUDIO_TEXT_MAX_LENGTH } from "@/lib/media/shared/elevenlabsAudio";
export default defineModel("ElevenLabsAudioGeneration", {
  generationId: reqStr({ unique: true, immutable: true, default: () => crypto.randomUUID() }), userId: userRef(),
  model: reqStr({ enum: [ELEVENLABS_AUDIO_MODEL], default: ELEVENLABS_AUDIO_MODEL }),
  text: reqStr({ maxlength: ELEVENLABS_AUDIO_TEXT_MAX_LENGTH }), voiceId: reqStr({ maxlength: 64 }), voiceName: reqStr({ maxlength: 200 }),
  format: reqStr({ enum: ["mp3", "wav"] }), sampleRate: { type: Number, enum: [16000, 22050, 24000, 44100, 48000], required: true },
  speed: { type: Number, min: 0.7, max: 1.2, required: true }, stability: { type: Number, min: 0, max: 1, required: true },
  similarityBoost: { type: Number, min: 0, max: 1, required: true }, style: { type: Number, min: 0, max: 1, required: true },
  useSpeakerBoost: { type: Boolean, required: true }, audioFileId: reqStr({ index: true }),
}, ts, [[{ userId: 1, createdAt: -1 }]]);
