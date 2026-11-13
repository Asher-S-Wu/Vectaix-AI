import { compileToolSchema } from './toolSchema.mjs';
import { estimateChatInputTokens } from '@/lib/server/credits/chatEstimation';
import UserSettings from '@/models/UserSettings';
import { createSkillToolHandlers, readSkillAsset } from '@/lib/server/skills/service';
import { getManagedModel } from '@/lib/server/models/service';
import { listLibrary, readText, updateFile } from '@/lib/server/files/service';
import { findOwnedStoredFile, readStoredFileBuffer } from '@/lib/server/storage/service';
import WorkbenchTask from '@/models/WorkbenchTask';
import WorkbenchTaskEvent from '@/models/WorkbenchTaskEvent';
import { listEnabledSkills } from './catalog';
import { validatePlan, contextBudget } from './plan.mjs';
import { listProjectFiles, createTaskArtifact } from './documents';
import { ensureDeepSeekFile } from '@/lib/server/deepseek/files';
import { createScopedFileQuery } from './documents';
import StoredFile from '@/models/StoredFile';
import crypto from 'node:crypto';
import { searchDeepSeekWeb, fetchDeepSeekPage } from '@/lib/server/deepseek/api';
import { billDeepSeekOperation } from '@/lib/server/deepseek/billing';
import { appendTaskEvent } from './events';

const text = (description) => ({ type: 'string', description });
const integer = (description) => ({ type: 'integer', description });
function tool(name, description, properties, execute) {
  return { definition: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } }, execute };
}

export async function createTaskTools(task, signal, assertActive, modelSnapshot, connection) {
  const userId = String(task.userId), projectId = task.projectId ? String(task.projectId) : null, conversationId = String(task.conversationId);
  let compactNext = false, needsCompact = false;
  const validators = new Map(), attachments = new Map();
  function attachmentQueue(contextId) {
    if (!attachments.has(contextId)) attachments.set(contextId, { images: [], files: [] });
    return attachments.get(contextId);
  }
  function prepareAttachments(messages, contextId = 'main') {
    const { images, files } = attachmentQueue(contextId);
    if (images.length) messages.push({ role: 'user', content: images.splice(0).map(image => ({ type: 'input_image', image_url: `data:${image.mimeType};base64,${image.data}`, detail: 'auto' })) });
    if (files.length) messages.push({ role: 'user', content: files.splice(0) });
    return messages;
  }
  const modelConfig = modelSnapshot || await getManagedModel();
  async function webOperation(feature, input, execute, price) {
    let activeOperationId;
    const { result, billing } = await billDeepSeekOperation({
      userId, feature, clientOperationId: crypto.randomUUID(), fingerprintInput: { taskId: String(task._id), ...input }, price,
      async execute(onDispatched, operationId) {
        activeOperationId = operationId;
        await WorkbenchTask.updateOne({ _id: task._id, userId }, { $set: { activeOperationId } });
        return execute(onDispatched);
      },
    });
    await WorkbenchTask.updateOne({ _id: task._id, userId, activeOperationId }, { $inc: { costCny: billing.actualCostCny }, $set: { activeOperationId: null } });
    await appendTaskEvent(task, 'billing', `DeepSeek 联网消耗 ¥${billing.actualCostCny.toFixed(6)}`, { costCny: billing.actualCostCny });
    return result;
  }
  const skillHandlers = async () => createSkillToolHandlers({ enabledSkillIds: (await listEnabledSkills(userId, { conversationId })).map(skill => String(skill._id)) });
  const checkpoint = tool('save_progress', '整理当前任务进度。当资料较多时保存目标、已经确认的事实与来源、产物编号、未完成事项。不要遗漏用户要求。', { summary: text('完整但简洁的进度摘要，最多12000字') }, async ({summary}) => {
    if (!summary.trim() || summary.length > 12000) throw new Error('进度摘要长度无效');
    await WorkbenchTask.updateOne({ _id: task._id }, { $set: { summary } });
    compactNext = summary; needsCompact = false;
    return { saved: true };
  });
  const entries = [
    {
      definition: { name: 'update_plan', description: '制定或更新多步骤任务的执行计划。复杂任务先规划，完成每一步后更新状态，交付前检查成果。', parameters: {
        type: 'object', properties: { steps: { type: 'array', minItems: 1, maxItems: 12, items: {
          type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } }, required: ['id', 'title', 'status'], additionalProperties: false,
        } } }, required: ['steps'], additionalProperties: false,
      } },
      execute: async ({ steps }) => {
        const plan = validatePlan(steps);
        await WorkbenchTask.updateOne({ _id: task._id }, { $set: { plan } });
        await appendTaskEvent(task, 'plan', '执行计划已更新', { plan });
        return { plan };
      },
    },
    tool('list_documents', '列出当前项目可以读取的资料', {}, () => listProjectFiles({userId,projectId,conversationId})),
    tool('read_document', '将当前对话、项目或资料库中的文档载入 DeepSeek，结合原文及图表阅读分析。可在回答中引用文件名和页码。', {fileId:text('文件编号')}, async ({fileId}) => {
      const file = await StoredFile.findOne({ ...(await createScopedFileQuery({userId,projectId,conversationId})), fileId, category: 'document' });
      if (!file) throw new Error('当前对话无法读取此文档');
      return { kind: 'document', name: file.originalName, fileId: await ensureDeepSeekFile({ file, userId, signal, connection }) };
    }),
    tool('list_library', '列出当前账号共享资料和文件夹，可按文件编号读取资料。folderId为空表示根目录。', {folderId:text('文件夹编号或空字符串')}, ({folderId}) => listLibrary(userId, folderId || null)),
    tool('read_file', '读取当前账号的文本资料。PDF、Word和表格使用read_document分页阅读。', {fileId:text('文件编号')}, async ({fileId}) => ({content:await readText(userId,fileId)})),
    tool('edit_file', '按用户要求编辑当前账号的文本资料，不执行文件。', {fileId:text('文件编号'),content:text('完整新文本')}, ({fileId,content}) => updateFile(userId,fileId,{content})),
    tool('load_skill', '读取当前对话已启用的技能及配套资料目录，使用前必须先读取。', {skillId:text('技能编号')}, async args => (await skillHandlers()).load_skill(args)),
    tool('read_skill_file', '读取已启用技能中的文本资料或脚本源码。执行脚本使用 run_skill_script（需要管理员启用沙盒），图片使用 read_skill_image。', {skillId:text('技能编号'),path:text('资料的相对路径')}, async args => (await skillHandlers()).read_skill_file(args)),
    tool('read_skill_image', '查看已启用技能中的PNG或JPEG图片。', {skillId:text('技能编号'),path:text('图片的相对路径')}, async ({skillId,path}) => {
      await (await skillHandlers()).load_skill({skillId});
      const asset = await readSkillAsset(skillId,path);
      const mimeType = /\.png$/i.test(path) ? 'image/png' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : null;
      if (!mimeType || asset.size > 5*1024*1024) throw new Error('只能查看5 MB以内的PNG或JPEG图片');
      return {kind:'image',path,mimeType,data:Buffer.from(asset.data).toString('base64')};
    }),
    tool('create_report', '生成并保存Word或Markdown报告。内容需真实引用资料来源。', {name:text('文件名'),format:text('docx或md'),content:text('报告正文，以Markdown段落组织')}, async(args)=>{
      if(!['docx','md'].includes(args.format)) throw new Error('报告格式无效');
      return artifact(args);
    }),
    tool('create_table', '生成Excel或CSV表格。columnsJson是列标题JSON数组，rowsJson是二维基础值JSON数组。禁止公式和脚本。', {name:text('文件名'),format:text('xlsx或csv'),columnsJson:text('列标题JSON'),rowsJson:text('二维数据JSON')}, async({name,format,columnsJson,rowsJson})=>{
      if(!['xlsx','csv'].includes(format)) throw new Error('表格格式无效');
      return artifact({name,format,columns:JSON.parse(columnsJson),rows:JSON.parse(rowsJson)});
    }),
    tool('read_task_step', '读取此前执行步骤的完整结果，用于整理上下文后继续核对资料。', {seq:integer('步骤序号'),offset:integer('字符起始位置，从0开始'),limit:integer('返回字符数，1到12000')}, async({seq,offset,limit})=>{
      const event=await WorkbenchTaskEvent.findOne({taskId:task._id,userId,seq}).lean();
      if(!event) throw new Error('步骤不存在');
      if(offset<0 || limit<1 || limit>12000) throw new Error('步骤分页参数无效');
      const serialized=JSON.stringify(event.data);
      return {seq,content:serialized.slice(offset,offset+limit),total:serialized.length,nextOffset:offset+limit<serialized.length?offset+limit:null};
    }),
    checkpoint,
  ];
  if (task.webSearch?.enabled === true) entries.push(
    tool('deepseek_search', '使用 DeepSeek 搜索实时公开网页，返回真实来源、标题和摘要。需要最新信息时必须实际调用；可用 site: 限定官方网站。搜索词最多128个字符。', { query: text('具体搜索词') }, async ({ query }) => {
      const result = await webOperation('deepseek_search', { query }, onDispatched => searchDeepSeekWeb(query, { connection, signal, onDispatched }), (data, rates) => data.results.length ? rates.searchCnyPerThousand / 1000 : 0);
      const sources = result.results.map(item => ({ title: item.title, url: item.url }));
      if (sources.length) await WorkbenchTask.updateOne({ _id: task._id, userId }, { $addToSet: { citations: { $each: sources } } });
      return { results: result.results };
    }),
    tool('deepseek_fetch', '使用 DeepSeek 阅读公开网页的正文。传入搜索结果或用户提供的真实网址，结合正文核实信息并引用该来源。', { url: text('完整公开网页网址') }, async ({ url }) => {
      const result = await webOperation('deepseek_fetch', { url }, onDispatched => fetchDeepSeekPage(url, { connection, signal, onDispatched }), (data, rates) => data.content ? rates.fetchCnyPerThousand / 1000 : 0);
      if (result.content) await WorkbenchTask.updateOne({ _id: task._id, userId }, { $addToSet: { citations: { url: result.url, title: result.title } } });
      return { url: result.url, title: result.title, content: result.content.slice(0, 50000), truncated: result.content.length > 50000 };
    }),
  );
  async function artifact(args) {
    await assertActive();
    const file=await createTaskArtifact({userId,projectId,conversationId,taskId:String(task._id),...args});
    await WorkbenchTask.updateOne({_id:task._id},{$push:{artifacts:file}});
    await appendTaskEvent(task,'artifact','已生成 '+file.name,file);
    return file;
  }
  return {
    add(entry) {
      if (entries.some(item => item.definition.name === entry.definition.name)) throw new Error('工具名称重复');
      validators.set(entry, compileToolSchema(entry.definition.parameters));
      entries.push(entry);
    },
    definitions() { return (needsCompact ? [checkpoint] : entries).map(x=>x.definition); },
    prepareAttachments,
    async prepareMessages(messages) {
      if(compactNext) {
        const system=messages.filter(m=>m.role==='system');
        const content = `${task.prompt}\n\n已保存的任务进度：\n${compactNext}`;
        messages=[...system, {role:'user',content}];
        compactNext=false;
        await appendTaskEvent(task,'context','已整理任务上下文');
      }
      prepareAttachments(messages);
      needsCompact=estimateChatInputTokens({inputPayload:messages,provider:modelConfig.provider}) > contextBudget(modelConfig);
      return messages;
    },
    async execute(call, { contextId = 'main' } = {}) {
      await assertActive();
      const { images, files } = attachmentQueue(contextId);
      const entry=entries.find(x=>x.definition.name===call.name);
      if(!entry || (needsCompact && entry!==checkpoint)) throw new Error('当前工具不可用');
      const args=JSON.parse(call.arguments);
      if(!args || typeof args!=='object' || Array.isArray(args)) throw new Error('工具参数格式无效');
      if (!validators.has(entry)) validators.set(entry,compileToolSchema(entry.definition.parameters));
      validators.get(entry)(args);
      if (entry.permission) {
        const settings = await UserSettings.findOne({userId}).select('permissions').lean();
        if (settings?.permissions?.[entry.permission] !== true) throw new Error('该工具的使用权限已关闭');
      }
      await appendTaskEvent(task,'tool_start',entry.definition.description.split('。')[0],{callId:call.id,tool:call.name,...(!entry.sensitiveArguments ? {arguments:args} : {})});
      try {
        let result=await entry.execute(args, { callId: call.id });
        if (result?.kind === 'document') {
          files.push({ type: 'input_file', file_id: result.fileId });
          result = { name: result.name, loaded: true };
        }
        if (result?.kind === 'image') {
          if (!modelConfig.nativeInputs.includes('image')) throw new Error('当前模型不支持查看图片');
          images.push({mimeType:result.mimeType,data:result.data});
          result={kind:'image',path:result.path,loaded:true};
        }
        if (Array.isArray(result?.content) && result.content.some(part=>part.type === 'image')) {
          if (!modelConfig.nativeInputs.includes('image')) throw new Error('当前模型不支持查看图片');
          result={...result,content:result.content.map(part=>{
            if (part.type !== 'image') return part;
            if (part.data.length > 7*1024*1024) throw new Error('工具返回的图片超过5 MB');
            images.push({mimeType:part.mimeType,data:part.data});
            return {type:'text',text:'工具图片已加载'};
          })};
        }
        if (call.name === 'browser' && result.file?.category === 'image' && modelConfig.nativeInputs.includes('image')) {
          const file = await findOwnedStoredFile({userId,fileId:result.file.fileId});
          if (file && file.size <= 5*1024*1024) images.push({mimeType:file.mimeType,data:(await readStoredFileBuffer(file)).toString('base64')});
        }
        const event=await appendTaskEvent(task,'tool_result','步骤已完成',{callId:call.id,tool:call.name,...(!entry.sensitiveResult ? {result} : {result:{private:true}}),success:true});
        const serialized=JSON.stringify(result);
        return serialized.length>18000 ? JSON.stringify({preview:serialized.slice(0,18000),...(!entry.sensitiveResult ? {fullResultStep:event.seq} : {}),instruction:entry.sensitiveResult ? '结果已截断，请缩小查询范围。' : '此预览被截断，使用read_task_step查询记录；文档请使用read_document分页读取。'}) : serialized;
      } catch(error) {
        const message = entry.sensitiveResult && !error.stopTask ? '外部操作失败，请检查连接或操作目标' : error.message;
        const code = ['APPROVAL_REJECTED','APPROVAL_EXPIRED','EXTERNAL_RESULT_UNKNOWN','APPROVAL_TARGET_CHANGED'].includes(error.code) ? error.code : error.name === 'SyntaxError' ? 'INVALID_TOOL_ARGUMENTS' : 'TOOL_FAILED';
        const safeFailureReason = {APPROVAL_REJECTED:'你拒绝了本次操作，未执行提交',APPROVAL_EXPIRED:'确认超过5分钟，未执行提交',EXTERNAL_RESULT_UNKNOWN:'外部服务没有返回明确结果，已停止且未重试',APPROVAL_TARGET_CHANGED:'确认期间操作目标发生变化，未执行提交',INVALID_TOOL_ARGUMENTS:'工具参数格式错误',TOOL_FAILED:'工具未能完成，请检查输入资料、目标和连接权限'}[code];
        await appendTaskEvent(task,'tool_result','步骤失败：'+message,{callId:call.id,tool:call.name,error:message,success:false,code,safeFailureReason});
        if (entry.sensitiveResult) error.message = message;
        throw error;
      }
    },
  };
}
export { tool as defineTaskTool, text as textParameter };
