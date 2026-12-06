import { defineModel, userRef, reqStr, ts } from "./_define.js";
const Session = defineModel("Session", { tokenHash: reqStr({ unique: true, index: true }), userId: userRef(), expiresAt: { type: Date, required: true, index: { expires: 0 } } }, ts, [[{ userId: 1, expiresAt: 1 }]]);
export const ensureSessionIndexes = () => Session.createIndexes();
export default Session;
