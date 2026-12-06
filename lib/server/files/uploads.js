import { workbenchError } from "@/lib/server/workbench/apiHelpers";
export async function readMultipart(request, maxBytes) {
  const ct = request.headers.get("content-type");
  if (!ct?.startsWith("multipart/form-data;") || !request.body) throw workbenchError("请使用文件上传表单");
  if (Number(request.headers.get("content-length")) > maxBytes) throw workbenchError("上传内容超过大小限制", 413);
  let received = 0;
  const stream = request.body.pipeThrough(new TransformStream({ transform(c, ctrl) { if ((received += c.byteLength) > maxBytes) throw workbenchError("上传内容超过大小限制", 413); ctrl.enqueue(c); } }));
  try { return await new Response(stream, { headers: { "Content-Type": ct } }).formData(); } catch (e) { if (e.status) throw e; throw workbenchError("上传表单无效或超过大小限制"); }
}
