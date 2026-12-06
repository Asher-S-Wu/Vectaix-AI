import Conversation from "@/models/Conversation";
import WorkbenchTask from "@/models/WorkbenchTask";
import WorkbenchTaskEvent from "@/models/WorkbenchTaskEvent";
import { withProjectLock } from "./projectLock.js";

export const appendTaskEvent = (task, type, message, data = null) => withProjectLock("events", String(task._id), async () => {
  const updated = await WorkbenchTask.findOneAndUpdate({ _id: task._id, userId: task.userId }, { $inc: { eventSeq: 1 } }, { new: true }).select("eventSeq").lean();
  if (!updated) throw new Error("任务已不存在");
  const event = await WorkbenchTaskEvent.create({ taskId: task._id, userId: task.userId, seq: updated.eventSeq, type, message, data });
  if (task.conversationId && task.modelMessageId) {
    const base = { _id: task.conversationId, userId: task.userId };
    if (type === "tool_result") {
      await Conversation.updateOne(base, { $set: { "messages.$[m].thinkingTimeline.$[s].status": data.success ? "done" : "error", "messages.$[m].thinkingTimeline.$[s].message": message, "messages.$[m].thinkingTimeline.$[s].resultSeq": event.seq } }, { arrayFilters: [{ "m.id": task.modelMessageId }, { "s.callId": data.callId, "s.taskId": String(task._id) }] });
    } else {
      await Conversation.updateOne({ ...base, "messages.id": task.modelMessageId }, { $push: { "messages.$.thinkingTimeline": { id: `${task._id}:${event.seq}`, taskId: String(task._id), kind: "tool", status: type === "tool_start" ? "running" : ["failed", "interrupted"].includes(type) ? "error" : "done", title: message, eventType: type, seq: event.seq, ...(data?.callId ? { callId: data.callId, tool: data.tool } : {}) } } });
    }
    if (["completed", "failed", "stopped", "interrupted"].includes(type)) {
      await Conversation.updateOne(base, { $set: { "messages.$[m].thinkingTimeline.$[s].status": type === "completed" ? "done" : "error" } }, { arrayFilters: [{ "m.id": task.modelMessageId }, { "s.taskId": String(task._id), "s.status": { $in: ["running", "streaming"] } }] });
    }
  }
  return event;
});
