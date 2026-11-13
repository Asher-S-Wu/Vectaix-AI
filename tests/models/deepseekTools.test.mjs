import test from 'node:test';
import assert from 'node:assert/strict';
import { uploadDeepSeekFile, synthesizeDeepSeekSpeech, transcribeDeepSeekSpeech, countSpeechCharacters } from '../../lib/server/deepseek/api.js';
const connection = { provider: { apiKey: 'server-key', baseUrl: 'https://api.deepseek.com' }, voiceId: 'tide' };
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
    return new Response(new Uint8Array([82,73,70,70]), { headers: { 'content-type': 'audio/wav' } });
  } });
  assert.equal(result.characters, 4);
  assert.equal(result.audioBuffer.length, 4);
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
