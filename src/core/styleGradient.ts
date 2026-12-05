/**
 * 图层样式「渐变叠加 / 内发光渐变」用的多色标渐变。
 *
 * 与渐变映射共用色标概念，但这里每个色标还带**不透明度**（PS 渐变编辑器有
 * 上下两条标尺，这里合并成一条：色标同时存颜色与 alpha，能表达同样的结果）。
 * 纯函数，Node 侧可直接测，渲染与编辑器共用同一套取色逻辑。
 */

export interface StyleGradientStop {
  /** 位置 0–1 */
  at: number;
  /** #rrggbb */
  color: string;
  /** 不透明度 0–100 */
  alpha: number;
}

/** PS 默认「前景色到透明」的等价色标：白→黑透明。 */
export const DEFAULT_STYLE_GRADIENT: readonly StyleGradientStop[] = [
  { at: 0, color: "#ffffff", alpha: 100 },
  { at: 1, color: "#000000", alpha: 0 },
];

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** 排序并夹取到 [0,1]，至少保留两个端点色标。 */
export function normalizeStyleStops(stops: readonly StyleGradientStop[] | undefined): StyleGradientStop[] {
  const list = (stops ?? []).filter((s) => s && typeof s.at === "number" && typeof s.color === "string");
  if (list.length < 2) return DEFAULT_STYLE_GRADIENT.map((s) => ({ ...s }));
  return list
    .map((s) => ({ at: clamp01(s.at), color: s.color, alpha: Math.max(0, Math.min(100, s.alpha ?? 100)) }))
    .sort((a, b) => a.at - b.at);
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 在线性色标间插值，返回 0–255 的 RGBA。 */
export function sampleStyleGradient(
  stops: readonly StyleGradientStop[],
  at: number,
): [number, number, number, number] {
  const list = normalizeStyleStops(stops);
  const t = clamp01(at);
  let lo = list[0];
  let hi = list[list.length - 1];
  for (let i = 0; i < list.length - 1; i += 1) {
    if (t >= list[i].at && t <= list[i + 1].at) {
      lo = list[i];
      hi = list[i + 1];
      break;
    }
  }
  const span = hi.at - lo.at;
  const f = span <= 0 ? 0 : (t - lo.at) / span;
  const a = hexToRgb(lo.color);
  const b = hexToRgb(hi.color);
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
    Math.round((lo.alpha + (hi.alpha - lo.alpha) * f) * 2.55),
  ];
}

/** 单个色标转 CSS 颜色（不经过 normalize，用于 addColorStop）。 */
export function styleStopCss(stop: StyleGradientStop): string {
  const [r, g, b] = hexToRgb(stop.color);
  const a = Math.max(0, Math.min(100, stop.alpha ?? 100)) / 100;
  return `rgba(${r},${g},${b},${a.toFixed(4)})`;
}

/** 供 CanvasGradient.addColorStop 用的 CSS 颜色。 */
export function styleGradientCss(stops: readonly StyleGradientStop[], at: number): string {
  const [r, g, b, a] = sampleStyleGradient(stops, at);
  return `rgba(${r},${g},${b},${(a / 255).toFixed(4)})`;
}

/**
 * 渐变起止点：角度 0° = 向左→右，90° = 向上→下（画布坐标）。
 * scale=100 时覆盖矩形对角线；小于 100 时收窄，大于 100 时拉长。
 */
export function styleGradientEnds(
  angleDeg: number,
  x: number,
  y: number,
  w: number,
  h: number,
  scale = 100,
): { x0: number; y0: number; x1: number; y1: number } {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rad = ((Number.isFinite(angleDeg) ? angleDeg : 0) * Math.PI) / 180;
  const r = (Math.hypot(w, h) / 2) * Math.max(0.01, scale / 100);
  const dx = Math.cos(rad) * r;
  const dy = Math.sin(rad) * r;
  return { x0: cx - dx, y0: cy - dy, x1: cx + dx, y1: cy + dy };
}
