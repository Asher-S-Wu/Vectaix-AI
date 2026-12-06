import { defineModel, userRef, reqStr, ts } from "./_define.js";
export default defineModel("WorkspaceProject", { userId: userRef(), name: reqStr({ trim: true, maxlength: 100 }), description: { type: String, default: "", maxlength: 2000 }, instructions: { type: String, default: "", maxlength: 20000 } }, ts);
