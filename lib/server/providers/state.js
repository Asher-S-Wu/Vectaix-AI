const object = value => value && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const textContent = (value, types) => typeof value === 'string' || (Array.isArray(value) && value.every(part => {
  if (!object(part) || !types.includes(part.type)) return false;
  if (part.type === 'input_image') return typeof part.image_url === 'string' && Boolean(part.image_url);
  if (part.type === 'image_url') return typeof part.image_url?.url === 'string' && Boolean(part.image_url.url);
  if (part.type === 'input_file') return typeof part.file_id === 'string' && /^file-api-[\w-]+$/.test(part.file_id);
  if (part.type === 'refusal') return typeof part.refusal === 'string';
  return typeof part.text === 'string';
}));

function checkResponses(items, invalid) {
  const pending = new Set(), used = new Set();
  for (const item of items) {
    if (!object(item)) invalid();
    if (item.type === 'function_call_output') {
      if (!pending.delete(item.call_id) || !textContent(item.output, ['input_text', 'input_image'])) invalid();
    } else if (item.type === 'function_call') {
      if (!id(item.call_id) || used.has(item.call_id) || !name(item.name) || typeof item.arguments !== 'string') invalid();
      used.add(item.call_id); pending.add(item.call_id);
    } else if (item.type === 'web_search_call') {
      if (!id(item.id) || !['completed', 'failed'].includes(item.status)
        || !['search', 'deep_search', 'read_link', 'image_search', 'deep_image_search'].includes(item.kind)
        || !object(item.action) || !['search', 'open_page', 'find_in_page'].includes(item.action.type)
        || (item.signature !== undefined && typeof item.signature !== 'string')) invalid();
    } else if (item.type === 'reasoning') {
      if (pending.size || (item.content !== undefined && !textContent(item.content, ['reasoning_text']))
        || (item.summary !== undefined && !textContent(item.summary, ['summary_text']))
        || (item.encrypted_content !== undefined && item.encrypted_content !== null && typeof item.encrypted_content !== 'string')) invalid();
    } else if (item.type === 'message' || item.type === undefined) {
      if (pending.size || !['assistant', 'user'].includes(item.role) || !textContent(item.content, item.role === 'user' ? ['input_text', 'input_image', 'input_file'] : ['output_text', 'refusal'])) invalid();
    } else invalid();
  }
  if (pending.size || items.at(-1).role !== 'assistant') invalid();
}

export function sanitizeNativeProviderState(value) {
  const result = {};
  if (!object(value)) return result;
  for (const [protocol, validate] of Object.entries({ responses: checkResponses })) {
    if (value[protocol] === undefined) continue;
    const state = value[protocol];
    const invalid = () => { throw new Error(`providerState.${protocol} invalid`); };
    if (!object(state) || typeof state.model !== 'string' || !/^[\w./:@+-]{1,200}$/.test(state.model)
      || typeof state.providerId !== 'string' || !/^[\w-]{1,64}$/.test(state.providerId) || !Array.isArray(state.items) || !state.items.length) invalid();
    validate(state.items, invalid);
    result[protocol] = { model: state.model, providerId: state.providerId, items: structuredClone(state.items) };
  }
  return result;
}
