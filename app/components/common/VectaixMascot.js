"use client";
import { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useI18n } from "@/lib/client/i18n";
import styles from "./VectaixMascot.module.css";

const OUTLINES = { round: [33, 33, 33, 33, 33, 33, 33, 33], stone: [30.5, 35.5, 30.5, 35.5, 30.5, 35.5, 30.5, 35.5], drop: [38, 31, 31.5, 33.5, 33, 33.5, 31.5, 31], wide: [29.5, 34, 36.5, 34, 29.5, 34, 36.5, 34], tall: [36, 33, 30, 33, 36, 33, 30, 33], pebble: [31, 35, 34, 31, 33, 35.5, 31.5, 33], dome: [34, 34, 33, 36.5, 28, 36.5, 33, 34] };
const EXPRESSIONS = { open: { w: 7.5, h: 17 }, soft: { w: 8, h: 14 }, wide: { w: 10, h: 11.5 }, dot: { w: 7, h: 7 }, happy: { w: 10, h: 11.5, lower: 0.55 }, focus: { w: 8.5, h: 12.5, upper: 0.32 }, sleepy: { w: 9.5, h: 11, upper: 0.58 }, closed: { w: 10, h: 2.8 }, wink: { left: { w: 7.5, h: 17 }, right: { w: 10, h: 11.5, lower: 0.55 } } };
const CHARS = {
  welcome: ["round", "open", "float", "Vectaix AI 正在等你开口", "Vectaix AI is ready when you are"],
  chat: ["round", "soft", "sway", "Vectaix AI 正在听你说", "Vectaix AI is listening", "ink", undefined, [0, 1]],
  thinking: ["pebble", "dot", "think", "Vectaix AI 正在转着眼睛思考", "Vectaix AI is thinking it over", "ink", "ponder", [2.5, -3.5]],
  login: ["round", "open", "peek", "Vectaix AI 正在探头等你", "Vectaix AI is peeking out to welcome you", "ink", undefined, [2, 0]],
  register: ["drop", "happy", "bounce", "Vectaix AI 开心地弯起了眼睛", "Vectaix AI is beaming at a new friend"],
  studio: ["round", "wink", "sway", "Vectaix AI 朝你眨了眨眼，准备开工", "Vectaix AI winks, ready to create", "sun"],
  image: ["stone", "wide", "float", "Vectaix AI 正在左右打量画面", "Vectaix AI is sizing up the canvas", "sun", "scan"],
  audio: ["wide", "happy", "groove", "Vectaix AI 正跟着节奏摇摆", "Vectaix AI is swaying to the beat", "sun"],
  media: ["stone", "wink", "sway", "Vectaix AI 正在照看创作服务", "Vectaix AI is looking after the creative services", "sun"],
  settings: ["stone", "focus", "tinker", "Vectaix AI 正在专心调整设置", "Vectaix AI is focused on fine-tuning", "ink", undefined, [1.5, 1.5]],
  general: ["round", "soft", "float", "Vectaix AI 正在悠闲地待命", "Vectaix AI is standing by"],
  assistant: ["tall", "soft", "nod", "Vectaix AI 正在低头读工作要求", "Vectaix AI is reading its instructions", "ink", "read", [0, 2]],
  connections: ["wide", "open", "stretch", "Vectaix AI 正在两头张望，准备接线", "Vectaix AI is looking both ways, ready to connect", "ink", "dart"],
  browser: ["round", "wide", "float", "Vectaix AI 正在睁大眼睛找资料", "Vectaix AI is looking around the web", "ink", "scan"],
  files: ["stone", "soft", "nod", "Vectaix AI 正在低头整理文件", "Vectaix AI is sorting through your files", "ink", undefined, [0, 2.5]],
  backups: ["dome", "sleepy", "settle", "Vectaix AI 正在安稳地守着备份", "Vectaix AI is quietly keeping your backups"],
  permissions: ["dome", "focus", "settle", "Vectaix AI 正在警觉地站岗", "Vectaix AI is standing guard", "ink", "scan"],
  models: ["pebble", "dot", "think", "Vectaix AI 正在琢磨模型配置", "Vectaix AI is mulling over the models", "ink", "ponder", [0, -1]],
  skills: ["drop", "happy", "bounce", "Vectaix AI 学会了新技能，很开心", "Vectaix AI is delighted with a new skill"],
  sandbox: ["stone", "focus", "type", "Vectaix AI 正在埋头敲代码", "Vectaix AI is heads-down typing", "ink", "read", [0, 2.5]],
  users: ["wide", "happy", "sway", "Vectaix AI 正在笑着招呼伙伴", "Vectaix AI is welcoming the team"],
  help: ["tall", "soft", "nod", "Vectaix AI 正在低头翻阅指南", "Vectaix AI is reading through the guide", "ink", "read", [0, 2]],
};

const n = (v) => v.toFixed(2);
function mascotFace(outline, eyes, look) {
  const pts = OUTLINES[outline].map((r, i) => [40 + r * Math.cos((i * Math.PI) / 4 - Math.PI / 2), 40 + r * Math.sin((i * Math.PI) / 4 - Math.PI / 2)]);
  const at = (i) => pts[(i + 8) % 8];
  const body = `M${n(pts[0][0])} ${n(pts[0][1])}${pts.map((_, i) => {
    const [p, c, nx, af] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return `C${n(c[0] + (nx[0] - p[0]) * 0.1875)} ${n(c[1] + (nx[1] - p[1]) * 0.1875)} ${n(nx[0] - (af[0] - c[0]) * 0.1875)} ${n(nx[1] - (af[1] - c[1]) * 0.1875)} ${n(nx[0])} ${n(nx[1])}`;
  }).join("")}Z`;
  const makeEye = (side, { w, h, lower = 0, upper = 0 }) => {
    const [cx, cy, r] = [40 + side * 8.5 + look[0], 37 + look[1], Math.min(w, h) / 2];
    const [x0, x1, y0, y1, k] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2, r * 0.5523];
    return {
      d: `M${n(x0 + r)} ${n(y0)}L${n(x1 - r)} ${n(y0)}C${n(x1 - r + k)} ${n(y0)} ${n(x1)} ${n(y0 + r - k)} ${n(x1)} ${n(y0 + r)}L${n(x1)} ${n(y1 - r)}C${n(x1)} ${n(y1 - r + k)} ${n(x1 - r + k)} ${n(y1)} ${n(x1 - r)} ${n(y1)}L${n(x0 + r)} ${n(y1)}C${n(x0 + r - k)} ${n(y1)} ${n(x0)} ${n(y1 - r + k)} ${n(x0)} ${n(y1 - r)}L${n(x0)} ${n(y0 + r)}C${n(x0)} ${n(y0 + r - k)} ${n(x0 + r - k)} ${n(y0)} ${n(x0 + r)} ${n(y0)}Z`,
      lower: { cx: Number(n(cx)), cy: Number(n(y1 + 7 - lower * h)) },
      upper: `M${n(cx - 6.5)} ${n(y0 - 1.5)}L${n(cx + 6.5)} ${n(y0 - 1.5)}L${n(cx + 6.5)} ${n(y0 + upper * h)}L${n(cx - 6.5)} ${n(y0 + upper * h)}Z`,
    };
  };
  const exp = EXPRESSIONS[eyes];
  return { body, eyes: [makeEye(-1, exp.left ?? exp), makeEye(1, exp.right ?? exp)] };
}

const hop = [{ transform: "translateY(0) rotate(0deg) scale(1, 1)" }, { transform: "translateY(1.5px) scale(1.1, .86)", offset: 0.16 }, { transform: "translateY(-9px) rotate(-5deg) scale(.94, 1.08)", offset: 0.42 }, { transform: "translateY(0) rotate(2deg) scale(1.07, .92)", offset: 0.66 }, { transform: "translateY(-2px) scale(.99, 1.02)", offset: 0.82 }, { transform: "translateY(0) scale(1, 1)" }];
const watchers = new Set();
let pointer = null, frame = 0;
function aimEyes() {
  frame = 0;
  for (const el of watchers) {
    const b = el.getBoundingClientRect(), dx = pointer ? pointer.x - (b.left + b.width / 2) : 0, dy = pointer ? pointer.y - (b.top + b.height / 2) : 0, dist = Math.hypot(dx, dy), reach = dist ? (Math.min(1, dist / 260) * 3) / dist : 0;
    el.style.setProperty("--look-x", (dx * reach).toFixed(2)); el.style.setProperty("--look-y", (dy * reach).toFixed(2));
  }
}
const onMove = (e) => { pointer = { x: e.clientX, y: e.clientY }; frame ||= requestAnimationFrame(aimEyes); };
const onLeave = () => { pointer = null; frame ||= requestAnimationFrame(aimEyes); };

export default function VectaixMascot({ size = 48, variant = "welcome", busy = false, className = "" }) {
  const { t } = useI18n();
  const descriptionId = useId(), reduceMotion = useReducedMotion();
  const [greeting, setGreeting] = useState(0), [cheering, setCheering] = useState(false), [awake, setAwake] = useState(false);
  const buttonRef = useRef(null), hopRef = useRef(null), cheerTimer = useRef(null);
  const [outline, eyes, idle, zh, en, tone = "ink", gaze, look = [0, 0]] = CHARS[busy ? "thinking" : variant];
  const face = mascotFace(outline, cheering ? "happy" : awake ? eyes : "closed", look);
  const transition = reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 300, damping: 19, mass: 0.7 };
  useEffect(() => {
    const wake = requestAnimationFrame(() => setAwake(true)), el = buttonRef.current;
    const canTrack = window.matchMedia("(hover: hover) and (pointer: fine)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (canTrack && el) { if (!watchers.size) { window.addEventListener("pointermove", onMove, { passive: true }); document.documentElement.addEventListener("pointerleave", onLeave); } watchers.add(el); }
    return () => {
      cancelAnimationFrame(wake); clearTimeout(cheerTimer.current);
      if (canTrack && el) { watchers.delete(el); if (!watchers.size) { window.removeEventListener("pointermove", onMove); document.documentElement.removeEventListener("pointerleave", onLeave); cancelAnimationFrame(frame); frame = 0; } }
    };
  }, []);
  const greet = () => {
    setGreeting((v) => v + 1); setCheering(true); clearTimeout(cheerTimer.current); cheerTimer.current = setTimeout(() => setCheering(false), 1100);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) hopRef.current.animate(hop, { duration: 820, easing: "cubic-bezier(.3, .7, .3, 1)" });
  };
  return (
    <button ref={buttonRef} type="button" className={`${styles.mascot} ${className}`.trim()} data-vectaix-variant={variant} data-tone={tone} data-idle={idle} data-gaze={gaze} aria-label={t("和 Vectaix AI 打个招呼", "Say hello to Vectaix AI")} aria-describedby={descriptionId} title={t("{activity}。点我打个招呼", "{activity}. Click to say hello", { activity: t(zh, en) })} onClick={greet}>
      <span className={styles.art} aria-hidden="true">
        <svg width={size} height={size} viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg">
          <g ref={hopRef} className={styles.ground}><g className={`${styles.ground} ${styles.press}`}><g className={`${styles.ground} ${styles.idle}`}>
            <motion.path className={styles.body} initial={false} animate={{ d: face.body }} transition={transition} />
            <g className={styles.look}><g className={styles.gaze}><g className={styles.blink} style={{ transformOrigin: `40px ${37 + look[1]}px` }}>
              {face.eyes.map((eye, i) => <g key={i}><motion.path className={styles.eye} initial={false} animate={{ d: eye.d }} transition={transition} /><motion.circle className={styles.lid} r={7} initial={false} animate={eye.lower} transition={transition} /><motion.path className={styles.lid} initial={false} animate={{ d: eye.upper }} transition={transition} /></g>)}
            </g></g></g>
          </g></g></g>
        </svg>
      </span>
      <span id={descriptionId} className="sr-only">{t(zh, en)}</span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">{greeting > 0 && <span key={greeting}>{t("Vectaix AI 开心地向你打招呼。", "Vectaix AI happily says hello back.")}</span>}</span>
    </button>
  );
}
