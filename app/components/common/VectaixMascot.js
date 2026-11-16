"use client";

import { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useI18n } from '@/lib/client/i18n';
import { EYE_Y, LOWER_LID_RADIUS, mascotFace } from './mascotGeometry';
import styles from './VectaixMascot.module.css';

const characters = {
  welcome: { outline: 'round', eyes: 'open', idle: 'float', activity: ['Vectaix AI 正在等你开口', 'Vectaix AI is ready when you are'] },
  chat: { outline: 'round', eyes: 'soft', look: [0, 1], idle: 'sway', activity: ['Vectaix AI 正在听你说', 'Vectaix AI is listening'] },
  thinking: { outline: 'pebble', eyes: 'dot', look: [2.5, -3.5], idle: 'think', gaze: 'ponder', activity: ['Vectaix AI 正在转着眼睛思考', 'Vectaix AI is thinking it over'] },
  login: { outline: 'round', eyes: 'open', look: [2, 0], idle: 'peek', activity: ['Vectaix AI 正在探头等你', 'Vectaix AI is peeking out to welcome you'] },
  register: { outline: 'drop', eyes: 'happy', idle: 'bounce', activity: ['Vectaix AI 开心地弯起了眼睛', 'Vectaix AI is beaming at a new friend'] },
  studio: { tone: 'sun', outline: 'round', eyes: 'wink', idle: 'sway', activity: ['Vectaix AI 朝你眨了眨眼，准备开工', 'Vectaix AI winks, ready to create'] },
  image: { tone: 'sun', outline: 'stone', eyes: 'wide', idle: 'float', gaze: 'scan', activity: ['Vectaix AI 正在左右打量画面', 'Vectaix AI is sizing up the canvas'] },
  audio: { tone: 'sun', outline: 'wide', eyes: 'happy', idle: 'groove', activity: ['Vectaix AI 正跟着节奏摇摆', 'Vectaix AI is swaying to the beat'] },
  media: { tone: 'sun', outline: 'stone', eyes: 'wink', idle: 'sway', activity: ['Vectaix AI 正在照看创作服务', 'Vectaix AI is looking after the creative services'] },
  settings: { outline: 'stone', eyes: 'focus', look: [1.5, 1.5], idle: 'tinker', activity: ['Vectaix AI 正在专心调整设置', 'Vectaix AI is focused on fine-tuning'] },
  general: { outline: 'round', eyes: 'soft', idle: 'float', activity: ['Vectaix AI 正在悠闲地待命', 'Vectaix AI is standing by'] },
  assistant: { outline: 'tall', eyes: 'soft', look: [0, 2], idle: 'nod', gaze: 'read', activity: ['Vectaix AI 正在低头读工作要求', 'Vectaix AI is reading its instructions'] },
  connections: { outline: 'wide', eyes: 'open', idle: 'stretch', gaze: 'dart', activity: ['Vectaix AI 正在两头张望，准备接线', 'Vectaix AI is looking both ways, ready to connect'] },
  browser: { outline: 'round', eyes: 'wide', idle: 'float', gaze: 'scan', activity: ['Vectaix AI 正在睁大眼睛找资料', 'Vectaix AI is looking around the web'] },
  files: { outline: 'stone', eyes: 'soft', look: [0, 2.5], idle: 'nod', activity: ['Vectaix AI 正在低头整理文件', 'Vectaix AI is sorting through your files'] },
  backups: { outline: 'dome', eyes: 'sleepy', idle: 'settle', activity: ['Vectaix AI 正在安稳地守着备份', 'Vectaix AI is quietly keeping your backups'] },
  permissions: { outline: 'dome', eyes: 'focus', idle: 'settle', gaze: 'scan', activity: ['Vectaix AI 正在警觉地站岗', 'Vectaix AI is standing guard'] },
  usage: { outline: 'tall', eyes: 'open', look: [2, -2], idle: 'nod', gaze: 'glance', activity: ['Vectaix AI 正在抬头核对用量', 'Vectaix AI is checking the numbers'] },
  models: { outline: 'pebble', eyes: 'dot', look: [0, -1], idle: 'think', gaze: 'ponder', activity: ['Vectaix AI 正在琢磨模型配置', 'Vectaix AI is mulling over the models'] },
  skills: { outline: 'drop', eyes: 'happy', idle: 'bounce', activity: ['Vectaix AI 学会了新技能，很开心', 'Vectaix AI is delighted with a new skill'] },
  sandbox: { outline: 'stone', eyes: 'focus', look: [0, 2.5], idle: 'type', gaze: 'read', activity: ['Vectaix AI 正在埋头敲代码', 'Vectaix AI is heads-down typing'] },
  users: { outline: 'wide', eyes: 'happy', idle: 'sway', activity: ['Vectaix AI 正在笑着招呼伙伴', 'Vectaix AI is welcoming the team'] },
  help: { outline: 'tall', eyes: 'soft', look: [0, 2], idle: 'nod', gaze: 'read', activity: ['Vectaix AI 正在低头翻阅指南', 'Vectaix AI is reading through the guide'] },
};

const morph = { type: 'spring', stiffness: 300, damping: 19, mass: 0.7 };
const instant = { duration: 0 };
const hop = [
  { transform: 'translateY(0) rotate(0deg) scale(1, 1)' },
  { transform: 'translateY(1.5px) rotate(0deg) scale(1.1, .86)', offset: 0.16 },
  { transform: 'translateY(-9px) rotate(-5deg) scale(.94, 1.08)', offset: 0.42 },
  { transform: 'translateY(0) rotate(2deg) scale(1.07, .92)', offset: 0.66 },
  { transform: 'translateY(-2px) rotate(0deg) scale(.99, 1.02)', offset: 0.82 },
  { transform: 'translateY(0) rotate(0deg) scale(1, 1)' },
];

// One pointer listener serves every face on the page.
const watchers = new Set();
let pointer = null;
let frame = 0;

function aimEyes() {
  frame = 0;
  for (const element of watchers) {
    const box = element.getBoundingClientRect();
    const dx = pointer ? pointer.x - (box.left + box.width / 2) : 0;
    const dy = pointer ? pointer.y - (box.top + box.height / 2) : 0;
    const distance = Math.hypot(dx, dy);
    const reach = distance ? (Math.min(1, distance / 260) * 3) / distance : 0;
    element.style.setProperty('--look-x', (dx * reach).toFixed(2));
    element.style.setProperty('--look-y', (dy * reach).toFixed(2));
  }
}
const schedule = () => { frame ||= requestAnimationFrame(aimEyes); };
const followPointer = event => { pointer = { x: event.clientX, y: event.clientY }; schedule(); };
const losePointer = () => { pointer = null; schedule(); };

function watchPointer(element) {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  if (!watchers.size) {
    window.addEventListener('pointermove', followPointer, { passive: true });
    document.documentElement.addEventListener('pointerleave', losePointer);
  }
  watchers.add(element);
  return () => {
    watchers.delete(element);
    if (watchers.size) return;
    window.removeEventListener('pointermove', followPointer);
    document.documentElement.removeEventListener('pointerleave', losePointer);
    cancelAnimationFrame(frame);
    frame = 0;
  };
}

export default function VectaixMascot({ size = 48, variant = 'welcome', busy = false, className = '' }) {
  const { t } = useI18n();
  const descriptionId = useId();
  const reduceMotion = useReducedMotion();
  const [greeting, setGreeting] = useState(0);
  const [cheering, setCheering] = useState(false);
  const [awake, setAwake] = useState(false);
  const buttonRef = useRef(null);
  const hopRef = useRef(null);
  const cheerTimer = useRef(null);
  const label = t('和 Vectaix AI 打个招呼', 'Say hello to Vectaix AI');
  const { activity, tone = 'ink', idle, gaze, outline, eyes, look = [0, 0] } = characters[busy ? 'thinking' : variant];
  const face = mascotFace({ outline, look, eyes: cheering ? 'happy' : awake ? eyes : 'closed' });
  const transition = reduceMotion ? instant : morph;

  useEffect(() => {
    const wake = requestAnimationFrame(() => setAwake(true));
    const unwatch = watchPointer(buttonRef.current);
    return () => { cancelAnimationFrame(wake); clearTimeout(cheerTimer.current); unwatch?.(); };
  }, []);

  const greet = () => {
    setGreeting(value => value + 1);
    setCheering(true);
    clearTimeout(cheerTimer.current);
    cheerTimer.current = setTimeout(() => setCheering(false), 1100);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) hopRef.current.animate(hop, { duration: 820, easing: 'cubic-bezier(.3, .7, .3, 1)' });
  };

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`${styles.mascot} ${className}`.trim()}
      data-vectaix-variant={variant}
      data-tone={tone}
      data-idle={idle}
      data-gaze={gaze}
      aria-label={label}
      aria-describedby={descriptionId}
      title={t('{activity}。点我打个招呼', '{activity}. Click to say hello', { activity: t(...activity) })}
      onClick={greet}
    >
      <span className={styles.art} aria-hidden="true">
        <svg width={size} height={size} viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg">
          <g ref={hopRef} className={styles.ground}>
            <g className={`${styles.ground} ${styles.press}`}>
              <g className={`${styles.ground} ${styles.idle}`}>
                <motion.path className={styles.body} initial={false} animate={{ d: face.body }} transition={transition} />
                <g className={styles.look}>
                  <g className={styles.gaze}>
                    <g className={styles.blink} style={{ transformOrigin: `40px ${EYE_Y + look[1]}px` }}>
                      {face.eyes.map((eye, index) => <g key={index}>
                        <motion.path className={styles.eye} initial={false} animate={{ d: eye.d }} transition={transition} />
                        <motion.circle className={styles.lid} r={LOWER_LID_RADIUS} initial={false} animate={eye.lower} transition={transition} />
                        <motion.path className={styles.lid} initial={false} animate={{ d: eye.upper }} transition={transition} />
                      </g>)}
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </svg>
      </span>
      <span id={descriptionId} className="sr-only">{t(...activity)}</span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {greeting > 0 && <span key={greeting}>{t('Vectaix AI 开心地向你打招呼。', 'Vectaix AI happily says hello back.')}</span>}
      </span>
    </button>
  );
}
