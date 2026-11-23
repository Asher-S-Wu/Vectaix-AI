"use client";

import Link from "./NavigationMotion";
import { useI18n } from "@/lib/client/i18n";

export default function WorkspaceSwitch({ active, onNavigate }) {
  const { t } = useI18n();
  const items = [
    { id: "agent", href: "/", label: "Agent" },
    { id: "media", href: "/media", label: t("媒体创作", "Media"), tone: "sun" },
  ];
  return (
    <nav aria-label={t("工作空间", "Workspace")} className="workspace-switch" data-active={active}>
      {items.map(item => (
        <Link key={item.id} href={item.href} mode onNavigate={onNavigate} aria-current={active === item.id ? "page" : undefined} className="workspace-switch-item">
          {active === item.id && <span aria-hidden="true" className="workspace-switch-pill" />}
          <svg className="workspace-switch-face" data-tone={item.tone} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="9" />
            <g><rect x="5.6" y="5.8" width="2.4" height="5.6" rx="1.2" /><rect x="10" y="5.8" width="2.4" height="5.6" rx="1.2" /></g>
          </svg>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
