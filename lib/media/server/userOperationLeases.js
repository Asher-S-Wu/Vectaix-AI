import crypto from "node:crypto";
import mongoose from "mongoose";
import dbConnect from "@/lib/db";
import User from "@/models/User";

const SHORT_LEASE_TTL_MS = 5 * 60 * 1000;
const DELETION_LEASE_TTL_MS = 30 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const DEFAULT_DRAIN_TIMEOUT_MS = 45 * 1000;
const DRAIN_POLL_INTERVAL_MS = 500;
const heartbeatTimerSymbol = Symbol("heartbeatTimer");

export class UserOperationLeaseError extends Error {
  constructor(code, message, statusCode = 409) {
    super(message);
    this.name = "UserOperationLeaseError";
    this.code = code;
    this.statusCode = statusCode;
    this.status = statusCode;
  }
}

const leaseError = (code, message, status = 409) => new UserOperationLeaseError(code, message, status);

function assertUserId(userId) {
  if (!mongoose.isValidObjectId(userId)) throw leaseError("INVALID_USER_ID", "无效的用户 ID", 400);
}

function assertLease(lease, code, message) {
  if (!lease?.userId || !lease?.leaseId) throw leaseError(code, message, 400);
}

function clearLeaseHeartbeat(lease) {
  if (lease?.[heartbeatTimerSymbol]) clearInterval(lease[heartbeatTimerSymbol]);
}

function createLeaseWithHeartbeat({ userId, leaseId, ttlMs, renewQuery, renewField, logLabel }) {
  let expiresAt = new Date(Date.now() + ttlMs);
  const timer = setInterval(() => {
    const next = new Date(Date.now() + ttlMs);
    User.updateOne(renewQuery, { $set: { [renewField]: next } })
      .then((res) => { if (res.matchedCount === 1) expiresAt = next; })
      .catch((error) => console.error(logLabel, { errorType: error?.name || "Error", code: error?.code || "" }));
  }, HEARTBEAT_MS);
  timer.unref?.();
  const lease = { userId: userId.toString(), leaseId, get expiresAt() { return expiresAt; } };
  Object.defineProperty(lease, heartbeatTimerSymbol, { value: timer });
  return lease;
}

const expiredOrUnset = (idField, expField, now) => [
  { [idField]: { $exists: false } }, { [idField]: null },
  { [expField]: { $exists: false } }, { [expField]: null },
  { [expField]: { $lte: now } },
];

async function throwUnavailableOrBusy(userId, busyCode, busyMessage, checkDeleting = true) {
  const state = await User.findById(userId).select("_id deletionInProgress").lean();
  if (!state) throw leaseError("USER_NOT_FOUND", "用户不存在", 404);
  if (checkDeleting && state.deletionInProgress === true) {
    throw leaseError("USER_DELETING", "账号正在删除，暂时无法执行此操作", 409);
  }
  throw leaseError(busyCode, busyMessage, 409);
}

const newLeaseId = () => crypto.randomBytes(16).toString("hex");

export async function beginMediaWriteLease(userId) {
  assertUserId(userId);
  await dbConnect();
  const now = new Date();
  const leaseId = newLeaseId();
  const expiresAt = new Date(now.getTime() + SHORT_LEASE_TTL_MS);

  await User.updateOne({ _id: userId }, { $pull: { mediaWriteLeases: { expiresAt: { $lte: now } } } });
  const result = await User.updateOne(
    { _id: userId, deletionInProgress: { $ne: true } },
    { $push: { mediaWriteLeases: { leaseId, expiresAt } } },
  );
  if (result.modifiedCount !== 1) {
    await throwUnavailableOrBusy(userId, "MEDIA_WRITE_BLOCKED", "暂时无法开始媒体操作");
  }
  return createLeaseWithHeartbeat({
    userId, leaseId, ttlMs: SHORT_LEASE_TTL_MS,
    renewQuery: { _id: userId, "mediaWriteLeases.leaseId": leaseId },
    renewField: "mediaWriteLeases.$.expiresAt",
    logLabel: "[MediaWriteLease] 续租失败",
  });
}

export async function endMediaWriteLease(lease) {
  clearLeaseHeartbeat(lease);
  assertLease(lease, "INVALID_MEDIA_WRITE_LEASE", "媒体操作租约无效");
  await dbConnect();
  await User.updateOne({ _id: lease.userId }, { $pull: { mediaWriteLeases: { leaseId: lease.leaseId } } });
}

export async function assertMediaWriteLeaseActive(lease) {
  assertLease(lease, "INVALID_MEDIA_WRITE_LEASE", "媒体操作租约无效");
  await dbConnect();
  const active = await User.exists({
    _id: lease.userId,
    mediaWriteLeases: { $elemMatch: { leaseId: lease.leaseId, expiresAt: { $gt: new Date() } } },
  });
  if (!active) throw leaseError("MEDIA_WRITE_LEASE_LOST", "媒体操作已失效，未保存本次结果", 409);
}

export async function acquireVoiceCreationLease(userId) {
  assertUserId(userId);
  await dbConnect();
  const now = new Date();
  const leaseId = newLeaseId();
  const expiresAt = new Date(now.getTime() + SHORT_LEASE_TTL_MS);

  const user = await User.findOneAndUpdate(
    { _id: userId, deletionInProgress: { $ne: true }, $or: expiredOrUnset("voiceCreationLeaseId", "voiceCreationLeaseExpiresAt", now) },
    { $set: { voiceCreationLeaseId: leaseId, voiceCreationLeaseExpiresAt: expiresAt } },
    { new: true },
  ).select("_id");
  if (!user) await throwUnavailableOrBusy(userId, "VOICE_CREATION_BUSY", "已有一个声音复刻正在创建，请等待完成后再试");

  return createLeaseWithHeartbeat({
    userId, leaseId, ttlMs: SHORT_LEASE_TTL_MS,
    renewQuery: { _id: userId, voiceCreationLeaseId: leaseId },
    renewField: "voiceCreationLeaseExpiresAt",
    logLabel: "[VoiceCreationLease] 续租失败",
  });
}

export async function releaseVoiceCreationLease(lease) {
  clearLeaseHeartbeat(lease);
  assertLease(lease, "INVALID_VOICE_CREATION_LEASE", "声音复刻创建租约无效");
  await dbConnect();
  await User.updateOne(
    { _id: lease.userId, voiceCreationLeaseId: lease.leaseId },
    { $unset: { voiceCreationLeaseId: 1, voiceCreationLeaseExpiresAt: 1 } },
  );
}

export async function acquireUserDeletionFence(userId) {
  assertUserId(userId);
  await dbConnect();
  const now = new Date();
  const leaseId = newLeaseId();
  const expiresAt = new Date(now.getTime() + DELETION_LEASE_TTL_MS);
  const baseSet = { deletionInProgress: true, deletionCleanupLeaseId: leaseId, deletionCleanupLeaseExpiresAt: expiresAt };
  const pullExpired = { mediaWriteLeases: { expiresAt: { $lte: now } } };

  let user = await User.findOneAndUpdate(
    { _id: userId, deletionInProgress: { $ne: true } },
    { $set: { ...baseSet, deletionStartedAt: now }, $pull: pullExpired },
    { new: true },
  ).select("_id email deletionInProgress");

  if (!user) {
    user = await User.findOneAndUpdate(
      { _id: userId, deletionInProgress: true, $or: expiredOrUnset("deletionCleanupLeaseId", "deletionCleanupLeaseExpiresAt", now) },
      { $set: baseSet, $pull: pullExpired },
      { new: true },
    ).select("_id email deletionInProgress");
  }
  if (!user) await throwUnavailableOrBusy(userId, "USER_DELETION_BUSY", "该用户正在被删除，请稍后再试", false);

  const lease = createLeaseWithHeartbeat({
    userId, leaseId, ttlMs: DELETION_LEASE_TTL_MS,
    renewQuery: { _id: userId, deletionInProgress: true, deletionCleanupLeaseId: leaseId },
    renewField: "deletionCleanupLeaseExpiresAt",
    logLabel: "[UserDeletionFence] 续租失败",
  });
  return { lease, user };
}

export async function waitForMediaWriteLeasesToDrain(lease, { timeoutMs = DEFAULT_DRAIN_TIMEOUT_MS } = {}) {
  assertLease(lease, "INVALID_USER_DELETION_LEASE", "用户删除租约无效");
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  await dbConnect();

  while (true) {
    const now = new Date();
    const user = await User.findOneAndUpdate(
      { _id: lease.userId, deletionInProgress: true, deletionCleanupLeaseId: lease.leaseId, deletionCleanupLeaseExpiresAt: { $gt: now } },
      { $pull: { mediaWriteLeases: { expiresAt: { $lte: now } } } },
      { new: true },
    ).select("mediaWriteLeases voiceCreationLeaseId voiceCreationLeaseExpiresAt").lean();

    if (!user) throw leaseError("USER_DELETION_LEASE_LOST", "用户删除任务已由其他请求接管", 409);

    const activeWrite = (user.mediaWriteLeases || []).some((item) => item?.expiresAt && new Date(item.expiresAt).getTime() > now.getTime());
    const activeVoice = Boolean(user.voiceCreationLeaseId && user.voiceCreationLeaseExpiresAt && new Date(user.voiceCreationLeaseExpiresAt).getTime() > now.getTime());
    if (!activeWrite && !activeVoice) return;
    if (Date.now() >= deadline) {
      throw leaseError("MEDIA_WRITES_NOT_DRAINED", "仍有媒体操作正在完成，账号已保持删除中，请稍后重试删除", 409);
    }
    await new Promise((resolve) => setTimeout(resolve, DRAIN_POLL_INTERVAL_MS));
  }
}

export async function assertUserDeletionFenceActive(lease) {
  assertLease(lease, "INVALID_USER_DELETION_LEASE", "用户删除租约无效");
  await dbConnect();
  const active = await User.exists({
    _id: lease.userId, deletionInProgress: true,
    deletionCleanupLeaseId: lease.leaseId, deletionCleanupLeaseExpiresAt: { $gt: new Date() },
  });
  if (!active) throw leaseError("USER_DELETION_LEASE_LOST", "用户删除任务已由其他请求接管", 409);
}

export async function cancelUserDeletionFence(lease) {
  clearLeaseHeartbeat(lease);
  assertLease(lease, "INVALID_USER_DELETION_LEASE", "用户删除租约无效");
  await dbConnect();
  const cancelled = await User.updateOne(
    { _id: lease.userId, deletionInProgress: true, deletionCleanupLeaseId: lease.leaseId },
    { $set: { deletionInProgress: false }, $unset: { deletionStartedAt: 1, deletionCleanupLeaseId: 1, deletionCleanupLeaseExpiresAt: 1 } },
  );
  if (cancelled.matchedCount !== 1) throw leaseError("USER_DELETION_LEASE_LOST", "用户删除任务已由其他请求接管", 409);
}

export async function releaseUserDeletionCleanupLease(lease) {
  clearLeaseHeartbeat(lease);
  if (!lease?.userId || !lease?.leaseId) return;
  await dbConnect();
  await User.updateOne(
    { _id: lease.userId, deletionInProgress: true, deletionCleanupLeaseId: lease.leaseId },
    { $unset: { deletionCleanupLeaseId: 1, deletionCleanupLeaseExpiresAt: 1 } },
  );
}

export function completeUserDeletionFence(lease) {
  clearLeaseHeartbeat(lease);
}
