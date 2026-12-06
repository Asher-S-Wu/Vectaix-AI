import { defineModel, refId, reqStr, ts } from "./_define.js";
export default defineModel("AuthChallenge", {
  userId: refId("User"), sessionId: refId("Session"), purpose: reqStr({ enum: ["registration", "authentication"] }),
  challenge: reqStr(), name: String, expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, ts);
