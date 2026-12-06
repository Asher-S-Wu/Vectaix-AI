import { defineModel, Mixed, refId } from "./_define.js";
export default defineModel("PlatformSettings", { _id: { type: String, default: "platform" }, modelConfig: { type: Mixed, default: null }, sandboxConfig: { type: Mixed, default: null }, updatedBy: refId("User") }, { timestamps: true, minimize: false });
