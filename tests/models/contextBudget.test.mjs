import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateChatInputTokens } from '../../lib/server/chat/tokenEstimation.js';
import { resolveTaskOutputTokens } from '../../lib/server/workbench/contextBudget.js';

const modelConfig = {
  provider: 'deepseek',
  contextWindow: 1048576,
  maxOutputTokens: 393216,
  nativeInputs: ['text', 'image', 'document'],
};

test('图片内容从文字预算中分离，工具图片计入输入预算', () => {
  const image = { type: 'input_image', image_url: `data:image/png;base64,${'a'.repeat(100000)}` };
  const one = estimateChatInputTokens({ inputPayload: { messages: [image] }, files: [{ category: 'image' }] });
  const two = estimateChatInputTokens({ inputPayload: { messages: [image, image] }, files: [{ category: 'image' }] });
  assert.ok(one >= 4096 && one < 4200);
  assert.ok(two - one >= 4096);
});

test('三种协议的图片均按媒体预算计算，base64体积不会作为文字计入', () => {
  const payload = 'a'.repeat(1000000);
  for (const image of [
    { type: 'input_image', image_url: `data:image/png;base64,${payload}` },
    { type: 'image_url', image_url: { url: `data:image/png;base64,${payload}` } },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: payload } },
  ]) {
    const estimate = estimateChatInputTokens({ inputPayload: { messages: [image, image] } });
    assert.ok(estimate >= 8192 && estimate < 8300);
  }
});

test('工作台按 contextWindow 和 maxOutputTokens 限制每轮输出', () => {
  assert.equal(resolveTaskOutputTokens({ inputPayload: 'hi', modelConfig }), 393216);
  assert.equal(resolveTaskOutputTokens({ inputPayload: 'x'.repeat(3127726), modelConfig }), 6000);
});

test('工作台在上下文剩余不足最小输出时明确拒绝', () => {
  assert.throws(() => resolveTaskOutputTokens({ inputPayload: 'x'.repeat(3145726), modelConfig }), /资料过多/);
});
