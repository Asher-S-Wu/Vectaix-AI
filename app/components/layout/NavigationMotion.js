"use client";
import { useI18n } from "@/lib/client/i18n";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

const NavigationContext = createContext(null);
let localTransition;
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clearRouteAttrs = () => { const ds = document.documentElement.dataset; delete ds.routeLeaving; delete ds.routeEntering; delete ds.navigationKind; };

export function animateChange(update, kind = "panel") {
  localTransition?.skipTransition();
  if (reduceMotion() || typeof document.startViewTransition !== "function") { update(); return; }
  document.documentElement.dataset.navigationKind = kind;
  const transition = document.startViewTransition(() => flushSync(update));
  transition.ready.catch((err) => { if (err.name !== "AbortError") throw err; });
  localTransition = transition;
  const finish = () => { if (localTransition === transition) { localTransition = null; if (document.documentElement.dataset.navigationKind === kind) delete document.documentElement.dataset.navigationKind; } };
  transition.finished.then(finish, finish);
}

export function NavigationMotionProvider({ children }) {
  const { t } = useI18n();
  const router = useRouter(), pathname = usePathname();
  const [pendingHref, setPendingHref] = useState(null);
  const navRef = useRef(null), entryTimer = useRef(null);
  useEffect(() => {
    const timers = new WeakMap();
    const onScroll = (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.classList.contains("fade-scrollbar")) return;
      el.classList.add("is-scrolling"); clearTimeout(timers.get(el));
      timers.set(el, setTimeout(() => el.classList.remove("is-scrolling"), 800));
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => { window.removeEventListener("scroll", onScroll, { capture: true }); clearTimeout(entryTimer.current); navRef.current?.transition?.skipTransition(); navRef.current = null; clearRouteAttrs(); };
  }, []);
  const finishNavigation = useCallback(() => {
    const op = navRef.current;
    if (!op?.committed || !op.animationDone) return;
    navRef.current = null; setPendingHref(null);
    const ds = document.documentElement.dataset;
    delete ds.routeLeaving; ds.routeEntering = ds.navigationKind === "mode" ? "mode" : "page"; delete ds.navigationKind;
    entryTimer.current = setTimeout(() => { delete document.documentElement.dataset.routeEntering; }, 320);
  }, []);
  useLayoutEffect(() => { if (navRef.current) { navRef.current.committed = true; finishNavigation(); } }, [pathname, finishNavigation]);
  const navigate = (href, { mode = false } = {}) => {
    const target = new URL(href, window.location.href);
    if (target.href === window.location.href && !navRef.current) return;
    navRef.current?.transition?.skipTransition(); localTransition?.skipTransition();
    navRef.current = null; clearTimeout(entryTimer.current); clearRouteAttrs();
    if (reduceMotion() || target.pathname === window.location.pathname || typeof document.startViewTransition !== "function") { setPendingHref(null); router.push(href); return; }
    const op = { committed: false, animationDone: false };
    navRef.current = op; router.prefetch(href);
    document.documentElement.dataset.navigationKind = mode ? "mode" : "page";
    const transition = document.startViewTransition(() => {
      if (navRef.current !== op) return;
      flushSync(() => setPendingHref(href));
      document.documentElement.dataset.routeLeaving = "true";
      router.push(href);
    });
    op.transition = transition;
    transition.ready.catch((err) => { if (err.name !== "AbortError") throw err; });
    const finish = () => { if (navRef.current === op) { op.animationDone = true; finishNavigation(); } };
    transition.updateCallbackDone.catch(() => { if (navRef.current === op) { navRef.current = null; setPendingHref(null); clearRouteAttrs(); } });
    transition.finished.then(finish, finish);
  };
  return (
    <NavigationContext.Provider value={{ navigate, pendingHref }}>
      {children}
      {pendingHref && <div role="status" aria-label={t("正在切换页面", "Opening page")} className="route-progress pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden"><span className="block h-full w-1/3 bg-primary" /></div>}
    </NavigationContext.Provider>
  );
}

export const useMotionNavigation = () => useContext(NavigationContext);
export function NavigationScope({ navigate, children }) { return <NavigationContext.Provider value={{ ...useMotionNavigation(), navigate }}>{children}</NavigationContext.Provider>; }
export default function TransitionLink({ href, mode = false, onNavigate, ...props }) {
  const { navigate } = useMotionNavigation();
  return <Link prefetch {...props} href={href} onNavigate={(e) => { onNavigate?.(e); if (!e.defaultPrevented) { e.preventDefault(); navigate(href, { mode }); } }} />;
}
