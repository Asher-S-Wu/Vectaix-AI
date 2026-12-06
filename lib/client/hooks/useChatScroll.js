"use client";
import { useCallback, useEffect, useRef, useState } from "react";

const isNearBottom = (el) => !el || Math.max(0, el.scrollHeight - (el.scrollTop + el.clientHeight)) <= 80;

export function useChatScroll({ messages, isStreaming, active = true }) {
  const [showScrollButton, setShowScrollButton] = useState(false);
  const chatEndRef = useRef(null), messageListRef = useRef(null), interruptedRef = useRef(false);
  const wasStreamingRef = useRef(false), lastTopRef = useRef(0), lastGestureRef = useRef(0), rafRef = useRef(0), streamingRef = useRef(isStreaming);
  useEffect(() => {
    if (!wasStreamingRef.current && isStreaming) interruptedRef.current = false;
    wasStreamingRef.current = isStreaming; streamingRef.current = isStreaming;
  }, [isStreaming]);
  const resetScroll = useCallback(() => { interruptedRef.current = false; lastTopRef.current = 0; setShowScrollButton(false); }, []);
  const scrollToBottom = useCallback(() => {
    const el = active ? messageListRef.current : null;
    if (!el) return;
    interruptedRef.current = false; setShowScrollButton(false);
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  }, [active]);
  const scheduleScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; if (!interruptedRef.current) scrollToBottom(); });
  }, [scrollToBottom]);
  const handleMessageListScroll = () => {
    const el = messageListRef.current;
    if (!el) return;
    const near = isNearBottom(el), prev = lastTopRef.current;
    setShowScrollButton(!near); lastTopRef.current = el.scrollTop;
    if (near) { interruptedRef.current = false; return; }
    if (Date.now() - lastGestureRef.current < 800 && Math.abs(el.scrollTop - prev) > 2) interruptedRef.current = true;
  };
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);
  useEffect(() => {
    if (!active) return;
    if (!messages.length) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
      if (messageListRef.current) messageListRef.current.scrollTop = 0;
      return;
    }
    if (interruptedRef.current) return;
    scheduleScroll();
    if (!isStreaming) return;
    const timer = setTimeout(() => { if (!interruptedRef.current) scrollToBottom(); }, 60);
    return () => clearTimeout(timer);
  }, [active, messages, isStreaming, scheduleScroll, scrollToBottom]);
  useEffect(() => {
    const el = active ? messageListRef.current : null;
    if (!el) return;
    let touchY = 0, touchTop = 0;
    const mark = () => { lastGestureRef.current = Date.now(); };
    const handlers = [
      ["touchstart", (e) => { mark(); touchY = e.touches?.[0]?.clientY; touchTop = el.scrollTop; }, { passive: true }],
      ["touchmove", (e) => { mark(); if ((e.touches?.[0]?.clientY - touchY) > 10 || el.scrollTop < touchTop - 5) interruptedRef.current = true; }, { passive: true }],
      ["wheel", (e) => { mark(); if (e.deltaY < 0) interruptedRef.current = true; }, { passive: true }],
      ["mousedown", mark],
      ["keydown", (e) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) mark(); }],
      ["load", () => { if (!interruptedRef.current) scheduleScroll(); }, true],
    ];
    handlers.forEach(([ev, fn, opt]) => el.addEventListener(ev, fn, opt));
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { if (streamingRef.current && !interruptedRef.current) scrollToBottom(); }) : null;
    observer?.observe(el);
    return () => { handlers.forEach(([ev, fn, opt]) => el.removeEventListener(ev, fn, opt === true)); observer?.disconnect(); };
  }, [active, scheduleScroll, scrollToBottom]);
  return { chatEndRef, messageListRef, showScrollButton: messages.length > 0 && showScrollButton, handleMessageListScroll, scrollToBottom, resetScroll };
}
