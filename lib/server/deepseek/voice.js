import crypto from 'node:crypto';
import { getModelConnection } from '@/lib/server/models/service';
import { beginMediaWriteLease, assertMediaWriteLeaseActive, endMediaWriteLease } from '@/lib/media/server/userOperationLeases';
import { createStoredFile, serializeStoredFile } from '@/lib/server/storage/service';
import { synthesizeDeepSeekSpeech, transcribeDeepSeekSpeech } from './api';

export async function generateDeepSeekSpeech({ userId, body, signal }) {
  const connection = await getModelConnection();
  const voiceId = body.voiceId || connection.voiceId;
  const lease = await beginMediaWriteLease(userId);
  try {
    const result = await synthesizeDeepSeekSpeech({ text: body.text, voiceId }, { connection, signal });
    await assertMediaWriteLeaseActive(lease);
    const file = await createStoredFile({ userId, input: result.audioBuffer, originalName: `speech-${crypto.randomUUID()}.wav`, mimeType: 'audio/wav', extension: 'wav', category: 'audio', kind: 'chat', ownerType: 'temporary', mediaWriteLease: lease });
    const audio = serializeStoredFile(file);
    return { status: 201, data: { success: true, audioUrl: audio.url, generation: { audioUrl: audio.url, audioFileId: audio.fileId } } };
  } finally { await endMediaWriteLease(lease); }
}

export async function recognizeDeepSeekSpeech({ file, signal }) {
  const connection = await getModelConnection();
  const result = await transcribeDeepSeekSpeech(file, { connection, signal });
  return { text: result.text };
}
