import { estimateChatInputTokens } from '@/lib/server/chat/tokenEstimation';
import { WORKBENCH_LIMITS } from './config';

export function resolveTaskOutputTokens({ inputPayload, files = [], modelConfig }) {
  const inputTokens = estimateChatInputTokens({
    inputPayload,
    files: files.filter(file => modelConfig.nativeInputs.includes(file.category)),
  });
  const contextRemaining = modelConfig.contextWindow - inputTokens;
  const minimumOutput = Math.min(512, modelConfig.maxOutputTokens);
  if (contextRemaining < minimumOutput) throw new Error('对话资料过多，请减少资料或开启新对话');
  return Math.min(WORKBENCH_LIMITS.maxOutputTokens, modelConfig.maxOutputTokens, contextRemaining);
}
