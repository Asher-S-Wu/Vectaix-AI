export function normalizeUsage(usage) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const input = usage?.input_tokens, output = usage?.output_tokens, cached = usage?.input_tokens_details?.cached_tokens;
  if (![input, output, cached].every(count) || cached > input) throw Object.assign(new Error('对话服务返回的 token 用量不完整'), {status: 502, publicMessage: true});
  return usage;
}
