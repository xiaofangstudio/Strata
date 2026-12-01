/**
 * 渐变映射的采样内核：预设、仿色、方法。
 *
 * PS 渐变映射把每个像素的灰度映射到渐变色带上；「仿色」用有序抖动打散
 * 8 位量化带来的色带，「方法」决定用哪个明度模型取灰度：
 *   0 感知（Rec.709 线性视觉）、1 线性光（sRGB 反伽马后加权）、2 最强色彩（取最大通道）。
 */

import { hexToRgb01 } from "../engine/filters";

export interface GradientStopLike {
  at: number;
  color: string;
}

/** 渐变映射预设，色标串与 PS 常见预设对应。 */
export interface GradientPreset {
  id: string;
  label: string;
  stops: GradientStopLike[];
}

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: "gray", label: "灰度",
    stops: [{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }],
  },
  {
    id: "sepia", label: "棕褐",
    stops: [{ at: 0, color: "#1a0e00" }, { at: 0.5, color: "#a8703c" }, { at: 1, color: "#fff0d0" }],
  },
  {
    id: "steel", label: "钢蓝",
    stops: [{ at: 0, color: "#0a1424" }, { at: 0.5, color: "#4a7fa8" }, { at: 1, color: "#eaf4ff" }],
  },
  {
    id: "infrared", label: "红外",
    stops: [{ at: 0, color: "#1b0038" }, { at: 0.5, color: "#d0337a" }, { at: 1, color: "#fff3b0" }],
  },
  {
    id: "copper", label: "紫铜",
    stops: [{ at: 0, color: "#1c0a06" }, { at: 0.5, color: "#b45c2e" }, { at: 1, color: "#ffe6c0" }],
  },
  {
    id: "neon", label: "霓虹",
    stops: [{ at: 0, color: "#050014" }, { at: 0.45, color: "#7b2ff7" }, { at: 0.75, color: "#00d4ff" }, { at: 1, color: "#feffb0" }],
  },
  {
    id: "green", label: "青绿",
    stops: [{ at: 0, color: "#001a12" }, { at: 0.5, color: "#2e9e78" }, { at: 1, color: "#eaffef" }],
  },
  {
    id: "bwcontrast", label: "高对比黑白",
    stops: [{ at: 0, color: "#000000" }, { at: 0.45, color: "#1a1a1a" }, { at: 0.55, color: "#e6e6e6" }, { at: 1, color: "#ffffff" }],
  },
];

export function gradientPreset(id: string): GradientPreset {
  return GRADIENT_PRESETS.find((p) => p.id === id) ?? GRADIENT_PRESETS[0];
}

/** 复制色标（避免预设表被编辑器就地改脏）。 */
export function cloneStops(stops: readonly GradientStopLike[]): GradientStopLike[] {
  return stops.map((s) => ({ ...s }));
}

/** 按位置在渐变上取色（相邻色标之间线性插值）。 */
export function sampleGradient(
  stops: readonly GradientStopLike[],
  x: number,
): [number, number, number] {
  const n = stops.length;
  const t = Math.max(0, Math.min(1, x));
  if (n === 0) return [t, t, t];
  if (n === 1) return hexToRgb01(stops[0].color);
  const sorted = stops;
  if (t <= sorted[0].at) return hexToRgb01(sorted[0].color);
  if (t >= sorted[n - 1].at) return hexToRgb01(sorted[n - 1].color);
  let k = 0;
  while (k < n - 2 && t > sorted[k + 1].at) k += 1;
  const a = sorted[k];
  const b = sorted[k + 1];
  const u = (t - a.at) / Math.max(1e-6, b.at - a.at);
  const ca = hexToRgb01(a.color);
  const cb = hexToRgb01(b.color);
  return [
    ca[0] + (cb[0] - ca[0]) * u,
    ca[1] + (cb[1] - ca[1]) * u,
    ca[2] + (cb[2] - ca[2]) * u,
  ];
}

const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** 按 method 取灰度 0–1。 */
export function gradientLuma(r: number, g: number, b: number, method: number): number {
  if (method === 1) {
    return Math.max(0, Math.min(1,
      0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b),
    ));
  }
  if (method === 2) return Math.max(r, g, b);
  return Math.max(0, Math.min(1, 0.2126 * r + 0.7152 * g + 0.0722 * b));
}

/**
 * 4×4 Bayer 有序抖动矩阵，归一化到 [-0.5, 0.5]。
 * 8 位量化步长是 1/255，抖动幅度正是这个量级。
 */
const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];
/** 抖动幅度：一个 8 位量化步长，居中于 0，才能跨过 round 边界打散色带。 */
export const BAYER_OFFSET = 1 / 255;

export function bayerOffset(x: number, y: number): number {
  // BAYER4 取值 0..15，归一化到 [-0.5, 0.5]，再乘一个量化步长
  return (BAYER4[((y & 3) << 2) | (x & 3)] / 15 - 0.5) * (2 / 255);
}

/** 对一张 ImageData 做渐变映射（含仿色 / 方法）。原地修改 data。 */
export function applyGradientMap(
  img: ImageData,
  stops: readonly GradientStopLike[],
  method: number,
  dither: boolean,
): void {
  const d = img.data;
  const w = img.width;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const px = (i / 4) % w;
    const py = Math.floor(i / 4 / w);
    let l = gradientLuma(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, method);
    if (dither) l = Math.max(0, Math.min(1, l + bayerOffset(px, py)));
    const out = sampleGradient(stops, l);
    d[i] = Math.round(out[0] * 255);
    d[i + 1] = Math.round(out[1] * 255);
    d[i + 2] = Math.round(out[2] * 255);
  }
}
