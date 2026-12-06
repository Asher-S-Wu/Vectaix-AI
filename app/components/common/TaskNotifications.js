"use client";
import { useI18n } from "@/lib/client/i18n";
import { useEffect, useEffectEvent } from "react";
import { usePathname } from "next/navigation";
import { apiJson } from "@/lib/client/apiClient";

const ACTIVE = new Set(["queued", "running", "waiting_media", "waiting_approval"]);

export default function TaskNotifications({ userId }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const notify = useEffectEvent((task) => new Notification(t("Vectaix AI 任务更新", "Vectaix AI task update"), {
    body: task.status === "completed" ? t("任务已完成，打开对话查看结果。", "Task completed. Open the conversation to see the result.") : t("任务已结束，打开对话查看详情。", "Task ended. Open the conversation for details."),
    tag: task._id,
  }));
  useEffect(() => {
    if (!userId || !("Notification" in window)) return;
    let disposed = false, timer;
    const states = new Map();
    const poll = async () => {
      try {
        const { settings } = await apiJson("/api/settings");
        if (disposed) return;
        if (!settings.permissions.notifications || Notification.permission !== "granted") { timer = setTimeout(poll, 10000); return; }
        const { tasks } = await apiJson("/api/tasks/activity");
        if (disposed) return;
        for (const task of tasks) {
          const prev = states.get(task._id);
          if (prev && ACTIVE.has(prev) && !ACTIVE.has(task.status)) {
            const n = notify(task);
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 重新挂载首页以加载通知指定的对话。
            n.onclick = () => { window.focus(); window.localStorage.setItem("vrelay-current-conversation", task.conversationId); window.location.assign("/"); n.close(); };
          }
          states.set(task._id, task.status);
        }
        timer = setTimeout(poll, 10000);
      } catch { }
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [userId, pathname]);
  return null;
}
