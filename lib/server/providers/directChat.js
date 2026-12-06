import OpenAI from "openai";
import { getModelConnection } from "@/lib/server/models/service";
import { publicFetch } from "@/lib/server/security/publicUrl.mjs";
import { httpError } from "@/lib/server/security/secrets.mjs";

const chatError = (message, status = 502) => httpError(message, status), OUTPUT_TYPES = new Set(["message", "reasoning", "function_call", "web_search_call"]);
function messageContent(content, role) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) throw chatError("对话内容格式无效", 400);
  if (role === "assistant") { if (content.some((p) => typeof p?.text !== "string")) throw chatError("历史回复格式无效", 400); return content.map((p) => p.text).join(""); }
  return content.map((p) => {
    if (p?.type === "text" && typeof p.text === "string") return { type: "input_text", text: p.text };
    if (p?.type === "image_url" && typeof p.image_url?.url === "string") return { type: "input_image", image_url: p.image_url.url, detail: "auto" };
    if (p?.type === "input_file" && typeof p.file_id === "string") return { type: "input_file", file_id: p.file_id };
    throw chatError("请使用文字或图片继续对话", 400);
  });
}
function buildInput(messages, model, providerId) {
  const input = [];
  for (const m of messages) {
    if (!["user", "assistant"].includes(m.role)) throw chatError("对话消息类型无效", 400);
    const st = m.providerState?.responses;
    if (m.role === "assistant" && st?.model === model && st.providerId === providerId) {
      if (!Array.isArray(st.items) || !st.items.length) throw chatError("对话上下文无效", 400);
      input.push(...st.items);
    } else input.push({ role: m.role, content: messageContent(m.content, m.role) });
  }
  return input;
}
function toolOutput(output) {
  if (typeof output === "string") return output;
  if (!Array.isArray(output)) throw chatError("工具返回的内容格式无效");
  return output.map((p) => {
    if (p?.type === "input_text" && typeof p.text === "string") return { type: "input_text", text: p.text };
    if (p?.type === "input_image" && typeof p.image_url === "string") return { type: "input_image", image_url: p.image_url, detail: "auto" };
    throw chatError("工具返回的内容格式无效");
  });
}
async function streamResponse({ client, request, signal, onText, onThought, onReplace, onNativeTool, onCitations, onUpstreamRequest }) {
  signal?.throwIfAborted(); await onUpstreamRequest?.();
  let text = "", thought = "", completed = false, items = null, title, refused = false;
  for await (const ev of await client.responses.create(request, { signal })) {
    signal?.throwIfAborted();
    if ((ev.type === "response.output_item.added" || ev.type === "response.output_item.done") && ev.item?.type === "web_search_call") await onNativeTool?.({ phase: ev.type.endsWith(".done") ? "completed" : "started", index: ev.output_index, item: ev.item });
    else if (ev.type === "response.output_text.annotation.added" && ev.annotation?.type === "url_citation") await onCitations?.([ev.annotation]);
    else if (ev.type === "response.output_text.delta" || ev.type === "response.refusal.delta") { text += ev.delta; onText(ev.delta); }
    else if (ev.type === "response.reasoning_text.delta" || ev.type === "response.reasoning_summary_text.delta") { thought += ev.delta; onThought(ev.delta); }
    else if (ev.type === "response.completed") { if (ev.response?.status !== "completed") throw chatError("助手尚未完成这次回复"); completed = true; items = ev.response.output; title = ev.response.title; }
    else if (ev.type === "response.incomplete") {
      if (ev.response?.incomplete_details?.reason !== "content_filter") throw chatError("回复达到长度上限，请缩短问题后再试");
      refused = completed = true; text = "这条内容未通过安全审核，请调整问题后重试。"; thought = "";
      items = [...(ev.response.output || []).filter((i) => i.type === "web_search_call"), { type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }];
      await onReplace?.({ text, thought: "", citations: [], refused: true });
    } else if (ev.type === "response.failed" || ev.type === "error") throw chatError("对话服务回复失败，请稍后再试");
  }
  signal?.throwIfAborted();
  if (!completed) throw chatError("对话连接中断，回复尚未完成");
  if (!Array.isArray(items) || !items.length || items.some((i) => !OUTPUT_TYPES.has(i?.type))) throw chatError("对话服务返回的上下文格式无效");
  return { text, thought, items, title, refused };
}
export async function runDirectChat(options) {
  try {
    const { model, provider } = options.connection || await getModelConnection();
    if (provider.protocol !== "responses") throw chatError("请管理员配置 DeepSeek 对话服务", 503);
    const { messages, system, tools = [], getTools, executeTool, signal, onText = () => {}, onThought = () => {}, prepareMessages, resolveMaxOutputTokens } = options;
    const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseUrl, maxRetries: 0, fetch: options.fetchImpl || publicFetch });
    let input = buildInput(messages, model.id, provider.id), thought = "", responseTitle;
    const nativeItems = [], hasTools = model.supportsTools && tools.length > 0, maxPasses = hasTools ? (options.maxToolPasses ?? 11) : 1;
    for (let pass = 0; pass < maxPasses; pass++) {
      signal?.throwIfAborted();
      if (prepareMessages) { const prior = new Set(input); input = await prepareMessages(input); nativeItems.push(...input.filter((i) => !prior.has(i))); }
      const activeTools = hasTools ? (getTools ? getTools() : tools) : [], fileIds = input.flatMap((i) => Array.isArray(i.content) ? i.content.filter((p) => p.type === "input_file").map((p) => p.file_id) : []);
      if (fileIds.length > 20) throw chatError("每次对话最多引用 20 份文档，请减少附件或开启新对话", 400);
      for (const id of new Set(fileIds)) { if (!options.authorizeFile) throw chatError("此对话未授权使用文件", 403); await options.authorizeFile(id); }
      const reqTools = [...(options.webSearchEnabled ? [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }] : []), ...activeTools.map((t) => ({ type: "function", ...t }))];
      const buildReq = (maxTokens) => ({ model: model.upstreamModel, ...model.requestOptions, instructions: system, input, stream: true, safety_check: { level: "high" }, ...(options.generateTitle && pass === 0 ? { title: { enabled: true } } : {}), max_output_tokens: maxTokens, ...(reqTools.length ? { tools: reqTools, tool_choice: "auto" } : {}) });
      let outputLimit = model.defaultOutputTokens;
      if (resolveMaxOutputTokens) {
        const limit = await resolveMaxOutputTokens({ pass, inputPayload: buildReq(outputLimit) });
        if (!Number.isSafeInteger(limit) || limit < 1) throw chatError("回复长度设置无效", 400);
        outputLimit = Math.min(outputLimit, limit);
      }
      const completion = await streamResponse({ ...options, client, request: buildReq(outputLimit), onText: hasTools && !options.streamToolText ? () => {} : onText, onThought });
      if (completion.refused) { nativeItems.length = 0; thought = ""; }
      if (completion.title) responseTitle = completion.title;
      thought += completion.thought; nativeItems.push(...completion.items);
      const calls = completion.items.filter((i) => i.type === "function_call");
      if (!calls.length) {
        if (!completion.text.trim()) throw chatError("助手尚未生成可显示的回复，请重新发送");
        if (hasTools && !options.streamToolText) onText(completion.text);
        return { text: completion.text, thought, title: responseTitle, refused: completion.refused, providerState: { responses: { model: model.id, providerId: provider.id, items: nativeItems } } };
      }
      const seen = new Set();
      for (const call of calls) {
        if (typeof call.call_id !== "string" || !call.call_id || seen.has(call.call_id) || typeof call.arguments !== "string" || !activeTools.some((t) => t.name === call.name)) throw chatError("助手返回了未授权或无效的工具调用");
        seen.add(call.call_id);
        try { const a = JSON.parse(call.arguments); if (!a || typeof a !== "object" || Array.isArray(a)) throw new Error(); } catch { throw chatError("助手返回的工具参数格式无效"); }
      }
      if (pass === maxPasses - 1) throw chatError("工具调用轮次已用完，请继续对话完成任务");
      const results = [];
      for (const call of calls) { signal?.throwIfAborted(); const out = await executeTool({ id: call.call_id, name: call.name, arguments: call.arguments }); signal?.throwIfAborted(); results.push({ type: "function_call_output", call_id: call.call_id, output: toolOutput(out) }); }
      nativeItems.push(...results); input.push(...completion.items, ...results);
    }
    throw chatError("助手尚未完成这次回复");
  } catch (error) { throw normalizeProviderError(error); }
}
const ERR_MAP = { 401: ["对话服务认证失败，请联系管理员", 503], 403: ["对话服务认证失败，请联系管理员", 503], 429: ["对话请求过于频繁，请稍后再试", 429], 400: ["请检查输入内容和对话长度后重试", 400] };
export const normalizeProviderError = (err) => err instanceof OpenAI.APIError ? chatError(...(ERR_MAP[err.status] || ["暂时无法连接对话服务，请稍后再试", 502])) : err;
