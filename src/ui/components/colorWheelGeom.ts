/**
 * 拾色器内接三角的几何：屏幕坐标 ↔ (S, V)。
 *
 * 原来这套换算散在组件里，还绕了一圈「把屏幕点转回 hue=0 的基准姿态」——
 * 一旦色相在拖动过程中被 hex 反推带着抖，三角就整体旋转、指针跟不上手。
 * 抽成纯函数之后：
 *   · 一律在**当前色相的屏幕坐标**里算重心坐标，不转来转去；
 *   · pointToSV / svToPoint 互为逆运算（有单测兜底），拖哪儿就在哪儿；
 *   · 组件只管画图和接事件，几何 bug 可以在测试里复现。
 *
 * 坐标约定：原点在左上、y 向下（和 DOM 一致），角度按数学习惯逆时针。
 */

export interface Pt {
  x: number;
  y: number;
}

const D2R = Math.PI / 180;

export interface WheelGeom {
  size: number;
  /** 圆心 */
  c: number;
  rOuter: number;
  rInner: number;
  ringW: number;
  /** 三角三个顶点（屏幕坐标）：白、黑、当前色相 */
  white: Pt;
  black: Pt;
  hue: Pt;
}

function dir(c: number, deg: number, r: number): Pt {
  return { x: c + Math.cos(deg * D2R) * r, y: c - Math.sin(deg * D2R) * r };
}

/** 按尺寸与色相算出环、三角的几何量。`even` = 三角取等边（三顶点同半径）。 */
export function wheelGeom(size: number, hueDeg: number, even = false): WheelGeom {
  const c = size / 2;
  const rOuter = size / 2 - 2;
  const ringW = Math.max(16, size * 0.088);
  const rInner = rOuter - ringW;
  const rHue = rInner * (even ? 0.96 : 0.97);
  const rWhite = rInner * (even ? 0.96 : 0.88);
  const rBlack = rInner * (even ? 0.96 : 0.93);
  return {
    size,
    c,
    rOuter,
    rInner,
    ringW,
    white: dir(c, hueDeg + 120, rWhite),
    black: dir(c, hueDeg + 240, rBlack),
    hue: dir(c, hueDeg, rHue),
  };
}

/** 重心坐标：p 相对 (a,b,c) 的三个权重，和为 1；任一为负表示落在三角形外。 */
export function barycentric(p: Pt, a: Pt, b: Pt, c: Pt): [number, number, number] {
  const v0 = { x: b.x - a.x, y: b.y - a.y };
  const v1 = { x: c.x - a.x, y: c.y - a.y };
  const v2 = { x: p.x - a.x, y: p.y - a.y };
  const d = v0.x * v1.y - v1.x * v0.y;
  if (Math.abs(d) < 1e-9) return [-1, -1, -1];
  const wb = (v2.x * v1.y - v1.x * v2.y) / d;
  const wc = (v0.x * v2.y - v2.x * v0.y) / d;
  return [1 - wb - wc, wb, wc];
}

/** 点到线段最近点（t 已夹到 0..1）。 */
function nearestOnSegment(p: Pt, a: Pt, b: Pt): { t: number; d: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t =
    len2 > 1e-9
      ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2))
      : 0;
  return { t, d: Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t)) };
}

/**
 * 屏幕点 → (S, V)。
 *
 * 三角外的点（手指滑出去、或者落在三角与环之间的空档）投影到最近的一条边，
 * 于是拖出边界时颜色停在边上，不会跳回环里、也不会突然变黑。
 */
export function pointToSV(g: WheelGeom, p: Pt): { s: number; v: number } {
  let [w, k, h] = barycentric(p, g.white, g.black, g.hue);
  if (w < 0 || k < 0 || h < 0) {
    const edges: Array<[Pt, Pt, (t: number) => [number, number, number]]> = [
      [g.white, g.black, (t) => [1 - t, t, 0]],
      [g.black, g.hue, (t) => [0, 1 - t, t]],
      [g.hue, g.white, (t) => [t, 0, 1 - t]],
    ];
    let best: { d: number; w: number; k: number; h: number } | null = null;
    for (const [a, b, weights] of edges) {
      const near = nearestOnSegment(p, a, b);
      if (best && near.d >= best.d) continue;
      const [wi, ki, hi] = weights(near.t);
      best = { d: near.d, w: wi, k: ki, h: hi };
    }
    if (best) {
      w = best.w;
      k = best.k;
      h = best.h;
    } else {
      return { s: 0, v: 0 };
    }
  }
  const sum = w + k + h || 1;
  const ww = Math.max(0, w) / sum;
  const hh = Math.max(0, h) / sum;
  const v = Math.min(1, ww + hh);
  return { s: ww + hh > 1e-6 ? Math.min(1, hh / (ww + hh)) : 0, v };
}

/**
 * (S, V) → 屏幕点（pointToSV 的逆运算，也跟着当前色相转）。
 *
 * 白角 = (S0, V1)、黑角 = (V0)、色相角 = (S1, V1)：
 *   w = V·(1−S)，h = V·S，k = 1−V
 */
export function svToPoint(g: WheelGeom, s: number, v: number): Pt {
  const ss = Math.min(1, Math.max(0, s));
  const vv = Math.min(1, Math.max(0, v));
  const w = vv * (1 - ss);
  const h = vv * ss;
  const k = 1 - vv;
  const sum = w + h + k || 1;
  return {
    x: (w * g.white.x + k * g.black.x + h * g.hue.x) / sum,
    y: (w * g.white.y + k * g.black.y + h * g.hue.y) / sum,
  };
}

/** 命中区：环带 / 三角（含三角与环之间的空档）/ 圆外。 */
export function hitZone(g: WheelGeom, p: Pt): "ring" | "tri" | null {
  const r = Math.hypot(p.x - g.c, p.y - g.c);
  if (r <= g.rInner) return "tri";
  if (r <= g.rOuter + 1) return "ring";
  return null;
}

/** 屏幕点 → 色相角度（0–360，逆时针从 3 点钟方向起算）。 */
export function pointToHue(g: WheelGeom, p: Pt): number {
  return ((Math.atan2(-(p.y - g.c), p.x - g.c) / D2R) + 360) % 360;
}
