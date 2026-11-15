// Every outline and eye uses one fixed path structure, so any two states interpolate point for point.
const CENTER = 40;
export const EYE_Y = 37;
const EYE_OFFSET = 8.5;
const HANDLE = 0.1875;
const CORNER = 0.5523;
export const LOWER_LID_RADIUS = 7;

// Radii clockwise from the top, 45° apart.
const OUTLINES = {
  round: [33, 33, 33, 33, 33, 33, 33, 33],
  stone: [30.5, 35.5, 30.5, 35.5, 30.5, 35.5, 30.5, 35.5],
  drop: [38, 31, 31.5, 33.5, 33, 33.5, 31.5, 31],
  wide: [29.5, 34, 36.5, 34, 29.5, 34, 36.5, 34],
  tall: [36, 33, 30, 33, 36, 33, 30, 33],
  pebble: [31, 35, 34, 31, 33, 35.5, 31.5, 33],
  dome: [34, 34, 33, 36.5, 28, 36.5, 33, 34],
};

const EXPRESSIONS = {
  open: { w: 7.5, h: 17 },
  soft: { w: 8, h: 14 },
  wide: { w: 10, h: 11.5 },
  dot: { w: 7, h: 7 },
  happy: { w: 10, h: 11.5, lower: 0.55 },
  focus: { w: 8.5, h: 12.5, upper: 0.32 },
  sleepy: { w: 9.5, h: 11, upper: 0.58 },
  closed: { w: 10, h: 2.8 },
  wink: { left: { w: 7.5, h: 17 }, right: { w: 10, h: 11.5, lower: 0.55 } },
};

const n = value => value.toFixed(2);

function outlinePath(radii) {
  const points = radii.map((radius, index) => {
    const angle = (index * Math.PI) / 4 - Math.PI / 2;
    return [CENTER + radius * Math.cos(angle), CENTER + radius * Math.sin(angle)];
  });
  const at = index => points[(index + points.length) % points.length];
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let i = 0; i < points.length; i++) {
    const [previous, current, next, after] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${n(current[0] + (next[0] - previous[0]) * HANDLE)} ${n(current[1] + (next[1] - previous[1]) * HANDLE)} ${n(next[0] - (after[0] - current[0]) * HANDLE)} ${n(next[1] - (after[1] - current[1]) * HANDLE)} ${n(next[0])} ${n(next[1])}`;
  }
  return `${d}Z`;
}

function pillPath(cx, cy, w, h) {
  const r = Math.min(w, h) / 2;
  const k = r * CORNER;
  const [x0, x1, y0, y1] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2];
  return `M${n(x0 + r)} ${n(y0)}L${n(x1 - r)} ${n(y0)}C${n(x1 - r + k)} ${n(y0)} ${n(x1)} ${n(y0 + r - k)} ${n(x1)} ${n(y0 + r)}L${n(x1)} ${n(y1 - r)}C${n(x1)} ${n(y1 - r + k)} ${n(x1 - r + k)} ${n(y1)} ${n(x1 - r)} ${n(y1)}L${n(x0 + r)} ${n(y1)}C${n(x0 + r - k)} ${n(y1)} ${n(x0)} ${n(y1 - r + k)} ${n(x0)} ${n(y1 - r)}L${n(x0)} ${n(y0 + r)}C${n(x0)} ${n(y0 + r - k)} ${n(x0 + r - k)} ${n(y0)} ${n(x0 + r)} ${n(y0)}Z`;
}

// Lids are painted in the body colour: a round one rising from below makes a smile, a flat one from above makes a drowsy eye.
function eye(side, { w, h, lower = 0, upper = 0 }, [lookX, lookY]) {
  const cx = CENTER + side * EYE_OFFSET + lookX;
  const cy = EYE_Y + lookY;
  const top = cy - h / 2;
  const lidBottom = top + upper * h;
  return {
    d: pillPath(cx, cy, w, h),
    lower: { cx: Number(n(cx)), cy: Number(n(cy + h / 2 + LOWER_LID_RADIUS - lower * h)) },
    upper: `M${n(cx - 6.5)} ${n(top - 1.5)}L${n(cx + 6.5)} ${n(top - 1.5)}L${n(cx + 6.5)} ${n(lidBottom)}L${n(cx - 6.5)} ${n(lidBottom)}Z`,
  };
}

export function mascotFace({ outline = 'round', eyes = 'open', look = [0, 0] }) {
  const expression = EXPRESSIONS[eyes];
  return {
    body: outlinePath(OUTLINES[outline]),
    eyes: [eye(-1, expression.left ?? expression, look), eye(1, expression.right ?? expression, look)],
  };
}
