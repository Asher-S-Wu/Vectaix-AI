import { getModelConnection } from '@/lib/server/models/service';
import { beginMediaWriteLease, assertMediaWriteLeaseActive, endMediaWriteLease } from '@/lib/media/server/userOperationLeases';
import { createStoredFile, serializeStoredFile } from '@/lib/server/storage/service';
import { synthesizeDeepSeekSpeech, transcribeDeepSeekSpeech } from './api';
import { billDeepSeekOperation } from './billing';

export async function generateDeepSeekSpeech({ userId, body, clientOperationId, signal }) {
  const connection = await getModelConnection();
  const voiceId = body.voiceId || connection.voiceId;
  const lease = await beginMediaWriteLease(userId);
  try {
    const { result, billing } = await billDeepSeekOperation({
      userId, clientOperationId, feature: 'deepseek_tts', fingerprintInput: { text: body.text, voiceId },
      execute: onDispatched => synthesizeDeepSeekSpeech({ text: body.text, voiceId }, { connection, signal, onDispatched }),
      price: (result, rate) => result.characters * rate.ttsCnyPerTenThousandCharacters / 10000,
    });
    await assertMediaWriteLeaseActive(lease);
    const file = await createStoredFile({ userId, input: result.audioBuffer, originalName: `speech-${clientOperationId}.wav`, mimeType: 'audio/wav', extension: 'wav', category: 'audio', kind: 'chat', ownerType: 'temporary', mediaWriteLease: lease });
    const audio = serializeStoredFile(file);
    return { status: 201, data: { success: true, audioUrl: audio.url, generation: { audioUrl: audio.url, audioFileId: audio.fileId }, billing } };
  } finally { await endMediaWriteLease(lease); }
}

export async function recognizeDeepSeekSpeech({ userId, file, clientOperationId, signal }) {
  const connection = await getModelConnection();
  const { result, billing } = await billDeepSeekOperation({
    userId, clientOperationId, feature: 'deepseek_asr', fingerprintInput: { bytes: file.size, name: file.name },
    execute: onDispatched => transcribeDeepSeekSpeech(file, { connection, signal, onDispatched }),
    price: (result, rate) => Math.ceil(result.duration_ms / 1000) * rate.asrCnyPerHour / 3600,
  });
  return { text: result.text, billing };
}
