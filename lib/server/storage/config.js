import path from "node:path";
export function getStorageRoot() { const c = String(process.env.STORAGE_ROOT || "").trim(); if (!c) throw new Error("缺少 STORAGE_ROOT 环境变量"); return path.resolve(c); }
export const getStorageFilesRoot = () => path.join(getStorageRoot(), "files");
