import mongoose from "mongoose";
import UserSettings from "@/models/UserSettings";
import PlatformSettings from "@/models/PlatformSettings";
import MediaSettings from "@/models/MediaSettings";
import { DEFAULT_MODEL_SETTINGS } from "@/lib/server/models/config";
import { validateModelSettings } from "@/lib/server/models/service";
import { DEFAULT_MEDIA_SETTINGS } from "@/lib/server/media/settings";
import { encryptSecret } from "@/lib/server/security/secrets.mjs";
import { DEFAULT_ASSISTANT, DEFAULT_APPEARANCE, DEFAULT_PERMISSIONS } from "@/lib/shared/preferences.mjs";

async function runOnce(id, fn) {
  const col = mongoose.connection.collection("settings_migrations");
  if (await col.findOne({ _id: id })) return;
  await fn();
  await col.updateOne({ _id: id }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}
export const migrateApplicationBrand = () => runOnce("vectaix-application-brand-v1", () => Promise.all([
  UserSettings.updateMany({ "assistant.name": "Vrelay AI" }, { $set: { "assistant.name": DEFAULT_ASSISTANT.name } }),
  PlatformSettings.updateOne({ _id: "platform", "modelConfig.displayName": "Vrelay AI" }, { $set: { "modelConfig.displayName": DEFAULT_MODEL_SETTINGS.displayName } }),
]));
export async function migrateServiceCredentials() {
  await runOnce("vrelay-service-credentials-v1", async () => {
    const modelKey = process.env.DEEPSEEK_API_KEY?.trim(), imageKey = process.env.MICU_OPENAI_IMAGE_API_KEY?.trim();
    if (modelKey) {
      await PlatformSettings.updateOne({ _id: "platform" }, { $setOnInsert: { _id: "platform" } }, { upsert: true });
      if (!(await PlatformSettings.findById("platform").lean())?.modelConfig) {
        const modelConfig = { ...validateModelSettings({ ...DEFAULT_MODEL_SETTINGS, baseUrl: "https://api.deepseek.com", protocol: "responses", modelId: "deepseek-flash", displayName: "Vectaix AI" }), encryptedApiKey: encryptSecret(modelKey, "platform:model") };
        await PlatformSettings.updateOne({ _id: "platform", modelConfig: null }, { $set: { modelConfig } });
      }
    }
    if (imageKey) {
      await MediaSettings.updateOne({ _id: "media" }, { $setOnInsert: { _id: "media" } }, { upsert: true });
      const cur = (await MediaSettings.findById("media").lean())?.image;
      if (!cur || !Object.keys(cur).length) await MediaSettings.updateOne({ _id: "media", $or: [{ image: null }, { image: {} }] }, { $set: { image: { ...DEFAULT_MEDIA_SETTINGS.image, enabled: true, encryptedApiKey: encryptSecret(imageKey, "media:image") } } });
    }
  });
  await runOnce("vrelay-elevenlabs-audio-v1", async () => {
    const settings = await MediaSettings.findById("media").lean(), apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    const update = { $unset: { qwenAudio: "", audioProvider: "" }, $setOnInsert: { image: structuredClone(DEFAULT_MEDIA_SETTINGS.image) } };
    if (settings?.audio?.provider !== "elevenlabs") update.$set = { audio: { ...DEFAULT_MEDIA_SETTINGS.audio, ...(apiKey ? { enabled: true, encryptedApiKey: encryptSecret(apiKey, "media:audio") } : {}) } };
    for (const c of ["fishaudiogenerations", "qwenaudiogenerations"]) for await (const r of mongoose.connection.collection(c).find({}, { projection: { userId: 1, generationId: 1, audioFileId: 1 } })) {
      await mongoose.connection.collection("storedfiles").updateMany({ userId: r.userId, ownerType: "audio-generation", ownerId: r.generationId, fileId: r.audioFileId }, { $set: { ownerType: "library", ownerId: null, kind: "library" } });
    }
    await MediaSettings.updateOne({ _id: "media" }, update, { upsert: true, strict: false });
  });
  await runOnce("vrelay-deepseek-suite-v1", async () => {
    const prev = (await PlatformSettings.findById("platform").lean())?.modelConfig;
    if (prev?.suiteVersion === 1) return;
    const config = structuredClone(DEFAULT_MODEL_SETTINGS);
    if (prev?.displayName) config.displayName = prev.displayName;
    if (["https://api.deepseek.com", "https://api.deepseek.com/v1"].includes(prev?.baseUrl) && prev.encryptedApiKey) config.encryptedApiKey = prev.encryptedApiKey;
    await PlatformSettings.updateOne({ _id: "platform" }, { $set: { modelConfig: config } }, { upsert: true });
  });
}
export const migrateUserCapabilities = () => runOnce("vrelay-agent-v1", async () => {
  const db = mongoose.connection;
  await Promise.all([
    db.collection("workbenchmemories").deleteMany({}), db.collection("backupschedules").updateMany({}, { $pull: { selection: { $in: ["skills", "memories"] } } }),
    db.collection("usersettings").updateMany({}, { $unset: { memoryEnabled: "", skillsInitialized: "", chatMediaSettings: "", "permissions.microphone": "", "permissions.camera": "", "permissions.clipboard": "", "permissions.geolocation": "" } }),
    db.collection("workspaceprojects").updateMany({}, { $unset: { memoryEnabled: "" } }), db.collection("conversations").updateMany({}, { $unset: { "settings.memoryEnabled": "", "settings.disabledSkillIds": "" } }),
  ]);
  await db.collection("backupschedules").updateMany({ selection: { $size: 0 } }, { $set: { enabled: false } });
  for (const [k, v] of Object.entries({ assistant: DEFAULT_ASSISTANT, appearance: DEFAULT_APPEARANCE, permissions: DEFAULT_PERMISSIONS })) await UserSettings.updateMany({ [k]: { $exists: false } }, { $set: { [k]: v } });
});
