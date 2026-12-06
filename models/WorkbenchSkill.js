import { defineModel, Mixed, reqStr, ts } from "./_define.js";
export default defineModel("WorkbenchSkill", {
  slug: reqStr({ maxlength: 100 }), managed: { type: Boolean, default: true, required: true }, name: reqStr({ trim: true, maxlength: 100 }),
  description: { type: String, default: "", maxlength: 2000 }, content: reqStr({ maxlength: 200000 }), metadata: { type: Mixed, default: () => ({}) },
  source: { type: reqStr({ enum: ["github"] }), url: reqStr(), importedAt: Date }, revision: reqStr(), enabled: { type: Boolean, default: true },
}, ts, [[{ slug: 1 }, { unique: true, partialFilterExpression: { managed: true } }]]);
