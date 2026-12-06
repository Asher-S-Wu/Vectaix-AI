"use client";
import { useI18n } from "@/lib/client/i18n";
import { Loader2 } from "lucide-react";
import VectaixMascot from "../common/VectaixMascot";

const inputClass = "focus-ring w-full rounded-xl border border-zinc-200 p-3 text-zinc-900 placeholder-zinc-400 outline-none transition-all dark:border-[var(--border-color)] dark:bg-[var(--bg-tertiary)] dark:text-[var(--text-primary)] dark:focus:border-primary";

export default function AuthModal({ authMode, email, password, confirmPassword, onEmailChange, onPasswordChange, onConfirmPasswordChange, onSubmit, onPasskey, onToggleMode, loading }) {
  const { t, locale, setLocale } = useI18n();
  const isLogin = authMode === "login";
  return (
    <div className="app-shell fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4">
      <div className="rise-in relative my-auto w-full max-w-md shrink-0 rounded-3xl border border-zinc-200 bg-white p-6 dark:bg-[var(--bg-secondary)] sm:p-10">
        <div role="group" aria-label={t("界面语言", "Interface language")} className="mb-4 flex justify-end gap-1 text-xs">
          {[["zh", "中文"], ["en", "English"]].map(([id, label]) => <button key={id} type="button" onClick={() => setLocale(id)} aria-pressed={locale === id} lang={id === "zh" ? "zh-CN" : "en"} className={`rounded-lg px-2.5 py-1.5 transition-[color,box-shadow] duration-150 ${locale === id ? "text-primary shadow-[inset_0_0_0_1px_var(--primary)]" : "text-zinc-500 hover:text-zinc-800"}`}>{label}</button>)}
        </div>
        <div className="mb-6 flex flex-col items-center"><VectaixMascot variant={authMode} size={76} /></div>
        <h1 className="mb-2 text-center text-2xl font-semibold tracking-[-0.02em] text-zinc-900">{isLogin ? t("登录 Vectaix AI", "Sign in to Vectaix AI") : t("创建 Vectaix AI 账号", "Create a Vectaix AI account")}</h1>
        <p className="mb-7 text-center text-sm text-zinc-500">{isLogin ? t("继续处理你的任务和对话", "Continue your tasks and conversations") : t("输入邮箱和密码创建账号", "Enter your email and password to create an account")}</p>
        <form onSubmit={onSubmit} className="space-y-3">
          <input type="email" aria-label={t("邮箱", "Email")} autoComplete="email" placeholder={t("邮箱", "Email")} value={email} onChange={(e) => onEmailChange(e.target.value)} className={inputClass} required autoFocus />
          <input type="password" aria-label={t("密码", "Password")} autoComplete={isLogin ? "current-password" : "new-password"} placeholder={t("密码", "Password")} value={password} onChange={(e) => onPasswordChange(e.target.value)} className={inputClass} required />
          {!isLogin && <input type="password" aria-label={t("确认密码", "Confirm password")} autoComplete="new-password" placeholder={t("确认密码", "Confirm password")} value={confirmPassword} onChange={(e) => onConfirmPasswordChange(e.target.value)} className={inputClass} required />}
          <button type="submit" disabled={loading} className="btn-primary flex w-full items-center justify-center gap-2 rounded-xl py-3 font-medium disabled:cursor-not-allowed disabled:opacity-50">{loading && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}{loading ? (isLogin ? t("登录中…", "Signing in…") : t("注册中…", "Creating account…")) : (isLogin ? t("登录", "Sign in") : t("注册", "Create account"))}</button>
        </form>
        {isLogin && <button type="button" disabled={loading} onClick={onPasskey} className="mt-3 w-full rounded-xl border border-zinc-200 py-3 text-sm font-medium text-zinc-700 transition-colors hover:border-primary/40 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50">{t("使用通行密钥登录", "Sign in with a passkey")}</button>}
        <p className="mt-6 text-center text-sm text-zinc-500">{isLogin ? t("还没有账号？", "New to Vectaix AI?") : t("已有账号？", "Already have an account?")}<button onClick={onToggleMode} className="ml-1 font-medium text-primary hover:underline" type="button">{isLogin ? t("立即注册", "Create an account") : t("立即登录", "Sign in")}</button></p>
      </div>
    </div>
  );
}
