import crypto from "node:crypto";
import { defineModel, userRef, reqStr, ts } from "./_define.js";
import { MINIMAX_AUDIO_BITRATES, MINIMAX_AUDIO_EMOTIONS, MINIMAX_AUDIO_FORMATS, MINIMAX_AUDIO_MODEL, MINIMAX_AUDIO_SAMPLE_RATES, MINIMAX_AUDIO_TEXT_MAX_LENGTH, MINIMAX_LANGUAGE_BOOSTS, MINIMAX_SOUND_EFFECTS, MINIMAX_TEXT_NORMALIZATION_MODES } from "@/lib/media/shared/minimaxAudio";
export default defineModel("MiniMaxAudioGeneration", {
  generationId: reqStr({ unique: true, immutable: true, default: () => crypto.randomUUID() }), userId: userRef(),
  model: reqStr({ enum: [MINIMAX_AUDIO_MODEL], default: MINIMAX_AUDIO_MODEL }), text: reqStr({ maxlength: MINIMAX_AUDIO_TEXT_MAX_LENGTH }),
  voiceId: reqStr({ maxlength: 256 }), voiceName: reqStr({ maxlength: 200 }), format: reqStr({ enum: [...MINIMAX_AUDIO_FORMATS] }),
  sampleRate: { type: Number, enum: [...MINIMAX_AUDIO_SAMPLE_RATES], required: true }, bitrate: { type: Number, enum: [...MINIMAX_AUDIO_BITRATES], required: true },
  speed: { type: Number, min: 0.5, max: 2, required: true }, volume: { type: Number, min: 0.1, max: 10, required: true }, pitch: { type: Number, min: -12, max: 12, required: true },
  emotion: reqStr({ enum: [...MINIMAX_AUDIO_EMOTIONS] }), languageBoost: reqStr({ enum: Object.keys(MINIMAX_LANGUAGE_BOOSTS) }),
  soundEffect: reqStr({ enum: [...MINIMAX_SOUND_EFFECTS] }), textNormalization: reqStr({ enum: [...MINIMAX_TEXT_NORMALIZATION_MODES] }), audioFileId: reqStr({ index: true }),
}, ts, [[{ userId: 1, createdAt: -1 }]]);
