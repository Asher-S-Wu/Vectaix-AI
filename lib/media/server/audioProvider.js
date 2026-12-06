export function createAudioErrorClass(name, defaultCode) {
  return class extends Error {
    constructor(message, { status = 502, code = defaultCode, requestId = '', upstreamRejected = false, upstreamMessage = '' } = {}) {
      super(message);
      this.name = name;
      Object.assign(this, { status, code, requestId, upstreamRejected, upstreamMessage });
    }
  };
}

export function audioErrorStatus(error) {
  if (error?.name === 'AbortError') return 499;
  const status = Number(error?.status ?? error?.statusCode);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

export function audioPublicMessage(ErrorClass, error, defaultMessage) {
  if (error?.name === 'AbortError') return '操作已取消';
  return error instanceof ErrorClass || audioErrorStatus(error) < 500 ? error.message : defaultMessage;
}

export function combineTimeoutSignal(signal, timeoutMs = 240_000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function readLimitedBytes(response, maximum, { label, createError }) {
  if (Number(response.headers.get('content-length')) > maximum) {
    await response.body?.cancel();
    throw createError(`${label} 返回内容超过大小限制`);
  }
  if (!response.body) throw createError(`${label} 返回了空内容`);
  const chunks = [];
  const reader = response.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw createError(`${label} 返回内容超过大小限制`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
