import { estimateChatInputTokens } from "@/lib/server/chat/tokenEstimation";
import { WORKBENCH_LIMITS } from "./config.js";
export function resolveTaskOutputTokens({ inputPayload, files = [], modelConfig }) {
  const remaining = modelConfig.contextWindow - estimateChatInputTokens({ inputPayload, files: files.filter((f) => modelConfig.nativeInputs.includes(f.category)) });
  if (remaining < Math.min(512, modelConfig.maxOutputTokens)) throw new Error("对话资料过多，请减少资料或开启新对话");
  return Math.min(WORKBENCH_LIMITS.maxOutputTokens, modelConfig.maxOutputTokens, remaining);
}
