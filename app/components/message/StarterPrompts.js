"use client";

import { BarChart3, Compass, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { getStarterPrompts } from "./messageListUtils";

const icons = { sparkles: Sparkles, compass: Compass, chart: BarChart3 };

export default function StarterPrompts({ disabled, onSend }) {
  const { t, locale } = useI18n();
  return (
    <div role="group" aria-label={t("从这些任务开始", "Start with one of these")} className="starter-prompts">
      {getStarterPrompts(locale).map((prompt, index) => {
        const Icon = icons[prompt.icon];
        return <button type="button" key={prompt.title} disabled={disabled} title={prompt.description} onClick={() => onSend(prompt.description)} style={{ "--i": index }} className="starter-prompt"><Icon size={15} strokeWidth={1.7} />{prompt.title}</button>;
      })}
    </div>
  );
}
