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
 * 杂色渐变的确定性取样位置扰动。
 * PS「杂色」渐变沿轴把取样位置打乱成颗粒，「平滑度」越高颗粒越细密、过渡越柔和。
 * 用整数哈希保证纯函数（同输入同输出），渲染与测试共用；不依赖随机数避免帧间闪烁。
 */
export function gradientNoiseAt(
  px: number,
  py: number,
  at: number,
  smooth: number,
): number {
  const s = Math.max(0, Math.min(100, Number.isFinite(smooth) ? smooth : 100)) / 100;
  // 平滑度低 → 粗颗粒（低频），高 → 细颗粒（高频）。颗粒尺寸 16 → 1 像素。
  const grain = Math.max(1, Math.round(16 - s * 15));
  const gx = Math.floor(px / grain);
  const gy = Math.floor(py / grain);
  // 32 位整数哈希（xorshift 风格），输出 [-0.5, 0.5]
  let h = (gx * 374761393 + gy * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  const jitter = ((h >>> 0) / 4294967295 - 0.5);
  // 平滑度越高扰动幅度越小（过渡更柔和）；低平滑度扰动更大更颗粒
  const amp = 0.5 - s * 0.35;
  return clamp01(at + jitter * amp);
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

/** PS 渐变叠加「样式」：0 线性 1 径向 2 角度 3 对称 4 菱形。 */
export const STYLE_GRADIENT_SHAPES = ["linear", "radial", "angle", "reflected", "diamond"] as const;
export type StyleGradientShape = (typeof STYLE_GRADIENT_SHAPES)[number];

/**
 * 按渐变样式把归一化坐标 (u,v)∈[0,1] 映射到色标取样位置 t∈[0,1]。
 * 与渲染 / 测试共用同一口径；线性沿用起止点投影，其余四种是各自的解析式。
 */
export function gradientShapeT(
  shape: string | number | undefined,
  angleDeg: number,
  u: number,
  v: number,
  scale = 100,
): number {
  const sh = typeof shape === "number"
    ? (STYLE_GRADIENT_SHAPES[Math.max(0, Math.min(4, Math.round(shape)))] ?? "linear")
    : (STYLE_GRADIENT_SHAPES.includes(shape as StyleGradientShape) ? (shape as StyleGradientShape) : "linear");
  const sc = Number.isFinite(scale) && scale > 0 ? scale / 100 : 1;
  const rad = ((Number.isFinite(angleDeg) ? angleDeg : 0) * Math.PI) / 180;
  const dx = u - 0.5;
  const dy = v - 0.5;
  // 线性：沿角度方向的投影，0.5 为中心
  const linear = 0.5 + (dx * Math.cos(rad) + dy * Math.sin(rad)) / sc;
  let t: number;
  switch (sh) {
    case "radial": {
      // 径向：到中心的归一化距离（除以缩放）
      t = Math.hypot(dx, dy) * 2 / sc;
      break;
    }
    case "angle": {
      // 角度：绕中心的角度扇区，0° 起于角度方向
      const a = Math.atan2(dy, dx) - rad;
      t = ((a / (2 * Math.PI)) % 1 + 1) % 1;
      break;
    }
    case "reflected": {
      // 对称：线性距离取镜像三角波，颜色从中心向两侧对称重复
      const d = Math.abs((linear - 0.5) * 2);
      t = 1 - Math.abs((d % 2) - 1);
      break;
    }
    case "diamond": {
      // 菱形：曼哈顿距离，随角度旋转
      const rx = dx * Math.cos(rad) + dy * Math.sin(rad);
      const ry = -dx * Math.sin(rad) + dy * Math.cos(rad);
      t = (Math.abs(rx) + Math.abs(ry)) * 2 / sc;
      break;
    }
    default:
      t = linear;
  }
  return clamp01(t);
}
