import { defineModel, Mixed, refId, reqStr, ts } from "./_define.js";
export default defineModel("WorkbenchTaskEvent", {
  taskId: refId("WorkbenchTask", { required: true, index: true }), userId: refId("User", { required: true }),
  seq: { type: Number, required: true }, type: reqStr(), message: { type: String, default: "" }, data: Mixed,
}, ts, [[{ taskId: 1, seq: 1 }, { unique: true }]]);
