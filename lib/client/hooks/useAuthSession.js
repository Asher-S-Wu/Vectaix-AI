"use client";
import { startAuthentication } from "@simplewebauthn/browser";
import { apiJson } from "@/lib/client/apiClient";
import { useEffect, useEffectEvent, useRef, useState } from "react";

export function useAuthSession({ initialUser = null, toast, stopOngoingChatWork, fetchConversations, fetchSettings, onAuthenticated, onAuthExpired }) {
  const [user, setUser] = useState(initialUser), [showAuthModal, setShowAuthModal] = useState(!initialUser);
  const [authMode, setAuthMode] = useState("login"), [email, setEmail] = useState(""), [password, setPassword] = useState(""), [confirmPassword, setConfirmPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false), [serverUser, setServerUser] = useState(initialUser);
  const reqRef = useRef(null);
  if (serverUser !== initialUser) { setServerUser(initialUser); if (initialUser && user?.id === initialUser.id) setUser(initialUser); }
  const resetForm = () => { setAuthMode("login"); setPassword(""); setConfirmPassword(""); };
  const handleAuthExpired = () => { reqRef.current?.abort(); stopOngoingChatWork(); setUser(null); setShowAuthModal(true); resetForm(); onAuthExpired?.(); };
  const activateSession = (nextUser, msg) => {
    reqRef.current?.abort(); stopOngoingChatWork(); setUser(nextUser); setShowAuthModal(false); resetForm();
    if (msg) toast.success(msg);
    onAuthenticated?.(); fetchConversations(); fetchSettings();
  };
  const handleAuth = async (e) => {
    e.preventDefault();
    if (authLoading) return;
    setAuthLoading(true);
    const isLogin = authMode === "login";
    try {
      const data = await apiJson(isLogin ? "/api/auth/login" : "/api/auth/register", { method: "POST", body: isLogin ? { email, password } : { email, password, confirmPassword } });
      activateSession(data.user, isLogin ? ["登录成功", "Signed in"] : ["注册成功", "Account created"]);
    } catch (err) { toast.error(err.message); }
    finally { setAuthLoading(false); }
  };
  const handlePasskeyAuth = async () => {
    if (authLoading) return;
    if (!window.PublicKeyCredential) { toast.error(["当前浏览器不支持通行密钥", "This browser does not support passkeys."]); return; }
    setAuthLoading(true);
    try {
      const options = await apiJson("/api/auth/passkeys", { method: "POST", body: { action: "authentication-options" } });
      const response = await startAuthentication({ optionsJSON: options.options });
      const data = await apiJson("/api/auth/passkeys", { method: "POST", body: { action: "authentication-verify", challengeId: options.challengeId, response } });
      activateSession(data.user, ["登录成功", "Signed in"]);
    } catch (err) {
      toast.error(err.name === "NotAllowedError" || err.cause?.name === "NotAllowedError" ? ["通行密钥验证已取消", "Passkey verification canceled."] : err.name === "WebAuthnError" ? ["设备验证未完成，请检查通行密钥授权", "Device verification was not completed. Check passkey permissions."] : err.message);
    } finally { setAuthLoading(false); }
  };
  const handleLogout = async () => {
    try { await apiJson("/api/auth/me", { method: "DELETE" }); setEmail(""); handleAuthExpired(); }
    catch (err) { toast.error(["退出失败：{error}", "Sign-out failed: {error}", { error: err.message }]); }
  };
  const init = useEffectEvent(() => {
    const c = new AbortController(); reqRef.current = c;
    fetch("/api/auth/me", { signal: c.signal }).then((r) => r.json())
      .then((d) => { if (!c.signal.aborted) { if (d.user) activateSession(d.user); else handleAuthExpired(); } })
      .catch(() => { if (!c.signal.aborted) handleAuthExpired(); });
  });
  useEffect(() => { init(); return () => reqRef.current?.abort(); }, []);
  return { user, showAuthModal, authMode, setAuthMode, email, setEmail, password, setPassword, confirmPassword, setConfirmPassword, authLoading, handleAuth, handlePasskeyAuth, handleLogout, handleAuthExpired };
}
