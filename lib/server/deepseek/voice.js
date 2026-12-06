import crypto from "node:crypto";
import { getModelConnection } from "@/lib/server/models/service";
import { beginMediaWriteLease, assertMediaWriteLeaseActive, endMediaWriteLease } from "@/lib/media/server/userOperationLeases";
import { createStoredFile, serializeStoredFile } from "@/lib/server/storage/service";
import { synthesizeDeepSeekSpeech, transcribeDeepSeekSpeech } from "./api.js";

export async function generateDeepSeekSpeech({ userId, body, signal }) {
  const connection = await getModelConnection(), lease = await beginMediaWriteLease(userId);
  try {
    const { audioBuffer } = await synthesizeDeepSeekSpeech({ text: body.text, voiceId: body.voiceId || connection.voiceId }, { connection, signal });
    await assertMediaWriteLeaseActive(lease);
    const audio = serializeStoredFile(await createStoredFile({ userId, input: audioBuffer, originalName: `speech-${crypto.randomUUID()}.wav`, mimeType: "audio/wav", extension: "wav", category: "audio", kind: "chat", ownerType: "temporary", mediaWriteLease: lease }));
    return { status: 201, data: { success: true, audioUrl: audio.url, generation: { audioUrl: audio.url, audioFileId: audio.fileId } } };
  } finally { await endMediaWriteLease(lease); }
}

export const recognizeDeepSeekSpeech = async ({ file, signal }) => ({ text: (await transcribeDeepSeekSpeech(file, { connection: await getModelConnection(), signal })).text });
