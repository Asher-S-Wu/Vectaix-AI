import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb, seedMediaSettings } from '../helpers/db.mjs';
import { createSessionUser, callRoute, makeWav } from '../helpers/api.mjs';
import { playRequestedAudioOnce } from '../../lib/media/client/audioAutoPlay.mjs';
import { parseElevenLabsSpeechInput } from '../../lib/media/shared/elevenlabsAudio.js';
import { buildElevenLabsSpeechPayload, createElevenLabsVoice, synthesizeElevenLabsSpeech, listElevenLabsDefaultVoices } from '../../lib/media/server/elevenlabsAudio.js';

await setupTestDb({ storage: true, media: { audioKey: 'test-elevenlabs-key' }, env: { ELEVENLABS_API_KEY: 'test-elevenlabs-key' } });
const { default: MediaSettings } = await import('../../models/MediaSettings.js');
const { default: User } = await import('../../models/User.js');
const { default: Session } = await import('../../models/Session.js');
const { default: Voice } = await import('../../models/ElevenLabsVoice.js');
const { default: Generation } = await import('../../models/ElevenLabsAudioGeneration.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { generateElevenLabsSpeech, previewElevenLabsSpeech, resolveElevenLabsVoice } = await import('../../lib/media/server/operations/elevenlabsSpeech.js');
const voicesRoute = await import('../../app/api/media/audio/elevenlabs/voices/route.js');
const voiceRoute = await import('../../app/api/media/audio/elevenlabs/voices/[id]/route.js');
const { deleteUserAndData } = await import('../../lib/server/users/deleteUser.js');

const defaultVoiceId = 'JBFqnCBsd6RMkjVDRZzb', sharedId = '933563129e564b19a115bedd57b7406a';
const login = l => createSessionUser(l, 'elevenlabs.test');
const call = (tok, h, req, id) => callRoute(tok, h, req, { params: { id }, route: '/api/media/audio/elevenlabs/voices' });
const voiceReq = (id, method = 'GET') => new Request(`https://app.test/api/media/audio/elevenlabs/voices/${id}`, { method });
const seedVoice = (userId, status = 'verification_required', createdAt = new Date(), voiceId = randomBytes(16).toString('hex')) => Voice.create({
  userId, voiceId, displayName: '我的声音', status, languages: ['zh'], consentConfirmedAt: new Date(), sampleFileName: 'recording.wav', lastStatusCheckedAt: new Date(0), createdAt,
});
function cloneReq({ sample = makeWav(10, { tone: true }), consent = 'true', name = '我的测试声音' } = {}) {
  const form = new FormData();
  form.set('displayName', name); form.set('consentConfirmed', consent); form.set('sample', new File([sample], 'recording.wav', { type: 'audio/wav' }));
  return new Request('https://app.test/api/media/audio/elevenlabs/voices', { method: 'POST', body: form });
}
test.beforeEach(() => seedMediaSettings({ audioKey: 'test-elevenlabs-key' }));

test('ElevenLabs 参数校验、底层合成/PCM转WAV/克隆/分页/拦截及自动播放一次', async t => {
  const ref = { current: 'blob:p1' }; let plays = 0;
  const el = { play() { plays++; return Promise.resolve(); } };
  const mount = (id, a = el) => playRequestedAudioOnce({ requestId: id, pendingRequestIdRef: ref, audioElement: a });
  assert.deepEqual([mount('blob:p1'), mount('blob:p1'), plays], [true, false, 1]);
  ref.current = 'blob:p2'; assert.deepEqual([mount('blob:p1'), ref.current, mount('blob:p2'), mount('blob:p2'), plays], [false, 'blob:p2', true, false, 2]);
  ref.current = 'g2'; assert.deepEqual([mount('g2', null), ref.current, mount('g2'), mount('g2'), plays], [false, 'g2', true, false, 3]);

  const input = { text: '你好，欢迎回来。', voiceId: defaultVoiceId };
  assert.deepEqual(buildElevenLabsSpeechPayload({ ...input, speed: 1.1, stability: 0.6, similarityBoost: 0.8, style: 0.2, useSpeakerBoost: false }), {
    text: input.text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.6, similarity_boost: 0.8, style: 0.2, speed: 1.1, use_speaker_boost: false }, apply_text_normalization: 'auto',
  });
  for (const bad of [{ voiceId: '../../secret' }, { text: '字'.repeat(10001) }, { speed: 0.6 }, { speed: 1.3 }, { format: 'mp3', sampleRate: 24000 }, { stability: 1.1 }, { similarityBoost: '0.7' }, { useSpeakerBoost: 'yes' }, { model: 's2.1-pro-free' }]) assert.throws(() => parseElevenLabsSpeechInput({ ...input, ...bad }), { status: 400 });
  assert.equal(parseElevenLabsSpeechInput({ ...input, format: 'wav', sampleRate: 24000 }).sampleRate, 24000);

  const up = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.deepEqual([url, opts.headers['xi-api-key'], opts.redirect, JSON.parse(opts.body).model_id], [`https://api.elevenlabs.io/v1/text-to-speech/${defaultVoiceId}?output_format=mp3_44100_128`, 'test-elevenlabs-key', 'error', 'eleven_multilingual_v2']);
    return new Response(Buffer.from('ID3-test'), { headers: { 'content-type': 'audio/mpeg', 'request-id': 'eleven-test' } });
  });
  assert.deepEqual(await synthesizeElevenLabsSpeech(input), { audioBuffer: Buffer.from('ID3-test'), mimeType: 'audio/mpeg' });
  up.mock.mockImplementation(async url => { assert.ok(String(url).endsWith('output_format=pcm_24000')); return new Response(Buffer.from([0, 1, 2, 3]), { headers: { 'content-type': 'application/octet-stream' } }); });
  const wav = await synthesizeElevenLabsSpeech({ ...input, format: 'wav', sampleRate: 24000 });
  assert.deepEqual([wav.mimeType, wav.audioBuffer.toString('ascii', 0, 4), wav.audioBuffer.readUInt32LE(24), wav.audioBuffer.readUInt32LE(40), wav.audioBuffer.length], ['audio/wav', 'RIFF', 24000, 4, 48]);
  up.mock.mockImplementation(async (url, opts) => {
    assert.deepEqual([url, opts.body.get('name'), opts.body.get('files').name, opts.body.get('visibility'), opts.headers['Content-Type']], ['https://api.elevenlabs.io/v1/voices/add', '我的声音', 'sample.wav', null, undefined]);
    return Response.json({ voice_id: defaultVoiceId, requires_verification: true });
  });
  assert.deepEqual(await createElevenLabsVoice({ displayName: '我的声音', sample: new File(['sample'], 'sample.wav') }), { voice_id: defaultVoiceId, requires_verification: true });
  let pages = 0;
  up.mock.mockImplementation(async url => { assert.equal(new URL(url).searchParams.get('voice_type'), 'default'); pages++; return Response.json({ voices: [{ voice_id: pages === 1 ? defaultVoiceId : 'EXAVITQu4vr4xnSDxMaL', name: '系统声音' }], has_more: pages === 1, next_page_token: pages === 1 ? 'next' : null }); });
  assert.deepEqual([(await listElevenLabsDefaultVoices()).length, pages], [2, 2]);
  up.mock.resetCalls(); up.mock.mockImplementation(async () => new Response(null, { status: 429, headers: { 'request-id': 'eleven-limit' } }));
  await assert.rejects(synthesizeElevenLabsSpeech(input), { status: 429, requestId: 'eleven-limit', upstreamRejected: true }); assert.equal(up.mock.callCount(), 1);
  up.mock.mockImplementation(async () => Response.json({ secret: 'private' }));
  await assert.rejects(synthesizeElevenLabsSpeech(input), /并非音频/);
  up.mock.resetCalls(); up.mock.mockImplementation(() => { throw new Error('unexpected'); });
  await assert.rejects(synthesizeElevenLabsSpeech(input, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await MediaSettings.updateOne({ _id: 'media' }, { $unset: { 'audio.encryptedApiKey': '' } });
  await assert.rejects(synthesizeElevenLabsSpeech(input), { status: 503 }); assert.equal(up.mock.callCount(), 0);
});

test('ElevenLabs 合成/试听归属隔离、状态拦截、上游故障与系统音色直用', async t => {
  t.mock.method(console, 'error', () => {});
  const u1 = await login('el-u1'), u2 = await login('el-u2');
  const v1 = await seedVoice(u1.userId, 'trained', new Date(), '11111111111111111111111111111111');
  const v2 = await seedVoice(u2.userId, 'trained', new Date(), '22222222222222222222222222222222');
  const pvObj = { voice_id: v1.voiceId, category: 'cloned', name: '上游音色名', labels: { language: 'zh' } };
  const body = { text: '[轻声]你好。', voiceId: v1.voiceId };
  let syntheses = 0;
  const fm = t.mock.method(globalThis, 'fetch', async (url, opts) => String(url).includes('/v1/voices/') ? Response.json(pvObj) : (syntheses++, assert.equal(JSON.parse(opts.body).model_id, 'eleven_multilingual_v2'), new Response(Buffer.from('ID3-el'), { headers: { 'Content-Type': 'audio/mpeg', 'request-id': 'missing-usage' } })));
  const r1 = await generateElevenLabsSpeech({ userId: u1.userId, body });
  assert.deepEqual([r1.status, r1.data.success, r1.data.generation.model, r1.data.generation.voiceName, r1.data.generation.characters, r1.data.generation.bytes, r1.data.generation.requestId, syntheses], [201, true, 'eleven_multilingual_v2', '我的声音', undefined, undefined, undefined, 1]);
  assert.match(r1.data.generation.audioUrl, /^\/api\/files\//);
  assert.deepEqual([await Generation.countDocuments({ userId: u1.userId }), await StoredFile.countDocuments({ userId: u1.userId, ownerType: 'audio-generation' })], [1, 1]);

  const before = [await Generation.countDocuments(), await StoredFile.countDocuments()];
  fm.mock.resetCalls(); fm.mock.mockImplementation(() => { throw new Error('unexpected'); });
  for (const fn of [generateElevenLabsSpeech, previewElevenLabsSpeech]) assert.equal((await fn({ userId: u1.userId, body: { ...body, voiceId: v2.voiceId } })).status, 404);
  assert.equal(fm.mock.callCount(), 0);
  let state;
  fm.mock.mockImplementation(async () => Response.json({ ...pvObj, ...state }));
  for (const fn of [generateElevenLabsSpeech, previewElevenLabsSpeech]) for (state of [{ voice_verification: { requires_verification: true, is_verified: false } }, { safety_control: 'BAN' }, { safety_control: 'CAPTCHA' }]) assert.equal((await fn({ userId: u1.userId, body })).status, 409);
  assert.equal(fm.mock.callCount(), 6);

  fm.mock.mockImplementation(async url => String(url).includes('/v1/voices/') ? Response.json(pvObj) : Response.json({ message: 'limited' }, { status: 429 }));
  assert.equal((await generateElevenLabsSpeech({ userId: u1.userId, body })).status, 429);
  fm.mock.mockImplementation(async url => { if (String(url).includes('/v1/voices/')) return Response.json(pvObj); throw new TypeError('net'); });
  assert.equal((await generateElevenLabsSpeech({ userId: u1.userId, body })).data.success, false);
  let lang;
  fm.mock.mockImplementation(async (url, opts) => String(url).includes('/v1/voices/') ? Response.json({ ...pvObj, voice_id: v2.voiceId, labels: { language: lang } }) : (assert.equal(JSON.parse(opts.body).text, lang === 'zh' ? '你好，这是我的声音。' : 'Hello, this is my voice.'), new Response(Buffer.from('ID3-pv'), { headers: { 'Content-Type': 'audio/mpeg' } })));
  for (lang of ['zh', 'en']) assert.deepEqual((await previewElevenLabsSpeech({ userId: u2.userId, body: { voiceId: v2.voiceId } })).audioBuffer.toString(), 'ID3-pv');
  assert.deepEqual([await Generation.countDocuments(), await StoredFile.countDocuments()], before);

  syntheses = 0;
  fm.mock.mockImplementation(async url => String(url).includes('/v1/voices/') ? Response.json({ voice_id: String(url).split('/').at(-1), name: 'George', category: String(url).endsWith(defaultVoiceId) ? 'premade' : 'cloned' }) : (syntheses++, new Response(Buffer.from('ID3-sys'), { headers: { 'content-type': 'audio/mpeg' } })));
  assert.equal((await generateElevenLabsSpeech({ userId: u1.userId, body: { text: '你好', voiceId: defaultVoiceId } })).data.generation.voiceName, 'George');
  assert.deepEqual([(await generateElevenLabsSpeech({ userId: u1.userId, body: { text: '你好', voiceId: 'EXAVITQu4vr4xnSDxMaL' } })).status, syntheses], [404, 1]);
});

test('ElevenLabs 音色 API 鉴权克隆、隔离共享、刷新删除与账号删除级联清理', async t => {
  const fm = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected'); });
  for (const [h, r] of [[voicesRoute.GET, 'https://app.test/api/media/audio/elevenlabs/voices'], [voicesRoute.POST, cloneReq()], [voiceRoute.GET, voiceReq('p')], [voiceRoute.DELETE, voiceReq('p', 'DELETE')]]) assert.equal((await call(null, h, r, 'p')).status, 401);
  const inv = await login('inv');
  for (const inp of [{ sample: Buffer.from('broken') }, { sample: makeWav(1, { tone: true }) }, { consent: 'false' }]) assert.equal((await call(inv.token, voicesRoute.POST, cloneReq(inp))).status, 400);
  assert.deepEqual([fm.mock.callCount(), await Voice.countDocuments({ userId: inv.userId })], [0, 0]);

  const cloner = await login('clone'), vid = randomBytes(16).toString('hex'), sample = makeWav(10, { tone: true });
  fm.mock.mockImplementation(async (url, opts) => { assert.deepEqual([url, opts.headers['xi-api-key'], Buffer.from(await opts.body.get('files').arrayBuffer())], ['https://api.elevenlabs.io/v1/voices/add', 'test-elevenlabs-key', sample]); return Response.json({ voice_id: vid, requires_verification: true }, { status: 201 }); });
  const cr = await call(cloner.token, voicesRoute.POST, cloneReq({ sample }));
  assert.equal(cr.status, 201);
  const saved = await Voice.findOne({ profileId: (await cr.json()).voice.profileId }).lean();
  const uDoc = await User.findById(cloner.userId).select('+voiceCreationLeaseId').lean();
  assert.deepEqual([String(saved.userId), saved.voiceId, saved.status, uDoc.mediaWriteLeases, uDoc.voiceCreationLeaseId], [cloner.userId, vid, 'verification_required', [], undefined]);

  const owner = await login('own'), out = await login('out');
  const oldV = await seedVoice(owner.userId, 'verification_required', new Date(0)), newV = await seedVoice(owner.userId, 'trained');
  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => Response.json({ voices: [], has_more: false }));
  const ownData = await (await call(owner.token, voicesRoute.GET, 'https://app.test/api/media/audio/elevenlabs/voices')).json();
  assert.deepEqual(ownData.voices.filter(i => !i.shared).map(i => [i.profileId, i.status]), [[newV.profileId, 'trained'], [oldV.profileId, 'verification_required']]);
  assert.deepEqual(await (await call(owner.token, voicesRoute.GET, 'https://app.test/api/media/audio/elevenlabs/voices?query=other&page=-1&language=invalid!')).json(), ownData);
  for (const m of ['GET', 'DELETE']) assert.equal((await call(out.token, voiceRoute[m], voiceReq(oldV.profileId, m), oldV.profileId)).status, 404);

  const reqs = [];
  fm.mock.mockImplementation(async (url, opts) => { reqs.push(opts.method); return opts.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ voice_id: oldV.voiceId, name: '我的声音', category: 'cloned', verified_languages: [{ language: 'zh' }, { language: 'en' }] }); });
  assert.equal((await (await call(owner.token, voiceRoute.GET, voiceReq(oldV.profileId), oldV.profileId)).json()).voice.status, 'trained');
  assert.equal((await call(owner.token, voiceRoute.DELETE, voiceReq(oldV.profileId, 'DELETE'), oldV.profileId)).status, 200);
  assert.deepEqual([await Voice.exists({ _id: oldV._id }), reqs], [null, ['GET', 'DELETE']]);

  fm.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await call(owner.token, voiceRoute.DELETE, voiceReq(newV.profileId, 'DELETE'), newV.profileId)).status, 502); assert.ok(await Voice.exists({ _id: newV._id }));
  fm.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  assert.equal((await call(owner.token, voiceRoute.DELETE, voiceReq(newV.profileId, 'DELETE'), newV.profileId)).status, 200); assert.equal(await Voice.exists({ _id: newV._id }), null);

  fm.mock.mockImplementation(async url => String(url).includes('/v2/voices') ? Response.json({ voices: [{ voice_id: defaultVoiceId, name: 'George', category: 'premade' }], has_more: false }) : Response.json({ voice_id: sharedId, category: 'cloned', name: '共享声音', labels: { language: 'zh' } }));
  const sList = await (await call(out.token, voicesRoute.GET, 'https://app.test/api/media/audio/elevenlabs/voices')).json();
  const shared = sList.voices.find(v => v.voiceId === sharedId);
  assert.ok(shared.shared && sList.voices.some(v => v.builtin && v.displayName === 'George'));
  assert.equal((await call(out.token, voiceRoute.DELETE, voiceReq(shared.profileId, 'DELETE'), shared.profileId)).status, 404);
  assert.equal((await resolveElevenLabsVoice({ userId: out.userId, voiceId: sharedId })).voiceName, '共享声音');

  const delU = await login('del-u'), keepU = await login('keep-u');
  const dv = await seedVoice(delU.userId, 'trained'), kv = await seedVoice(keepU.userId, 'trained');
  await mongoose.connection.collection('fishvoices').insertMany([{ userId: new mongoose.Types.ObjectId(delU.userId), voiceId: 'o1' }, { userId: new mongoose.Types.ObjectId(keepU.userId), voiceId: 'o2' }]);
  fm.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(deleteUserAndData(delU.userId), { status: 502 });
  assert.deepEqual([(await User.findById(delU.userId).select('+deletionInProgress').lean()).deletionInProgress, await Session.countDocuments({ userId: delU.userId })], [true, 0]);
  fm.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  assert.deepEqual(await deleteUserAndData(delU.userId), { success: true });
  assert.deepEqual([await Voice.countDocuments({ userId: delU.userId }), await User.exists({ _id: delU.userId }), Boolean(await Voice.exists({ _id: kv._id })), await mongoose.connection.collection('fishvoices').countDocuments({ userId: new mongoose.Types.ObjectId(delU.userId) }), await mongoose.connection.collection('fishvoices').countDocuments({ userId: new mongoose.Types.ObjectId(keepU.userId) })], [0, null, true, 0, 1]);
});
