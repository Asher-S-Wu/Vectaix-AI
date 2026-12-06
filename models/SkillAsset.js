import { defineModel, refId, reqStr, ts } from "./_define.js";
export default defineModel("SkillAsset", {
  skillId: refId("WorkbenchSkill", { required: true, index: true }), revision: reqStr(), path: reqStr({ maxlength: 500 }),
  data: { type: Buffer, required: true }, size: { type: Number, required: true }, executable: { type: Boolean, default: false },
}, ts, [[{ skillId: 1, revision: 1, path: 1 }, { unique: true }]]);
