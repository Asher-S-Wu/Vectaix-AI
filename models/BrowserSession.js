import { defineModel, ObjectId, Mixed, ts } from "./_define.js";
export default defineModel("BrowserSession", { userId: { type: ObjectId, required: true, unique: true }, storageState: { type: Mixed, select: false }, savedAt: Date }, ts);
