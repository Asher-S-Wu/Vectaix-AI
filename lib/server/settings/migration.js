import mongoose from 'mongoose';
import UserSettings from '@/models/UserSettings';
import PlatformSettings from '@/models/PlatformSettings';
import MediaSettings from '@/models/MediaSettings';
import { DEFAULT_MODEL_SETTINGS } from '@/lib/server/models/config';
import { validateModelSettings } from '@/lib/server/models/service';
import { DEFAULT_MEDIA_SETTINGS } from '@/lib/server/media/settings';
import { encryptSecret } from '@/lib/server/security/secrets.mjs';
import { DEFAULT_ASSISTANT, DEFAULT_APPEARANCE, DEFAULT_PERMISSIONS } from '@/lib/shared/preferences.mjs';

export async function migrateApplicationBrand() {
  const migrations = mongoose.connection.collection('settings_migrations');
  const id = 'vectaix-application-brand-v1';
  if (await migrations.findOne({ _id: id })) return;
  await UserSettings.updateMany({ 'assistant.name': 'Vrelay AI' }, { $set: { 'assistant.name': DEFAULT_ASSISTANT.name } });
  await PlatformSettings.updateOne({ _id: 'platform', 'modelConfig.displayName': 'Vrelay AI' }, { $set: { 'modelConfig.displayName': DEFAULT_MODEL_SETTINGS.displayName } });
  await migrations.updateOne({ _id: id }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}

export async function migrateServiceCredentials() {
  const migrations = mongoose.connection.collection('settings_migrations');
  const migrationId = 'vrelay-service-credentials-v1';
  if (await migrations.findOne({ _id: migrationId })) {
    await migrateElevenLabsCredentials(migrations);
    await migrateDeepSeekSuite(migrations);
    return;
  }

  const modelKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (modelKey) {
    await PlatformSettings.updateOne({ _id: 'platform' }, { $setOnInsert: { _id: 'platform' } }, { upsert: true });
    const settings = await PlatformSettings.findById('platform').lean();
    if (!settings.modelConfig) {
      const modelConfig = validateModelSettings({
        ...DEFAULT_MODEL_SETTINGS,
        baseUrl: 'https://api.deepseek.com', protocol: 'responses', modelId: 'deepseek-flash', displayName: 'Vectaix AI',

      });
      modelConfig.encryptedApiKey = encryptSecret(modelKey, 'platform:model');
      await PlatformSettings.updateOne({ _id: 'platform', modelConfig: null }, { $set: { modelConfig } });
    }
  }

  for (const [kind, envName] of Object.entries({ image: 'MICU_OPENAI_IMAGE_API_KEY' })) {
    const apiKey = process.env[envName]?.trim();
    if (!apiKey) continue;
    await MediaSettings.updateOne({ _id: 'media' }, { $setOnInsert: { _id: 'media' } }, { upsert: true });
    const settings = await MediaSettings.findById('media').lean();
    if (settings[kind] && Object.keys(settings[kind]).length) continue;
    const value = { ...DEFAULT_MEDIA_SETTINGS[kind], enabled: true, encryptedApiKey: encryptSecret(apiKey, `media:${kind}`) };
    await MediaSettings.updateOne({ _id: 'media', $or: [{ [kind]: null }, { [kind]: {} }] }, { $set: { [kind]: value } });
  }
  await migrateElevenLabsCredentials(migrations);
  await migrateDeepSeekSuite(migrations);
  await migrations.updateOne({ _id: migrationId }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}

async function migrateDeepSeekSuite(migrations) {
  const id = 'vrelay-deepseek-suite-v1';
  if (await migrations.findOne({ _id: id })) return;
  const record = await PlatformSettings.findById('platform').lean();
  const previous = record?.modelConfig;
  if (previous?.suiteVersion === 1) {
    await migrations.updateOne({ _id: id }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
    return;
  }
  const config = structuredClone(DEFAULT_MODEL_SETTINGS);
  if (previous?.displayName) config.displayName = previous.displayName;
  if (['https://api.deepseek.com', 'https://api.deepseek.com/v1'].includes(previous?.baseUrl) && previous.encryptedApiKey) config.encryptedApiKey = previous.encryptedApiKey;
  await PlatformSettings.updateOne({ _id: 'platform' }, { $set: { modelConfig: config } }, { upsert: true });
  await migrations.updateOne({ _id: id }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}

export async function migrateUserCapabilities() {
  const migrations = mongoose.connection.collection('settings_migrations');
  if (await migrations.findOne({ _id: 'vrelay-agent-v1' })) return;
  await mongoose.connection.collection('workbenchmemories').deleteMany({});
  await mongoose.connection.collection('backupschedules').updateMany({}, { $pull: { selection: { $in: ['skills', 'memories'] } } });
  await mongoose.connection.collection('backupschedules').updateMany({ selection: { $size: 0 } }, { $set: { enabled: false } });
  await mongoose.connection.collection('usersettings').updateMany({}, { $unset: {
    memoryEnabled: '', skillsInitialized: '', chatMediaSettings: '',
    'permissions.microphone': '', 'permissions.camera': '', 'permissions.clipboard': '', 'permissions.geolocation': '',
  } });
  await mongoose.connection.collection('workspaceprojects').updateMany({}, { $unset: { memoryEnabled: '' } });
  await mongoose.connection.collection('conversations').updateMany({}, { $unset: { 'settings.memoryEnabled': '', 'settings.disabledSkillIds': '' } });
  for (const [field, value] of Object.entries({ assistant: DEFAULT_ASSISTANT, appearance: DEFAULT_APPEARANCE, permissions: DEFAULT_PERMISSIONS })) {
    await UserSettings.updateMany({ [field]: { $exists: false } }, { $set: { [field]: value } });
  }
  await migrations.updateOne({ _id: 'vrelay-agent-v1' }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}

async function migrateElevenLabsCredentials(migrations) {
  const migrationId = 'vrelay-elevenlabs-audio-v1';
  if (await migrations.findOne({ _id: migrationId })) return;
  const settings = await MediaSettings.findById('media').lean();
  const update = { $unset: { qwenAudio: '', audioProvider: '' }, $setOnInsert: { image: structuredClone(DEFAULT_MEDIA_SETTINGS.image) } };
  if (settings?.audio?.provider !== 'elevenlabs') {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    update.$set = { audio: { ...DEFAULT_MEDIA_SETTINGS.audio, ...(apiKey ? { enabled: true, encryptedApiKey: encryptSecret(apiKey, 'media:audio') } : {}) } };
  }
  for (const collection of ['fishaudiogenerations', 'qwenaudiogenerations']) {
    const records = mongoose.connection.collection(collection).find({}, { projection: { userId: 1, generationId: 1, audioFileId: 1 } });
    for await (const record of records) {
      await mongoose.connection.collection('storedfiles').updateMany(
        { userId: record.userId, ownerType: 'audio-generation', ownerId: record.generationId, fileId: record.audioFileId },
        { $set: { ownerType: 'library', ownerId: null, kind: 'library' } },
      );
    }
  }
  await MediaSettings.updateOne({ _id: 'media' }, update, { upsert: true, strict: false });
  await migrations.updateOne({ _id: migrationId }, { $setOnInsert: { completedAt: new Date() } }, { upsert: true });
}
