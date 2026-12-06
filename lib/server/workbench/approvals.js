import path from "node:path";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import TaskApproval from "@/models/TaskApproval";
import WorkbenchTask from "@/models/WorkbenchTask";
import { getStorageRoot } from "../storage/config.js";
import { appendTaskEvent } from "./events.js";
import { workbenchError, requireObjectId } from "./apiHelpers.js";

const ACTIVE = ["pending", "approved", "executing"];
const snapPath = (userId, id) => path.join(getStorageRoot(), "approval-snapshots", requireObjectId(String(userId)), requireObjectId(String(id)));
const stopErr = (msg, code) => Object.assign(new Error(msg), { stopTask: true, code });
export async function listApprovals(userId, taskId) {
  if (!await WorkbenchTask.exists({ _id: requireObjectId(taskId), userId })) throw workbenchError("任务不存在", 404);
  await TaskApproval.updateMany({ userId, taskId, status: { $in: ["pending", "approved"] }, expiresAt: { $lte: new Date() } }, { $set: { status: "expired" } });
  return TaskApproval.find({ userId, taskId }).sort({ createdAt: 1 }).lean();
}
export async function decideApproval(userId, taskId, id, decision) {
  if (!["approved", "rejected"].includes(decision)) throw workbenchError("请选择允许或拒绝");
  const item = await TaskApproval.findOneAndUpdate({ _id: requireObjectId(id), userId, taskId: requireObjectId(taskId), status: "pending", expiresAt: { $gt: new Date() } }, { $set: { status: decision, decidedAt: new Date() } }, { new: true }).lean();
  if (!item) throw workbenchError("确认已失效或已处理", 409);
  return item;
}
export const invalidateTaskApprovals = (taskId) => TaskApproval.updateMany({ taskId, status: { $in: ACTIVE } }, { $set: { status: "unknown" } });
export const recoverApprovals = () => Promise.all([rm(path.join(getStorageRoot(), "approval-snapshots"), { recursive: true, force: true }), TaskApproval.updateMany({ status: { $in: ACTIVE } }, { $set: { status: "unknown" } })]);
export async function readApprovalSnapshot(userId, taskId, id) {
  const item = await TaskApproval.findOne({ _id: requireObjectId(id), userId, taskId: requireObjectId(taskId), status: { $in: ACTIVE }, expiresAt: { $gt: new Date() } }).select("+snapshot").lean();
  if (!item?.snapshot) throw workbenchError("待确认文件已失效", 404);
  return { ...item.snapshot, input: await readFile(snapPath(userId, id)) };
}
export async function withApproval({ task, tool, args, callId, signal, assertActive, reviewFile }, execute) {
  await assertActive();
  const id = new mongoose.Types.ObjectId(), approvalArgs = structuredClone(args);
  let filePath, snapshot, approval;
  if (reviewFile) {
    if (!Buffer.isBuffer(reviewFile.input) || reviewFile.input.length > 20971520) throw workbenchError("待确认文件不得超过 20 MB");
    filePath = snapPath(task.userId, id);
    await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    await writeFile(filePath, reviewFile.input, { flag: "wx", mode: 0o400 });
    snapshot = { name: reviewFile.name, size: reviewFile.input.length, mimeType: reviewFile.mimeType };
    approvalArgs.reviewFile = { ...snapshot, url: `/api/tasks/${task._id}/approvals/${id}/file` };
  }
  try { approval = await TaskApproval.create({ _id: id, userId: task.userId, taskId: task._id, callId, tool, arguments: approvalArgs, snapshot, expiresAt: new Date(Date.now() + 300_000) }); } catch (e) { if (filePath) await rm(filePath, { force: true }); throw e; }
  try {
    await WorkbenchTask.updateOne({ _id: task._id, userId: task.userId, status: "running" }, { $set: { status: "waiting_approval" } });
    await appendTaskEvent(task, "approval_required", "请确认外部操作", { approvalId: String(approval._id), tool, callId });
    for (;;) {
      if (signal?.aborted || !await WorkbenchTask.exists({ _id: task._id, userId: task.userId, stopRequested: false, status: { $in: ["running", "waiting_approval"] } })) throw new Error("任务已停止");
      const cur = await TaskApproval.findById(approval._id).lean();
      if (!cur || cur.expiresAt <= new Date()) { await TaskApproval.updateOne({ _id: approval._id, status: { $in: ["pending", "approved"] } }, { $set: { status: "expired" } }); throw stopErr("确认已超时，操作未执行", "APPROVAL_EXPIRED"); }
      if (cur.status === "approved") break;
      if (cur.status !== "pending") throw stopErr("操作未获确认，已取消", "APPROVAL_REJECTED");
      await delay(400, undefined, { signal });
    }
    const claimed = await TaskApproval.findOneAndUpdate({ _id: approval._id, status: "approved", expiresAt: { $gt: new Date() } }, { $set: { status: "executing", executionStartedAt: new Date() } }, { new: true }).lean();
    if (!claimed) throw stopErr("确认已使用或失效", "APPROVAL_EXPIRED");
    await WorkbenchTask.updateOne({ _id: task._id, status: "waiting_approval", stopRequested: false }, { $set: { status: "running" } });
    await assertActive();
    const res = await execute(structuredClone(claimed.arguments), { snapshotPath: filePath });
    await TaskApproval.updateOne({ _id: approval._id, status: "executing" }, { $set: { status: "completed" } });
    return res;
  } catch (e) { e.stopTask = true; await TaskApproval.updateOne({ _id: approval._id, status: { $in: ACTIVE } }, { $set: { status: "unknown" } }); throw e; }
  finally { if (filePath) await rm(filePath, { force: true }); await WorkbenchTask.updateOne({ _id: task._id, status: "waiting_approval", stopRequested: false }, { $set: { status: "running" } }); }
}
