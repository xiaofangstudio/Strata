/**
 * 图层样式「等高线」（PS Contour）的真实现。
 *
 * 等高线把效果的透明度剖面按一条曲线重新映射：投影的影子边缘、
 * 外发光的衰减、内阴影的过渡都跟着曲线变形 —— 不是摆设下拉框。
 * 预设曲线覆盖 PS 常用的线性 / 锥形 / 半圆 / 环形 / 台阶五档，
 * 曲线在 64 级 LUT 上采样后应用到 alpha 通道。
 */

export interface ContourPreset {
  id: string;
  label: string;
}

export const CONTOUR_PRESETS: readonly ContourPreset[] = [
  { id: "linear", label: "线性" },
  { id: "cone", label: "锥形" },
  { id: "halfround", label: "半圆" },
  { id: "rolled", label: "环形" },
  { id: "steps", label: "台阶" },
];

/** 单条曲线：输入 0–1（效果剖面），输出 0–1（重映射后的不透明度）。 */
function curve(id: string): (t: number) => number {
  switch (id) {
    case "cone":
      // 从轮廓向外快速衰减（PS 锥形等高线的近似）
      return (t) => Math.pow(1 - t, 1.6);
    case "halfround":
      // 半正弦：中部隆起，两端压平
      return (t) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
    case "rolled":
      // 环形：两个波峰，中间凹回去（做一圈圈光晕感）
      return (t) => 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
    case "steps":
      // 台阶：分段硬过渡
      return (t) => Math.floor(Math.min(0.999, Math.max(0, t)) * 4) / 3;
    case "linear":
    default:
      return (t) => t;
  }
}

/** 64 级 LUT，够平滑也够快。 */
const LUT_N = 64;
const lutCache = new Map<string, Float32Array>();

function lutOf(id: string): Float32Array {
  let lut = lutCache.get(id);
  if (!lut) {
    const f = curve(id);
    lut = new Float32Array(LUT_N + 1);
    for (let i = 0; i <= LUT_N; i += 1) lut[i] = f(i / LUT_N);
    lutCache.set(id, lut);
  }
  return lut;
}

/** 自定等高线的一个控制点（x/y 都是 0–1，按 x 升序）。 */
export interface ContourPoint {
  x: number;
  y: number;
}

/** 自定等高线：按 x 升序的折线插值，越界夹取到端点。 */
export function contourMapPoints(t: number, pts: readonly ContourPoint[] | undefined): number {
  if (!pts || pts.length < 2) return t;
  const list = [...pts].sort((a, b) => a.x - b.x);
  const v = Math.min(1, Math.max(0, t));
  if (v <= list[0].x) return Math.min(1, Math.max(0, list[0].y));
  if (v >= list[list.length - 1].x) return Math.min(1, Math.max(0, list[list.length - 1].y));
  for (let i = 0; i < list.length - 1; i += 1) {
    const lo = list[i];
    const hi = list[i + 1];
    if (v >= lo.x && v <= hi.x) {
      const span = hi.x - lo.x;
      const f = span <= 0 ? 0 : (v - lo.x) / span;
      return Math.min(1, Math.max(0, lo.y + (hi.y - lo.y) * f));
    }
  }
  return v;
}

/** 查曲线：预设或自定点都走这里；未知输入按线性。 */
export function contourMapEx(
  t: number,
  preset: string | undefined,
  pts?: readonly ContourPoint[] | undefined,
): number {
  if (preset === "user") return contourMapPoints(t, pts);
  return contourMap(t, preset);
}

/** 查曲线：t ∈ [0,1] → 重映射后的不透明度。未知预设按线性。 */
export function contourMap(t: number, preset: string | undefined): number {
  if (!preset || preset === "linear") return t;
  const lut = lutOf(preset);
  const clamped = Math.min(1, Math.max(0, t));
  const x = clamped * LUT_N;
  const i = Math.floor(x);
  const frac = x - i;
  const a = lut[i];
  const b = lut[Math.min(LUT_N, i + 1)];
  return a + (b - a) * frac;
}

/** 是否真的改变了剖面（线性不算，UI 可以据此隐藏或标灰）。 */
export function isContourActive(preset: string | undefined): boolean {
  return Boolean(preset) && preset !== "linear";
}

/**
 * 把等高线应用到一个效果缓冲的 alpha 通道上（就地改）。
 * 输入是「模糊 / 偏移之前」的剖面图；投影这类带偏移的效果
 * 应该在偏移前调用，让曲线跟着轮廓而不是跟着屏幕位置。
 */
export function applyContour(
  cv: HTMLCanvasElement,
  preset: string | undefined,
  range = 100,
  invert = false,
  pts?: readonly ContourPoint[],
): void {
  if (!isContourActive(preset)) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, cv.width, cv.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) continue;
    const t = Math.max(0, Math.min(1, 0.5 + ((a / 255 - 0.5) * 100) / Math.max(1, range)));
    const mapped = contourMapEx(t, preset, pts);
    d[i + 3] = Math.round((invert ? 1 - mapped : mapped) * 255);
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * 杂色（PS 投影 / 内阴影的「杂色」滑杆）：把效果透明度抖成颗粒。
 * 语义是 dither —— 噪声越大，半透明区越碎；0 = 完全平滑。
 * 在模糊 / 偏移之后、合成之前调用。
 */
export function applyNoise(cv: HTMLCanvasElement, amount: number | undefined): void {
  const n = Math.max(0, Math.min(100, amount ?? 0)) / 100;
  if (n <= 0.001) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, cv.width, cv.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) continue;
    const r = Math.random();
    // 抖动：alpha 与随机值比较，保留量 = a/255；噪声越大颗粒越粗
    d[i + 3] = r < a / 255 ? Math.round(255 * (1 - n * (1 - a / 255))) : Math.round(255 * n * (a / 255));
  }
  ctx.putImageData(img, 0, 0);
}
