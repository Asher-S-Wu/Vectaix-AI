import mongoose from "mongoose";
const cached = (global.mongoose ??= { conn: null, promise: null });
export default async function dbConnect() {
  if (cached.conn) return cached.conn;
  if (!cached.promise) { if (!process.env.MONGO_URI) throw new Error("请配置 MONGO_URI 数据库地址"); cached.promise = mongoose.connect(process.env.MONGO_URI, { bufferCommands: false }); }
  try { return (cached.conn = await cached.promise); } catch (e) { cached.promise = null; throw e; }
}
