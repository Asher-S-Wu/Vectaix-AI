import crypto from 'node:crypto';
import { localizedRoute } from '@/lib/server/localizedRoute';
import { getClientIP, rateLimit } from '@/lib/rateLimit';
import { requireUserRecord, unauthorizedResponse } from '@/lib/server/api/routeHelpers';
import { readMultipart } from '@/lib/server/files/uploads';
import * as elevenlabs from '@/lib/media/server/elevenlabsAudio';
import * as minimax from '@/lib/media/server/minimaxAudio';
import { serializeVoice, serializeMiniMaxVoice } from '@/lib/media/server/audioRecords';
import { inspectAudioMetadata } from '@/lib/media/server/audioSampleInspection';
import { acquireVoiceCreationLease, assertMediaWriteLeaseActive, releaseVoiceCreationLease } from '@/lib/media/server/userOperationLeases';
import * as elShared from '@/lib/media/shared/elevenlabsAudio';
import * as mmShared from '@/lib/media/shared/minimaxAudio';
import ElevenLabsVoice from '@/models/ElevenLabsVoice';
import MiniMaxVoice from '@/models/MiniMaxVoice';
import { clearSharedVoice, getMediaSettings, getSharedAudioVoice } from '@/lib/server/media/settings';
import { httpError, withMediaLease } from '@/app/api/_helpers';

const readLimits = (mod, p) => ({ maxCount: mod[`${p}_VOICE_MAX_COUNT`], maxBytes: mod[`${p}_VOICE_SAMPLE_MAX_BYTES`], minSeconds: mod[`${p}_VOICE_SAMPLE_MIN_SECONDS`], maxSeconds: mod[`${p}_VOICE_SAMPLE_MAX_SECONDS`] });

function createVoiceRoutes(cfg) {
  const { provider, label, Model, serialize, limits, errorStatus, publicMessage } = cfg;
  const run = (fallback, fn) => localizedRoute(async (request, context) => {
    try {
      const auth = await requireUserRecord({ request, connectDb: true, select: null });
      if (!auth?.payload) return unauthorizedResponse('未登录');
      return await fn(String(auth.payload.userId), request, context);
    } catch (error) { return Response.json({ success: false, message: publicMessage(error, fallback) }, { status: errorStatus(error) }); }
  });

  const GET = run('读取声音库失败', async (userId, request) => {
    const [voices, sharedId, settings] = await Promise.all([Model.find({ userId }).sort({ createdAt: -1 }).lean(), getSharedAudioVoice(provider), getMediaSettings()]);
    const section = settings[cfg.settingsKey];
    const builtin = section.enabled && section.hasApiKey ? await cfg.listBuiltin(voices, request.signal) : [];
    const shared = sharedId && !voices.some((v) => v.voiceId === sharedId) && !builtin.some((v) => v.voiceId === sharedId)
      ? [{ profileId: `shared:${sharedId}`, voiceId: sharedId, displayName: label, status: 'trained', languages: [], shared: true }] : [];
    return Response.json({ success: true, voices: [...voices.map(serialize), ...shared, ...builtin] });
  });

  const POST = run('声音复刻失败', async (userId, request) => {
    let creationLease;
    let createdVoiceId = '';
    try {
      if (!rateLimit(`${provider}-clone:${userId}:${getClientIP(request)}`, { limit: 5, windowMs: 60000 }).success) return Response.json({ success: false, message: '声音复刻请求较多，请稍后再试' }, { status: 429 });
      const form = await readMultipart(request, limits.maxBytes + 64 * 1024);
      const displayName = typeof form.get('displayName') === 'string' ? form.get('displayName').trim() : '';
      if (!displayName || displayName.length > 60) throw httpError('请填写 1 到 60 个字的音色名称');
      if (form.get('consentConfirmed') !== 'true') throw httpError('请确认拥有声音样本的使用授权');
      const extra = cfg.parseExtra ? cfg.parseExtra(form) : {};
      const sample = form.get('sample');
      if (!(sample instanceof File) || !sample.size || sample.size > limits.maxBytes) throw httpError('请上传 20 MB 以内的声音样本');
      const ext = sample.name.split('.').pop().toLowerCase();
      if (!['mp3', 'wav', 'm4a'].includes(ext)) throw httpError('请上传 WAV、MP3 或 M4A 音频');
      let metadata;
      try { metadata = await inspectAudioMetadata(Buffer.from(await sample.arrayBuffer()), ext, { signal: request.signal }); }
      catch { throw httpError('声音样本内容有误，请重新选择可播放的音频文件'); }
      if (metadata.durationSeconds < limits.minSeconds || metadata.durationSeconds > limits.maxSeconds) throw httpError('声音样本时长须在 10 秒到 5 分钟之间');
      return await withMediaLease(userId, label, async (lease) => {
        creationLease = await acquireVoiceCreationLease(userId);
        if (await Model.countDocuments({ userId }) >= limits.maxCount) throw httpError(`最多保存 ${limits.maxCount} 个复刻音色，请先删除闲置音色`, 409);
        await assertMediaWriteLeaseActive(lease);
        const { voiceId, docFields } = await cfg.createUpstream({ displayName, sample, extra, signal: request.signal });
        createdVoiceId = voiceId;
        await assertMediaWriteLeaseActive(lease);
        const record = await Model.create({ userId, voiceId, displayName, languages: [], sampleFileName: sample.name.slice(0, 200), consentConfirmedAt: new Date(), lastStatusCheckedAt: new Date(), ...docFields });
        createdVoiceId = '';
        return Response.json({ success: true, voice: serialize(record) }, { status: 201 });
      });
    } catch (error) {
      if (cfg.logCloneError) console.error(`[${label}] clone:`, { code: error.code, status: errorStatus(error), message: publicMessage(error, '声音复刻失败'), requestId: error.requestId });
      if (createdVoiceId) await cfg.deleteUpstream(createdVoiceId).catch((e) => console.error(`[${label}] cleanup unpersisted voice:`, e));
      throw error;
    } finally { if (creationLease) await releaseVoiceCreationLease(creationLease).catch((e) => console.error(`[${label}] release voice lease:`, e)); }
  });

  const operate = (remove) => run(remove ? '删除复刻音色失败' : '刷新音色状态失败', async (userId, request, context) => {
    const { id } = await context.params;
    return withMediaLease(userId, label, async (lease) => {
      const record = await Model.findOne({ userId, profileId: id });
      if (!record) return Response.json({ success: false, message: '复刻音色不存在' }, { status: 404 });
      await assertMediaWriteLeaseActive(lease);
      if (remove) {
        await cfg.removeUpstream(record.voiceId, request.signal);
        await assertMediaWriteLeaseActive(lease);
        await clearSharedVoice(provider, record.voiceId);
        await Model.deleteOne({ userId, _id: record._id });
        return Response.json({ success: true, deleted: true });
      }
      await cfg.refreshRecord(record, request.signal);
      await assertMediaWriteLeaseActive(lease);
      record.lastStatusCheckedAt = new Date();
      await record.save();
      return Response.json({ success: true, voice: serialize(record) });
    });
  });

  return { GET, POST, getOne: operate(false), deleteOne: operate(true) };
}

export const elevenlabsVoiceRoutes = createVoiceRoutes({
  provider: 'elevenlabs', label: 'ElevenLabs', settingsKey: 'audio', Model: ElevenLabsVoice, serialize: serializeVoice,
  errorStatus: elevenlabs.elevenlabsErrorStatus, publicMessage: elevenlabs.elevenlabsPublicMessage, limits: readLimits(elShared, 'ELEVENLABS'),
  listBuiltin: async (voices, signal) => (await elevenlabs.listElevenLabsDefaultVoices({ signal })).filter((v) => !voices.some((i) => i.voiceId === v.voice_id)).map((v) => ({ profileId: `builtin:${v.voice_id}`, voiceId: v.voice_id, displayName: v.name, status: elevenlabs.elevenlabsVoiceStatus(v), languages: elevenlabs.elevenlabsVoiceLanguages(v), builtin: true })),
  createUpstream: async ({ displayName, sample, signal }) => { const up = await elevenlabs.createElevenLabsVoice({ displayName, sample, signal }); return { voiceId: up.voice_id, docFields: { status: up.requires_verification ? 'verification_required' : 'trained' } }; },
  deleteUpstream: (id) => elevenlabs.deleteElevenLabsVoice(id),
  removeUpstream: async (id, signal) => { try { await elevenlabs.deleteElevenLabsVoice(id, { signal }); } catch (e) { if (e?.code !== 'UPSTREAM_404') throw e; } },
  refreshRecord: async (record, signal) => { const up = await elevenlabs.getElevenLabsVoice(record.voiceId, { signal }); record.status = elevenlabs.elevenlabsVoiceStatus(up); record.languages = elevenlabs.elevenlabsVoiceLanguages(up); },
});

export const minimaxVoiceRoutes = createVoiceRoutes({
  provider: 'minimax', label: 'MiniMax', settingsKey: 'minimaxAudio', logCloneError: true, Model: MiniMaxVoice, serialize: serializeMiniMaxVoice,
  errorStatus: minimax.minimaxErrorStatus, publicMessage: minimax.minimaxPublicMessage, limits: readLimits(mmShared, 'MINIMAX'),
  listBuiltin: async (_voices, signal) => (await minimax.listMiniMaxVoices('system', { signal })).map((v) => ({ profileId: `builtin:${v.voice_id}`, voiceId: v.voice_id, displayName: v.voice_name || v.voice_id, description: (v.description || []).join(' '), status: 'trained', languages: minimax.minimaxVoiceLanguages(v.voice_id), builtin: true })),
  parseExtra(form) {
    const [nr, vn] = [form.get('needNoiseReduction'), form.get('needVolumeNormalization')];
    if (!['true', 'false'].includes(nr) || !['true', 'false'].includes(vn)) throw httpError('请选择是否降噪和音量归一化');
    return { needNoiseReduction: nr === 'true', needVolumeNormalization: vn === 'true' };
  },
  createUpstream: async ({ sample, extra, signal }) => ({ voiceId: (await minimax.createMiniMaxVoice({ voiceId: `Vectaix${crypto.randomUUID().replaceAll('-', '')}`, sample, ...extra, signal })).voiceId, docFields: extra }),
  deleteUpstream: (id) => minimax.deleteMiniMaxVoice(id),
  removeUpstream: (id, signal) => minimax.deleteMiniMaxVoice(id, { signal }),
  refreshRecord: async (record, signal) => { if (!record.activatedAt && (await minimax.listMiniMaxVoices('voice_cloning', { signal })).some((v) => v.voice_id === record.voiceId)) record.activatedAt = new Date(); },
});
