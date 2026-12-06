import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import tls from 'node:tls';
import mongoose from 'mongoose';
import { setupTestDb, seedMediaSettings } from '../helpers/db.mjs';
import { createSessionUser, callRoute, makeWav } from '../helpers/api.mjs';
import { minimaxCloneStatus, parseMiniMaxSpeechInput } from '../../lib/media/shared/minimaxAudio.js';
import { buildMiniMaxSpeechPayload, createMiniMaxVoice, deleteMiniMaxVoice, listMiniMaxVoices, minimaxVoiceLanguages, synthesizeMiniMaxSpeech } from '../../lib/media/server/minimaxAudio.js';

await setupTestDb({ storage: true, media: true });
const { default: MediaSettings } = await import('../../models/MediaSettings.js');
const { default: Generation } = await import('../../models/MiniMaxAudioGeneration.js');
const { default: Voice } = await import('../../models/MiniMaxVoice.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { generateMiniMaxSpeech: generate, previewMiniMaxSpeech: preview } = await import('../../lib/media/server/operations/minimaxSpeech.js');
const voicesRoute = await import('../../app/api/media/audio/minimax/voices/route.js');
const voiceRoute = await import('../../app/api/media/audio/minimax/voices/[id]/route.js');
const { deleteUserAndData } = await import('../../lib/server/users/deleteUser.js');

const sysId = 'Chinese (Mandarin)_News_Anchor', enId = 'English_Graceful_Lady';
const ok = (extra = {}) => Response.json({ base_resp: { status_code: 0, status_msg: 'success' }, ...extra });
const speech = () => ok({ data: { audio: Buffer.from('ID3-minimax').toString('hex'), status: 2 }, trace_id: 'minimax-trace' });
const sysList = () => ok({ system_voice: [{ voice_id: sysId, voice_name: '新闻女声', description: ['专业播音腔'] }, { voice_id: enId, voice_name: 'Graceful Lady' }] });
const login = l => createSessionUser(l, 'minimax.test');
const call = (tok, h, req, id) => callRoute(tok, h, req, { params: { id }, route: '/api/media/audio/minimax/voices' });
const seedVoice = (userId, { createdAt = new Date(), activatedAt = null } = {}) => Voice.create({
  userId, voiceId: `Vrelay${randomBytes(12).toString('hex')}`, displayName: '我的声音', languages: [],
  consentConfirmedAt: new Date(), sampleFileName: 'voice.wav', needNoiseReduction: false, needVolumeNormalization: false, activatedAt, lastStatusCheckedAt: new Date(), createdAt,
});
function cloneReq({ consent = 'true', noise = 'true', volume = 'false', sample = makeWav(10, { tone: true }) } = {}) {
  const form = new FormData();
  form.set('displayName', '我的测试声音'); form.set('consentConfirmed', consent);
  form.set('needNoiseReduction', noise); form.set('needVolumeNormalization', volume);
  form.set('sample', new File([sample], 'recording.wav', { type: 'audio/wav' }));
  return new Request('https://app.test/api/media/audio/minimax/voices', { method: 'POST', body: form });
}
test.beforeEach(() => seedMediaSettings());

test('MiniMax 参数校验、底层合成/错误码/TLS/大整数复刻/列表删除与 7 天状态', async t => {
  const input = { text: '今天很开心(laughs)，我们出发吧。', voiceId: sysId };
  assert.deepEqual(buildMiniMaxSpeechPayload(input), { model: 'speech-2.8-hd', text: input.text, stream: false, output_format: 'hex', voice_setting: { voice_id: sysId, speed: 1, vol: 1, pitch: 0 }, audio_setting: { sample_rate: 32000, format: 'mp3', channel: 1, bitrate: 128000 }, language_boost: 'auto' });
  assert.deepEqual(buildMiniMaxSpeechPayload({ ...input, format: 'wav', sampleRate: 24000, speed: 1.5, volume: 2.5, pitch: -3, emotion: 'happy', languageBoost: 'Chinese,Yue', soundEffect: 'robotic', textNormalization: 'quality' }), { model: 'speech-2.8-hd', text: input.text, stream: false, output_format: 'hex', voice_setting: { voice_id: sysId, speed: 1.5, vol: 2.5, pitch: -3, emotion: 'happy' }, audio_setting: { sample_rate: 24000, format: 'wav', channel: 1 }, language_boost: 'Chinese,Yue', text_normalization_mode: 'quality', voice_modify: { sound_effects: 'robotic' } });
  for (const bad of [{ voiceId: ' ' }, { voiceId: 'a\u0000b' }, { text: '字'.repeat(10001) }, { speed: 0.4 }, { speed: 2.1 }, { volume: 0 }, { volume: 11 }, { pitch: 13 }, { pitch: 0.5 }, { format: 'flac' }, { sampleRate: 48000 }, { bitrate: 96000 }, { emotion: 'whisper' }, { languageBoost: 'Klingon' }, { soundEffect: 'echo' }, { textNormalization: true }, { model: 'speech-02-hd' }]) assert.throws(() => parseMiniMaxSpeechInput({ ...input, ...bad }), { status: 400 });
  for (const id of ['male-qn-qingse', 'Chinese (Mandarin)_Lyrical_Voice', 'moss_audio_ce44fc67-7ce3-11f0-8de5-96e35d26fb85', 'hindi_female_2_v1', 'Vrelay0123456789abcdef0123456789abcdef']) assert.equal(parseMiniMaxSpeechInput({ ...input, voiceId: id }).voiceId, id);
  assert.equal(parseMiniMaxSpeechInput({ ...input, voiceId: 'Santa_Claus ' }).voiceId, 'Santa_Claus');
  for (const [id, langs] of [[sysId, ['zh']], ['Cantonese_GentleLady', ['zh-yue']], [enId, ['en']], ['greek_male_1a_v1', ['el']], ['male-qn-qingse', []]]) assert.deepEqual(minimaxVoiceLanguages(id), langs);
  const now = Date.parse('2026-11-10T00:00:00Z');
  assert.deepEqual([minimaxCloneStatus({ activatedAt: null, createdAt: '2026-11-04T00:00:00Z' }, now), minimaxCloneStatus({ activatedAt: null, createdAt: '2026-11-02T00:00:00Z' }, now), minimaxCloneStatus({ activatedAt: '2026-11-03T00:00:00Z', createdAt: '2026-10-01T00:00:00Z' }, now)], ['pending_activation', 'expired', 'trained']);

  let connOpts;
  const tlsMock = t.mock.method(tls, 'connect', o => { connOpts = o; throw new Error('inspect'); });
  await assert.rejects(synthesizeMiniMaxSpeech(input)); tlsMock.mock.restore();
  assert.deepEqual([connOpts.ALPNProtocols, connOpts.ecdhCurve, connOpts.rejectUnauthorized !== false], [['http/1.1'], 'X25519', true]);

  const up = t.mock.method(globalThis, 'fetch', async (url, opts) => { assert.deepEqual([url, opts.headers.Authorization, opts.redirect], ['https://api.minimax.cn/v1/t2a_v2', 'Bearer test-minimax-key', 'error']); return speech(); });
  assert.deepEqual(await synthesizeMiniMaxSpeech(input), { audioBuffer: Buffer.from('ID3-minimax'), mimeType: 'audio/mpeg' });
  up.mock.mockImplementation(async () => ok({ data: { audio: '52494646' } }));
  assert.equal((await synthesizeMiniMaxSpeech({ ...input, format: 'wav' })).mimeType, 'audio/wav');
  up.mock.resetCalls();
  up.mock.mockImplementation(async () => Response.json({ base_resp: { status_code: 1002, status_msg: 'rate limit' }, trace_id: 'trace-limit' }));
  await assert.rejects(synthesizeMiniMaxSpeech(input), { status: 429, requestId: 'trace-limit', upstreamRejected: true, code: 'MINIMAX_1002' });
  assert.equal(up.mock.callCount(), 1);
  for (const [code, status, message] of [[1004, 503, /密钥无效/], [1008, 503, /余额不足/], [1026, 400, /安全审核/], [2054, 404, /不存在/], [2038, 403, /实名认证/]]) {
    up.mock.mockImplementation(async () => Response.json({ base_resp: { status_code: code }, trace_id: 't' }));
    await assert.rejects(synthesizeMiniMaxSpeech(input), { status, upstreamRejected: true, message });
  }
  for (const [impl, match] of [
    [async () => Response.json({ base_resp: { status_code: 1000 } }), { status: 502, upstreamRejected: false }],
    [async () => new Response('busy', { status: 503 }), { status: 502, upstreamRejected: false }],
    [async () => ok({ data: { audio: 'xyz1' } }), /音频数据有误/],
    [async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) }); }, { status: 504, code: 'MINIMAX_CONNECT_TIMEOUT', upstreamRejected: true }],
    [async () => { throw new DOMException('timeout', 'TimeoutError'); }, { status: 504, upstreamRejected: false }],
    [async () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('terminated', { cause: Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET', http2ErrorCode: 2 }) })); } })), { status: 502, code: 'MINIMAX_CONNECTION_INTERRUPTED', upstreamRejected: false }],
  ]) { up.mock.mockImplementation(impl); await assert.rejects(synthesizeMiniMaxSpeech(input), match); }
  up.mock.mockImplementation(async () => ok({ data: { audio: 'abcd' } }));
  assert.deepEqual((await synthesizeMiniMaxSpeech(input)).audioBuffer, Buffer.from('abcd', 'hex'));

  up.mock.mockImplementation(async (url, opts) => url.endsWith('/upload')
    ? new Response('{"file":{"file_id":12345678901234567890,"bytes":6,"purpose":"voice_clone"},"base_resp":{"status_code":0}}')
    : (assert.match(opts.body, /^\{"file_id":12345678901234567890,/), ok({ input_sensitive: false })));
  assert.equal((await createMiniMaxVoice({ voiceId: 'Vrelay0123456789abcdef', sample: new File(['s'], 's.wav'), needNoiseReduction: true, needVolumeNormalization: false })).voiceId, 'Vrelay0123456789abcdef');
  const upOk = () => new Response('{"file":{"file_id":42},"base_resp":{"status_code":0}}');
  for (const [resp, exp] of [[ok({ input_sensitive: { type: 2 } }), { status: 400, message: /安全审核/ }], [Response.json({ base_resp: { status_code: 2038 } }), { status: 403, message: /实名认证/ }]]) {
    up.mock.mockImplementation(async url => url.endsWith('/upload') ? upOk() : resp);
    await assert.rejects(createMiniMaxVoice({ voiceId: 'Vrelay0123456789', sample: new File(['x'], 'a.mp3'), needNoiseReduction: false, needVolumeNormalization: false }), exp);
  }
  for (const resp of [Response.json({ base_resp: { status_code: 2013, status_msg: 'invalid params, voice_id does not exist' } }), Response.json({ base_resp: { status_code: 2054 } })]) { up.mock.mockImplementation(async () => resp); await deleteMiniMaxVoice('VrelayDel'); }
  up.mock.mockImplementation(async () => Response.json({ base_resp: { status_code: 2013, status_msg: 'voice_type is invalid' } }));
  await assert.rejects(deleteMiniMaxVoice('VrelayDel'), { status: 400, code: 'MINIMAX_2013' });
  up.mock.mockImplementation(async (_u, opts) => JSON.parse(opts.body).voice_type === 'system' ? ok({ system_voice: [{ voice_id: sysId }, { voice_id: 'Santa_Claus ' }] }) : ok({ voice_cloning: null }));
  assert.deepEqual([(await listMiniMaxVoices('system')).map(v => v.voice_id), await listMiniMaxVoices('voice_cloning')], [[sysId, 'Santa_Claus'], []]);
  up.mock.mockImplementation(async () => ok({ system_voice: [{ voice_id: 42 }] }));
  await assert.rejects(listMiniMaxVoices('system'), /音色信息有误/);

  up.mock.resetCalls(); up.mock.mockImplementation(() => { throw new Error('unexpected'); });
  await assert.rejects(synthesizeMiniMaxSpeech(input, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await MediaSettings.updateOne({ _id: 'media' }, { $unset: { 'minimaxAudio.encryptedApiKey': '' } });
  await assert.rejects(synthesizeMiniMaxSpeech(input), { status: 503 }); assert.equal(up.mock.callCount(), 0);
});

test('MiniMax 集成：激活历史、系统/共享/隔离、声音库 API、复刻、刷新删除与账号删除级联', async t => {
  t.mock.method(console, 'error', () => {});
  const u1 = await login('mm-u1'), u2 = await login('mm-u2');
  const v1 = await seedVoice(u1.userId), v2 = await seedVoice(u2.userId), expV = await seedVoice(u1.userId, { createdAt: new Date(Date.now() - 8 * 86400_000) });
  const fm = t.mock.method(globalThis, 'fetch', async () => speech());
  const r1 = await generate({ userId: u1.userId, body: { text: '今天很开心(laughs)。', voiceId: v1.voiceId, emotion: 'happy', speed: 1.2 } });
  assert.deepEqual([r1.status, r1.data.success, r1.data.generation.model, r1.data.generation.voiceName, r1.data.generation.emotion, (await Voice.findById(v1._id).lean()).activatedAt instanceof Date, await Generation.countDocuments({ userId: u1.userId }), await StoredFile.countDocuments({ userId: u1.userId, ownerType: 'audio-generation' })], [201, true, 'speech-2.8-hd', '我的声音', 'happy', true, 1, 1]);

  const texts = [];
  fm.mock.mockImplementation(async (url, opts) => url.endsWith('/get_voice') ? sysList() : (texts.push(JSON.parse(opts.body).text), speech()));
  assert.equal((await generate({ userId: u2.userId, body: { text: '大家好', voiceId: sysId } })).data.generation.voiceName, '新闻女声');
  for (const vid of [sysId, enId]) assert.equal((await preview({ userId: u2.userId, body: { voiceId: vid } })).audioBuffer.toString(), 'ID3-minimax');
  assert.deepEqual([texts, await Generation.countDocuments({ userId: u2.userId })], [['大家好', '你好，这是我的声音。', 'Hello, this is my voice.'], 1]);

  fm.mock.mockImplementation(async (url, opts) => url.endsWith('/get_voice') ? ok({ system_voice: [{ voice_id: 'Santa_Claus ', voice_name: 'Santa Claus' }] }) : (assert.equal(JSON.parse(opts.body).voice_setting.voice_id, 'Santa_Claus'), speech()));
  assert.equal((await (await call(u1.token, voicesRoute.GET, 'https://app.test/api/media/audio/minimax/voices')).json()).voices.find(v => v.builtin).voiceId, 'Santa_Claus');
  for (const vid of ['Santa_Claus', 'Santa_Claus ']) assert.equal((await preview({ userId: u1.userId, body: { voiceId: vid } })).status, 200);

  await MediaSettings.updateOne({ _id: 'media' }, { $set: { 'minimaxAudio.voiceId': v1.voiceId } });
  fm.mock.mockImplementation(async url => url.endsWith('/get_voice') ? sysList() : speech());
  assert.equal((await generate({ userId: u2.userId, body: { text: '你好', voiceId: v1.voiceId } })).status, 201);
  assert.equal((await (await call(u2.token, voicesRoute.GET, 'https://app.test/api/media/audio/minimax/voices')).json()).voices.find(i => i.voiceId === v1.voiceId).shared, true);
  await seedMediaSettings();

  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => sysList());
  for (const [vid, st] of [[v2.voiceId, 404], ['Vrelay-missing', 404], [expV.voiceId, 409]]) for (const fn of [generate, preview]) assert.equal((await fn({ userId: u1.userId, body: { text: '你好', voiceId: vid } })).status, st);
  for (const [h, r] of [[voicesRoute.GET, 'https://app.test/api/media/audio/minimax/voices'], [voicesRoute.POST, cloneReq()], [voiceRoute.GET, 'https://app.test/x'], [voiceRoute.DELETE, new Request('https://app.test/x', { method: 'DELETE' })]]) assert.equal((await call(null, h, r, 'p')).status, 401);

  fm.mock.mockImplementation(async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) }); });
  assert.equal((await preview({ userId: u1.userId, body: { voiceId: v1.voiceId } })).status, 504);

  fm.mock.resetCalls(); fm.mock.mockImplementation(() => { throw new Error('unexpected'); });
  for (const inp of [{ consent: 'false' }, { noise: 'maybe' }, { sample: makeWav(1, { tone: true }) }, { sample: Buffer.from('broken') }]) assert.equal((await call(u1.token, voicesRoute.POST, cloneReq(inp))).status, 400);
  let cloned;
  fm.mock.mockImplementation(async (url, opts) => url.endsWith('/upload') ? new Response('{"file":{"file_id":987654321},"base_resp":{"status_code":0}}') : (cloned = JSON.parse(opts.body), ok({ input_sensitive: false })));
  const cr = await call(u1.token, voicesRoute.POST, cloneReq()), { voice: cv } = await cr.json();
  assert.ok(cr.status === 201 && cv.status === 'pending_activation' && /^Vectaix[0-9a-f]{32}$/.test(cloned.voice_id) && cloned.file_id === 987654321);
  fm.mock.mockImplementation(async url => url.endsWith('/upload') ? new Response('{"file":{"file_id":1},"base_resp":{"status_code":0}}') : Response.json({ base_resp: { status_code: 2038 } }));
  assert.equal((await call(u2.token, voicesRoute.POST, cloneReq())).status, 403);

  fm.mock.mockImplementation(async url => url.endsWith('/get_voice') ? ok({ voice_cloning: [{ voice_id: cv.voiceId, created_time: '2026-11-03' }] }) : Response.json({ base_resp: { status_code: 2013, status_msg: 'voice_type is invalid' } }));
  for (const m of ['GET', 'DELETE']) assert.equal((await call(u2.token, voiceRoute[m], new Request('https://app.test/x', { method: m }), cv.profileId)).status, 404);
  assert.equal((await (await call(u1.token, voiceRoute.GET, 'https://app.test/x', cv.profileId)).json()).voice.status, 'trained');
  assert.equal((await call(u1.token, voiceRoute.DELETE, new Request('https://app.test/x', { method: 'DELETE' }), cv.profileId)).status, 400);
  fm.mock.mockImplementation(async () => Response.json({ base_resp: { status_code: 2013, status_msg: 'invalid params, voice_id does not exist' } }));
  assert.equal((await call(u1.token, voiceRoute.DELETE, new Request('https://app.test/x', { method: 'DELETE' }), cv.profileId)).status, 200);
  assert.equal(await Voice.exists({ profileId: cv.profileId }), null);

  const deleted = [];
  fm.mock.mockImplementation(async (url, opts) => { if (url.includes('elevenlabs')) throw new Error('unexpected'); deleted.push(JSON.parse(opts.body).voice_id); return ok(); });
  assert.deepEqual(await deleteUserAndData(u1.userId), { success: true });
  assert.deepEqual([await Voice.countDocuments({ userId: u1.userId }), await Generation.countDocuments({ userId: u1.userId }), Boolean(await Voice.exists({ _id: v2._id })), deleted.length >= 1], [0, 0, true, true]);
});
