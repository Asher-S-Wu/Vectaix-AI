"use client";

import { useId, useState } from 'react';
import { useI18n } from '@/lib/client/i18n';
import BrandMark from './BrandMark';
import VrelayAccessories from './VrelayAccessories';
import styles from './VrelayMascot.module.css';

const poses = {
  welcome: { pose: 'rotate(-3 40 65)', activity: ['Vrelay AI正在挥手欢迎你', 'Vrelay AI is waving hello'] },
  chat: { pose: 'rotate(-7 40 65)', expression: 'thinking', faceTransform: 'translate(1 -1)', activity: ['Vrelay AI正在托腮思考', 'Vrelay AI is thinking'] },
  login: { pose: 'translate(2 3) rotate(6 40 65) scale(.96)', activity: ['Vrelay AI正在探头等你', 'Vrelay AI is peeking out to welcome you'] },
  register: { pose: 'rotate(3 40 65)', expression: 'happy', activity: ['Vrelay AI捧着一颗小星星', 'Vrelay AI is holding a little star'] },
  studio: { pose: 'rotate(-5 40 65)', expression: 'wink', activity: ['Vrelay AI戴好画家帽，准备开工', 'Vrelay AI has a beret on, ready to create'] },
  image: { pose: 'rotate(-6 40 65)', faceTransform: 'translate(1 -1)', activity: ['Vrelay AI正在挥动画笔', 'Vrelay AI is painting'] },
  audio: { expression: 'happy', activity: ['Vrelay AI戴着耳机，跟着节奏摇摆', 'Vrelay AI is swaying to the music'] },
  settings: { pose: 'rotate(6 40 65)', activity: ['Vrelay AI拿着小扳手', 'Vrelay AI has a little wrench'] },
  general: { pose: 'rotate(3 40 65)', expression: 'happy', activity: ['Vrelay AI正在转动小太阳', 'Vrelay AI is turning a little sun'] },
  assistant: { pose: 'rotate(-4 40 65)', faceTransform: 'translate(0 1)', activity: ['Vrelay AI正在翻看笔记', 'Vrelay AI is reading a notebook'] },
  connections: { pose: 'translate(0 1)', activity: ['Vrelay AI正在连接两个插头', 'Vrelay AI is joining two plugs'] },
  browser: { pose: 'rotate(8 40 65)', faceTransform: 'translate(2 -1)', expression: 'thinking', activity: ['Vrelay AI正在拿放大镜找资料', 'Vrelay AI is exploring with a magnifying glass'] },
  files: { pose: 'rotate(-3 40 65)', expression: 'happy', activity: ['Vrelay AI正抱着文件夹', 'Vrelay AI is holding your folder'] },
  backups: { pose: 'translate(0 2)', faceTransform: 'translate(-1 1)', activity: ['Vrelay AI正在收好备份盒', 'Vrelay AI is packing a backup box'] },
  permissions: { pose: 'rotate(-2 40 65)', activity: ['Vrelay AI正在举盾守护', 'Vrelay AI is standing guard with a shield'] },
  usage: { pose: 'rotate(-5 40 65)', faceTransform: 'translate(1 -2)', activity: ['Vrelay AI正在看用量图表', 'Vrelay AI is checking the usage chart'] },
  models: { pose: 'rotate(5 40 65)', expression: 'thinking', activity: ['Vrelay AI正在调试小芯片', 'Vrelay AI is tuning a little chip'] },
  skills: { pose: 'rotate(3 40 65)', expression: 'happy', activity: ['Vrelay AI正在练习星星魔法', 'Vrelay AI is practicing a little star magic'] },
  sandbox: { pose: 'translate(0 2) rotate(-2 40 65)', faceTransform: 'translate(0 1)', activity: ['Vrelay AI正在小电脑上敲字', 'Vrelay AI is typing on a little computer'] },
  media: { pose: 'rotate(5 40 65)', expression: 'wink', activity: ['Vrelay AI导演正在打板', 'Director Vrelay AI is ready for action'] },
  users: { pose: 'rotate(-4 40 65)', expression: 'happy', activity: ['Vrelay AI正在招呼小伙伴', 'Vrelay AI is welcoming friends'] },
  help: { pose: 'rotate(2 40 65)', faceTransform: 'translate(0 1)', activity: ['Vrelay AI戴着眼镜，正在翻阅指南', 'Vrelay AI is reading a guide with glasses on'] },
};

export default function VrelayMascot({ size = 48, variant = 'welcome', className = '' }) {
  const { t } = useI18n();
  const descriptionId = useId();
  const [greeting, setGreeting] = useState(0);
  const label = t('和Vrelay AI打个招呼', 'Say hello to Vrelay AI');
  const { activity, ...character } = poses[variant];

  return (
    <button
      type="button"
      className={`${styles.mascot} ${className}`.trim()}
      data-vrelay-variant={variant}
      aria-label={label}
      aria-describedby={descriptionId}
      title={t('{activity}。点我打个招呼', '{activity}. Click to say hello', { activity: t(...activity) })}
      onClick={() => setGreeting(value => value + 1)}
    >
      <span key={greeting} className={`${styles.art} ${greeting > 0 ? styles.greeting : ''}`} aria-hidden="true">
        <BrandMark size={size} {...character}><VrelayAccessories variant={variant} /></BrandMark>
      </span>
      <span id={descriptionId} className="sr-only">{t(...activity)}</span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {greeting > 0 && <span key={greeting}>{t('Vrelay AI开心地向你打招呼。', 'Vrelay AI happily says hello back.')}</span>}
      </span>
    </button>
  );
}
