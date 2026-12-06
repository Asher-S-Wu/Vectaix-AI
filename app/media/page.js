"use client";
import { ImagePlus, AudioLines, ArrowRight, FolderOpen } from "lucide-react";
import Link from "@/app/components/layout/NavigationMotion";
import { useI18n } from "@/lib/client/i18n";
import { useMediaAccess } from "@/app/components/media/MediaShell";

export default function MediaPage() {
  const { t } = useI18n();
  const { capabilities } = useMediaAccess();
  const entries = [
    { href: "/media/image", icon: ImagePlus, title: t("图片生成", "Image generation"), description: t("描述画面生成图片，或上传参考图进行编辑。", "Describe an image to generate it, or upload reference images to edit."), detail: "GPT Image 2.5", enabled: capabilities.image },
    { href: "/media/audio", icon: AudioLines, title: t("语音合成", "Text to speech"), description: t("把文字变成配音，也可以用自己的录音复刻音色。", "Turn text into speech, or clone a voice from your own recording."), detail: t("ElevenLabs 与 MiniMax", "ElevenLabs and MiniMax"), enabled: capabilities.elevenlabs || capabilities.minimax },
  ];
  return (
    <div>
      <header className="pt-3 pb-8">
        <h1 className="max-w-[25ch] text-[clamp(28px,3vw,40px)] font-semibold leading-[1.2] tracking-[-0.025em]">{t("把想法变成画面与声音", "Give your ideas an image and a voice")}</h1>
        <p className="mt-3 max-w-[60ch] text-sm leading-[1.8] text-[var(--text-muted)]">{t("选择一种创作方式。你的音色和作品保存在自己的账号下。", "Choose how to create. Your voices and work stay in your own account.")}</p>
      </header>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
        {entries.map(({ href, icon: Icon, title, description, detail, enabled }) => (
          <Link key={href} href={href} className="group flex flex-col rounded-2xl border border-[var(--border-color)] bg-[var(--bg-primary)] p-6 transition-[border-color,transform] duration-200 hover:border-[var(--primary)] focus-visible:border-[var(--primary)] active:scale-[.99] md:p-[30px]">
            <div className="flex items-start justify-between gap-4">
              <span className="flex h-[52px] w-[52px] items-center justify-center rounded-[14px] border border-[var(--border-color)] text-[var(--primary)] transition-colors duration-200 group-hover:border-[var(--primary)]"><Icon size={26} strokeWidth={1.5} /></span>
              <ArrowRight size={20} className="text-[var(--text-muted)] transition-[transform,color] duration-200 group-hover:translate-x-1 group-hover:text-[var(--primary)]" />
            </div>
            <h2 className="mt-6 text-xl font-semibold md:mt-8">{title}</h2>
            <p className="mt-2.5 max-w-[35ch] text-sm leading-[1.9] text-[var(--text-secondary)]">{description}</p>
            <div className="mt-8 flex justify-between gap-3 border-t border-[var(--border-color)] pt-5 text-xs text-[var(--text-muted)]">
              <span>{detail}</span>
              <span className={`inline-flex items-center gap-1.5 before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-[''] ${enabled ? "text-primary" : ""}`}>{enabled ? t("已开通", "Available") : t("待开通", "Not enabled")}</span>
            </div>
          </Link>
        ))}
      </div>
      <Link href="/settings?section=files&returnTo=%2Fmedia" className="hover-wash mt-8 -ml-2 inline-flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm text-zinc-500 hover:text-primary"><FolderOpen size={18} />{t("在“我的文件”中整理和下载作品", "Organize and download your work in My files")}</Link>
    </div>
  );
}
