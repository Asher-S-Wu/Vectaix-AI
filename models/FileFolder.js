import { defineModel, ObjectId, refId, reqStr, ts } from "./_define.js";
export default defineModel("FileFolder", {
  userId: { type: ObjectId, required: true, index: true }, parentId: refId("FileFolder", { default: null }), name: reqStr({ trim: true, maxlength: 200 }),
}, ts, [[{ userId: 1, parentId: 1, name: 1 }, { unique: true }]]);
