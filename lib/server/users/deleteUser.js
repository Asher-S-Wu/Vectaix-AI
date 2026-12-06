import mongoose from "mongoose";
import dbConnect from "@/lib/db";
import { deleteAllAuthSessionsForUser } from "@/lib/auth";
import User from "@/models/User";
import WorkbenchTask from "@/models/WorkbenchTask";
import BackupJob from "@/models/BackupJob";
import ElevenLabsVoice from "@/models/ElevenLabsVoice";
import MiniMaxVoice from "@/models/MiniMaxVoice";
import { closeBrowser } from "@/lib/server/browser/service";
import { deleteUserBackups } from "@/lib/server/backups/service";
import { clearSharedVoice } from "@/lib/server/media/settings";
import { deleteAllStoredFilesForUser } from "@/lib/server/storage/service";
import { deleteElevenLabsVoice } from "@/lib/media/server/elevenlabsAudio";
import { deleteMiniMaxVoice } from "@/lib/media/server/minimaxAudio";
import { acquireUserDeletionFence, assertUserDeletionFenceActive, cancelUserDeletionFence, completeUserDeletionFence, releaseUserDeletionCleanupLease, UserOperationLeaseError, waitForMediaWriteLeasesToDrain } from "@/lib/media/server/userOperationLeases";
import { ACTIVE_TASK_STATUSES } from "@/lib/server/workbench/config";

const USER_COLLECTIONS = ["conversations", "workspaceprojects", "filefolders", "passkeys", "authchallenges", "userconnections", "taskapprovals", "workspacedocuments", "workbenchtasks", "workbenchtaskevents", "usersettings", "elevenlabsaudiogenerations", "elevenlabsvoices", "minimaxaudiogenerations", "minimaxvoices", "fishvoices", "qwenvoices", "fishaudiogenerations", "qwenaudiogenerations"];
export async function deleteUserAndData(id) {
  await dbConnect(); let lease = null;
  try {
    const acquired = await acquireUserDeletionFence(id), userId = acquired.user._id;
    lease = acquired.lease;
    await deleteAllAuthSessionsForUser(userId); await waitForMediaWriteLeasesToDrain(lease);
    for (const [busy, code, msg] of [[await WorkbenchTask.exists({ userId, status: { $in: ACTIVE_TASK_STATUSES } }), "USER_ACTIVE_WORKBENCH_TASKS", "该用户仍有工作台任务，请等待任务结束后再删除"], [await BackupJob.exists({ userId, status: "running" }), "USER_ACTIVE_BACKUP", "该用户仍有备份或恢复任务，请等待任务完成后再删除"]]) {
      if (busy) { await cancelUserDeletionFence(lease); lease = null; throw new UserOperationLeaseError(code, msg, 409); }
    }
    for (const [provider, Voice, delRemote] of [["elevenlabs", ElevenLabsVoice, deleteElevenLabsVoice], ["minimax", MiniMaxVoice, deleteMiniMaxVoice]]) {
      for (const v of await Voice.find({ userId }).lean()) {
        await assertUserDeletionFenceActive(lease);
        try { await delRemote(v.voiceId); } catch (e) { if (e.status !== 404) throw e; }
        await assertUserDeletionFenceActive(lease); await clearSharedVoice(provider, v.voiceId); await Voice.deleteOne({ _id: v._id, userId });
      }
    }
    await assertUserDeletionFenceActive(lease); await closeBrowser(String(userId), { revoke: true }); await deleteUserBackups(userId); await deleteAllStoredFilesForUser(userId);
    await Promise.all([deleteAllAuthSessionsForUser(userId), ...USER_COLLECTIONS.map((c) => mongoose.connection.collection(c).deleteMany({ userId }))]);
    await assertUserDeletionFenceActive(lease);
    if ((await User.deleteOne({ _id: userId, deletionInProgress: true, deletionCleanupLeaseId: lease.leaseId, deletionCleanupLeaseExpiresAt: { $gt: new Date() } })).deletedCount !== 1) throw new UserOperationLeaseError("USER_DELETION_LEASE_LOST", "用户删除任务已由其他请求接管", 409);
    completeUserDeletionFence(lease); return { success: true };
  } catch (e) { if (lease) await releaseUserDeletionCleanupLease(lease).catch((err) => console.error("[UserDelete] 释放清理租约失败", { errorType: err?.name, code: err?.code })); throw e; }
}
