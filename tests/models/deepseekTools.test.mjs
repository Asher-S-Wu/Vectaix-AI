import test from 'node:test';
import assert from 'node:assert/strict';
import { Request as UndiciRequest } from 'undici';
import * as deepseekApi from '../../lib/server/deepseek/api.js';
import { uploadDeepSeekFile, synthesizeDeepSeekSpeech, transcribeDeepSeekSpeech, countSpeechCharacters } from '../../lib/server/deepseek/api.js';
const connection = { provider: { apiKey: 'server-key', baseUrl: 'https://api.deepseek.com' }, voiceId: 'tide' };
test('Agent直接调用DeepSeek搜索和抓取接口，保留真实来源并拒绝无效请求', async () => {
  const results = [{ title: '官方更新', url: 'https://api-docs.deepseek.com/updates/', summary: '发布应用API', snippet: '发布应用API' }];
  const search = await deepseekApi.searchDeepSeekWeb('DeepSeek 最新 API', { connection, fetchImpl: async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/search');
    assert.deepEqual(JSON.parse(init.body), { query: 'DeepSeek 最新 API', count: 5, need_content: false });
    return Response.json({ results });
  } });
  assert.deepEqual(search.results, results);
  await assert.rejects(deepseekApi.searchDeepSeekWeb('长'.repeat(129), { connection }), /128/);
  const page = await deepseekApi.fetchDeepSeekPage('https://93.184.216.34/article', { connection, fetchImpl: async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/fetch');
    assert.equal(JSON.parse(init.body).url, 'https://93.184.216.34/article');
    return Response.json({ title: '原网页', content: '# 网页原文' });
  } });
  assert.equal(page.content, '# 网页原文');
  await assert.rejects(deepseekApi.fetchDeepSeekPage('http://127.0.0.1/private', { connection }), /公开|内部/);
});
test('搜索和抓取返回明确失败时不计费，网络结果未知与其他DeepSeek工具保持各自处理规则', async () => {
  for (const status of [500, 504]) {
    const fetchImpl = async () => Response.json({ error: { message: 'upstream error' } }, { status });
    await assert.rejects(deepseekApi.searchDeepSeekWeb('测试', { connection, fetchImpl }), error => error.upstreamRejected === true);
    await assert.rejects(deepseekApi.fetchDeepSeekPage('https://93.184.216.34/article', { connection, fetchImpl }), error => error.upstreamRejected === true);
    await assert.rejects(synthesizeDeepSeekSpeech({ text: '测试', voiceId: 'stella' }, { connection, fetchImpl }), error => error.upstreamRejected === false);
  }
});
test('文件和语音表单通过实际网络库发送为multipart，保留purpose顺序与文件字节', async () => {
  const inspect = async (url, init) => {
    const request = new UndiciRequest(url, init);
    assert.match(request.headers.get('content-type'), /^multipart\/form-data; boundary=/);
    const form = await request.formData();
    assert.equal(await form.get('file').text(), 'actual-upload-bytes');
    if (String(url).endsWith('/files')) {
      assert.equal([...form.keys()][0], 'purpose');
      return Response.json({ id: 'file-api-wire', purpose: form.get('purpose') });
    }
    return Response.json({ request_id: 'asr-wire', text: '识别成功', duration_ms: 100 });
  };
  const file = new File(['actual-upload-bytes'], 'recording.wav');
  await uploadDeepSeekFile(file, { connection, fetchImpl: inspect });
  await transcribeDeepSeekSpeech(file, { connection, fetchImpl: inspect });
});
test('朗读流结束后写入真实WAV长度，生成可重新解码的完整文件', async () => {
  const wav = Buffer.alloc(364);
  wav.write('RIFF'); wav.writeUInt32LE(0xffffffff, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(0xffffffff, 40);
  const result = await synthesizeDeepSeekSpeech({ text: '测试', voiceId: 'stella' }, { connection, fetchImpl: async () => new Response(wav, { headers: { 'content-type': 'audio/wav' } }) });
  assert.equal(result.audioBuffer.readUInt32LE(4), wav.length - 8);
  assert.equal(result.audioBuffer.readUInt32LE(40), wav.length - 44);
});
test('文件按文档类型选择解析方式，先发送purpose，不把密钥放进文件', async () => {
  for (const [name, purpose] of [['report.pdf', 'rich_layout_recognition'], ['deck.pptx', 'rich_layout_recognition'], ['data.xlsx', 'user_data'], ['note.md', 'user_data']]) {
    const result = await uploadDeepSeekFile(new File(['data'], name), { connection, fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.deepseek.com/files');
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer server-key');
      assert.equal(Array.from(init.body.keys())[0], 'purpose');
      assert.equal(init.body.get('purpose'), purpose);
      return Response.json({ id: 'file-api-test', purpose, bytes: 4, filename: name });
    } });
    assert.equal(result.id, 'file-api-test');
  }
});
test('DeepSeek朗读按汉字双字符计算并发送明确音色和格式', async () => {
  assert.equal(countSpeechCharacters('你好A😀'), 6);
  const result = await synthesizeDeepSeekSpeech({ text: '你好', voiceId: 'tide' }, { connection, fetchImpl: async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/tts');
    assert.deepEqual(JSON.parse(init.body), { text: '你好', voice_id: 'tide', format: 'wav', filter_markdown: false });
    const audio = Buffer.alloc(46);
    audio.write('RIFF'); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
    audio.write('data', 36); audio.writeUInt32LE(2, 40);
    return new Response(audio, { headers: { 'content-type': 'audio/wav' } });
  } });
  assert.equal(result.characters, 4);
  assert.equal(result.audioBuffer.length, 46);
  await assert.rejects(synthesizeDeepSeekSpeech({ text: '中'.repeat(5001), voiceId: 'stella' }, { connection }), /10000/);
});
test('识别返回上游真实时长，HTTP200错误对象不能当成成功', async () => {
  const file = new File(['audio'], 'voice.wav');
  const result = await transcribeDeepSeekSpeech(file, { connection, fetchImpl: async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/asr');
    assert.equal(init.body.get('file').name, 'voice.wav');
    return Response.json({ request_id: 'asr-1', text: '你好', duration_ms: 3200 });
  } });
  assert.equal(result.duration_ms, 3200);
  await assert.rejects(transcribeDeepSeekSpeech(file, { connection, fetchImpl: async () => Response.json({ error: { message: 'server-key' } }) }), error => !error.message.includes('server-key'));
});
