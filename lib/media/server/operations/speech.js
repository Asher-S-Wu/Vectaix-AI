import crypto from "node:crypto";
import { assertMediaWriteLeaseActive, beginMediaWriteLease, endMediaWriteLease } from "@/lib/media/server/userOperationLeases";
import { saveGeneratedAudioBuffer } from "@/lib/media/storage";
import { deleteStoredFilesByOwner } from "@/lib/server/storage/service";

export async function runSpeech({ userId, body, signal, preview }, service) {
  const { model, parseInput, resolveVoice, synthesize, Generation, serializeGeneration, publicMessage, errorStatus } = service;
  let lease = null;
  try {
    lease = await beginMediaWriteLease(userId);
    let input = parseInput(preview ? { text: "你好，这是我的声音。", voiceId: body?.voiceId } : body);
    const voice = await resolveVoice({ userId, voiceId: input.voiceId, signal });
    if (preview && voice.languages.length && !voice.languages.some((lang) => /^zh(?:-|$)/i.test(lang))) {
      input = { ...input, text: "Hello, this is my voice." };
    }
    await assertMediaWriteLeaseActive(lease);
    const upstream = await synthesize(input, { signal });
    if (preview) return { status: 200, audioBuffer: upstream.audioBuffer, mimeType: upstream.mimeType };

    const generationId = crypto.randomUUID();
    try {
      await assertMediaWriteLeaseActive(lease);
      const saved = await saveGeneratedAudioBuffer({ userId, input: upstream.audioBuffer, mimeType: upstream.mimeType, ownerId: generationId, mediaWriteLease: lease });
      await assertMediaWriteLeaseActive(lease);
      const generation = await Generation.create({ generationId, userId, ...input, model, voiceName: voice.voiceName, audioFileId: saved.fileId });
      return { data: { success: true, generation: serializeGeneration(generation) }, status: 201 };
    } catch (error) {
      await deleteStoredFilesByOwner({ userId, ownerType: "audio-generation", ownerId: generationId });
      throw error;
    }
  } catch (error) {
    console.error("[语音服务] speech:", error);
    return {
      data: { success: false, message: publicMessage(error, preview ? "音色试听失败" : "语音生成失败") },
      status: errorStatus(error),
    };
  } finally {
    if (lease) await endMediaWriteLease(lease).catch((error) => console.error("[语音服务] release media lease:", error));
  }
}
