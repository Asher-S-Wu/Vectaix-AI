"use client";
import { useState } from "react";
import { AudioLines, BookOpen, Cpu, Terminal, Users } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { AdminHeader } from "./AdminUI";
import ModelsPanel from "./ModelsPanel";
import GlobalSkillsPanel from "./GlobalSkillsPanel";
import SandboxPanel from "./SandboxPanel";
import MediaSettingsPanel from "./MediaSettingsPanel";
import ImageWorkspace from "../media/ImageWorkspace";
import AudioWorkspace from "../media/AudioWorkspace";
import UserManagementModal from "../settings/UserManagementModal";
import { Action, Section } from "../settings/SettingsUI";

const SECTIONS = new Set(["models", "skills", "sandbox", "media", "image", "audio", "users"]);
export const getAdminSection = (section) => (SECTIONS.has(section) ? section : "models");

export default function AdminPanel({ section, onSectionChange }) {
  const { t } = useI18n();
  const [usersOpen, setUsersOpen] = useState(false);
  const active = ["image", "audio"].includes(section) ? "media" : section;
  const entries = [
    ["models", t("DeepSeek 对话服务", "DeepSeek chat service"), Cpu],
    ["skills", t("全局技能", "Global skills"), BookOpen],
    ["sandbox", t("云端沙盒", "Cloud sandbox"), Terminal],
    ["media", t("图片与语音", "Images and audio"), AudioLines],
    ["users", t("用户管理", "Users"), Users],
  ];
  const mediaTabs = [["media", t("媒体设置", "Media settings")], ["image", t("图片生成", "Image generation")], ["audio", t("语音合成", "Text to speech")]];
  return (
    <div className="space-y-5">
      <nav aria-label={t("后台管理", "Administration")} className="flex flex-wrap gap-1 md:gap-1.5">
        {entries.map(([id, label, Icon]) => (
          <button
            key={id} type="button" onClick={() => onSectionChange(id)} aria-current={active === id ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-2.5 py-2.5 text-xs transition-[background-color,color,box-shadow] duration-150 md:gap-2 md:px-3.5 md:text-[13px] ${active === id ? "bg-[var(--bg-primary)] font-medium text-[var(--primary)] shadow-[inset_0_0_0_1px_var(--primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"}`}
          ><Icon size={17} aria-hidden="true" /><span>{label}</span></button>
        ))}
      </nav>
      <div className="min-w-0 pt-5 md:pt-7">
        {active === "models" && <ModelsPanel />}
        {active === "skills" && <GlobalSkillsPanel />}
        {active === "sandbox" && <SandboxPanel />}
        {active === "media" && <>
          <nav aria-label={t("媒体工作区", "Media workspace")} className="mb-6 flex flex-wrap gap-1">
            {mediaTabs.map(([id, label]) => (
              <button key={id} type="button" onClick={() => onSectionChange(id)} aria-current={section === id ? "page" : undefined} className={`rounded-lg px-4 py-2.5 text-sm transition-[background-color,color,box-shadow] duration-150 ${section === id ? "font-medium text-primary shadow-[inset_0_0_0_1px_var(--primary)]" : "hover-wash text-zinc-500 hover:text-zinc-800"}`}>{label}</button>
            ))}
          </nav>
          {section === "media" && <>
            <AdminHeader title={t("图片与语音", "Images and audio")} description={t("统一管理图片与语音服务，设置所有用户共用的创作能力。", "Manage image and audio services and their settings for all users.")} />
            <MediaSettingsPanel />
          </>}
          {section === "image" && <ImageWorkspace canManageDefaults />}
          {section === "audio" && <AudioWorkspace canManageDefaults />}
        </>}
        {active === "users" && <>
          <Section title={t("平台用户", "Platform users")} description={t("查看账号、重置密码，以及删除不再使用的账号。", "View accounts, reset passwords, and delete unused accounts.")}>
            <Action primary onClick={() => setUsersOpen(true)}><Users size={16} />{t("管理用户", "Manage users")}</Action>
          </Section>
          <UserManagementModal open={usersOpen} onClose={() => setUsersOpen(false)} />
        </>}
      </div>
    </div>
  );
}
