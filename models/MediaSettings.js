import { defineModel, Mixed } from "./_define.js";
export default defineModel("MediaSettings", { _id: { type: String, default: "media" }, image: { type: Mixed, default: {} }, audio: { type: Mixed, default: {} }, minimaxAudio: Mixed }, { timestamps: true, minimize: false });
