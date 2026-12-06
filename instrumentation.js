const safeError = (e) => ({ errorType: /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(e?.name || "") ? e.name : "Error", code: /^[A-Z][A-Z0-9_]{0,63}$/.test(e?.code || "") ? e.code : "INTERNAL_ERROR" });

function scheduleLoop(intervalMs, label, fn, runImmediately = false) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (e) { console.error(label, safeError(e)); } finally { running = false; }
  };
  if (runImmediately) setTimeout(tick, 0).unref?.();
  setInterval(tick, intervalMs).unref?.();
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || globalThis.__vectaixStorageCleanupStarted) return;
  globalThis.__vectaixStorageCleanupStarted = true;
  try {
    const [{ default: dbConnect }, { verifyConfiguredAdminAccounts }] = await Promise.all([import("@/lib/db"), import("@/lib/admin")]);
    await dbConnect();
    await verifyConfiguredAdminAccounts();
    const [storage, { ensureUserIndexes }, { ensureSessionIndexes }, mig, { migrateGlobalSkills }, { startWorkbenchRunner }, backups] = await Promise.all([
      import("@/lib/server/storage/service"), import("@/models/User"), import("@/models/Session"),
      import("@/lib/server/settings/migration"), import("@/lib/server/skills/service"), import("@/lib/server/workbench/runner"), import("@/lib/server/backups/service"),
    ]);
    await ensureUserIndexes(); await ensureSessionIndexes(); await storage.ensureStorageReady();
    await Promise.all([storage.cleanupExpiredTemporaryFiles(), storage.cleanupOrphanedStorageFiles()]);
    await mig.migrateServiceCredentials(); await mig.migrateUserCapabilities(); await mig.migrateApplicationBrand();
    await migrateGlobalSkills(); await startWorkbenchRunner(); await backups.recoverInterruptedBackups();
    scheduleLoop(60_000, "[Backups] scheduled backup failed:", backups.runDueBackups, true);
    scheduleLoop(15 * 60_000, "[Storage] scheduled cleanup:", async () => {
      await dbConnect(); await storage.ensureStorageReady();
      await Promise.all([storage.cleanupExpiredTemporaryFiles(), storage.cleanupOrphanedStorageFiles()]);
    });
  } catch (e) { delete globalThis.__vectaixStorageCleanupStarted; throw e; }
}
