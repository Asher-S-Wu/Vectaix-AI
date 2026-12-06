import { defineModel, userRef, reqStr, ts } from "./_define.js";
export default defineModel("Passkey", {
  userId: userRef(), credentialId: reqStr({ unique: true }), publicKey: { type: Buffer, required: true, select: false },
  counter: { type: Number, required: true }, transports: [String], name: reqStr({ maxlength: 100 }), lastUsedAt: Date,
}, ts);
