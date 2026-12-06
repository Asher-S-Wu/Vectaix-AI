import test from 'node:test';
import dns from 'node:dns/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ELEVENLABS_AUDIO_DEFAULTS } from '../../lib/media/shared/elevenlabsAudio.js';
import { MINIMAX_AUDIO_DEFAULTS } from '../../lib/media/shared/minimaxAudio.js';
import { encryptSecret } from '../../lib/server/security/secrets.mjs';

export function mockDnsLookup(address = '1.1.1.1', checkHost) {
  test.beforeEach(t => {
    const lookup = dns.lookup;
    t.mock.method(dns, 'lookup', async host => {
      if (checkHost) checkHost(host);
      return [{ address, family: 4 }];
    });
    syncBuiltinESMExports();
    t.after(() => { dns.lookup = lookup; syncBuiltinESMExports(); });
  });
}

export function mockNoDelay() {
  test.beforeEach(t => { t.mock.method(timers, 'setTimeout', async () => {}); });
}

export async function seedMediaSettings({ imageKey = 'test-image-key', audioKey = 'test-elevenlabs-key', minimaxKey = 'test-minimax-key', audioProvider = 'elevenlabs' } = {}) {
  process.env.APP_SECRETS_KEY ||= Buffer.alloc(32, 17).toString('base64');
  const { default: MediaSettings } = await import('../../models/MediaSettings.js');
  await MediaSettings.updateOne({ _id: 'media' }, { $set: {
    audioProvider,
    image: { enabled: true, baseUrl: 'https://www.micuapi.ai/v1/images', model: 'gpt-image-2.5-sunburst', size: '1024x1024', quality: 'low', count: 1, encryptedApiKey: encryptSecret(imageKey, 'media:image') },
    audio: { ...ELEVENLABS_AUDIO_DEFAULTS, enabled: true, voiceId: '933563129e564b19a115bedd57b7406a', encryptedApiKey: encryptSecret(audioKey, 'media:audio') },
    minimaxAudio: { ...MINIMAX_AUDIO_DEFAULTS, enabled: true, voiceId: 'male-qn-qingse', encryptedApiKey: encryptSecret(minimaxKey, 'media:minimaxAudio') },
  } }, { upsert: true });
}

export async function setupTestDb({ storage = false, secrets = true, media = false, dns: dnsAddr, fakeTimers = false, env = {} } = {}) {
  if (fakeTimers) mockNoDelay();
  if (media || dnsAddr) mockDnsLookup(typeof dnsAddr === 'string' ? dnsAddr : '1.1.1.1', typeof dnsAddr === 'function' ? dnsAddr : undefined);
  const mongo = await MongoMemoryServer.create();
  const dir = storage ? await mkdtemp(path.join(os.tmpdir(), 'vrelay-test-')) : null;
  process.env.MONGO_URI = mongo.getUri();
  if (dir) process.env.STORAGE_ROOT = dir;
  if (secrets) process.env.APP_SECRETS_KEY = Buffer.alloc(32, 17).toString('base64');
  Object.assign(process.env, env);
  const { default: dbConnect } = await import('../../lib/db.js');
  await dbConnect();
  if (media) await seedMediaSettings(typeof media === 'object' ? media : {});
  test.after(async () => {
    clearInterval(globalThis.__vectaixWorkbench?.timer);
    await mongoose.disconnect();
    await mongo.stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  return { mongo, dir };
}
