import mongoose from "mongoose";

export const { ObjectId, Mixed } = mongoose.Schema.Types;
export const ts = { timestamps: true };
export const reqStr = (extra = {}) => ({ type: String, required: true, ...extra });
export const userRef = (extra = {}) => ({ type: ObjectId, ref: "User", required: true, index: true, ...extra });
export const refId = (ref, extra = {}) => ({ type: ObjectId, ref, ...extra });

export function defineModel(name, fields, options = {}, indexes = []) {
  const schema = new mongoose.Schema(fields, options);
  for (const [keys, opts] of indexes) schema.index(keys, opts);
  return mongoose.models[name] || mongoose.model(name, schema);
}
