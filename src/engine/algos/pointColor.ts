/**
 * Camera Raw 点颜色（Point Color）像素内核。
 *
 * 从图像取样任意颜色，最多 8 个样本；每个样本有独立的色相 / 饱和度 /
 * 明亮度 / 变量 / 范围。范围按色相、饱和度、明亮度三个维度共同决定，
 * 变量负值把范围内颜色向样本拉齐，正值放大它们原本的差异。
 */
import type { RgbaBuffer } from "../filters/kernels";
import { hslToRgb, rgbToHsl } from "../splitToning";

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smoothstep = (a: number, b: number, x: number): number => {
  if (b <= a) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export interface PointColorSample {
  /** 取样时的 RGB（0–255）。 */
  rgb: [number, number, number];
  /** 色相偏移，度。 */
  hue: number;
  /** 饱和度偏移，-100..100。 */
  saturation: number;
  /** 明亮度偏移，-100..100。 */
  luminance: number;
  /** 变量，-100..100；负向样本靠拢，正方向外放大。 */
  variance: number;
  /** 影响范围 0..100。 */
  range: number;
  visible: boolean;
}

export function newPointColorSample(rgb: [number, number, number]): PointColorSample {
  return { rgb, hue: 0, saturation: 0, luminance: 0, variance: 0, range: 50, visible: true };
}

/**
 * 点颜色色域窗格（横轴色相、纵轴饱和度）的归一化落点 → 样本参数。
 * 抽出纯函数是为了让「拖动跟手」的映射能被单测钉死，UI 只负责取矩形。
 */
export function pointColorFromField(nx: number, ny: number): { hue: number; saturation: number } {
  const x = clamp01(nx);
  const y = clamp01(ny);
  return {
    hue: Math.round((x - 0.5) * 360),
    saturation: Math.round((1 - y) * 100),
  };
}

/** 点颜色明亮度竖条（上 +100 / 下 -100）的归一化落点 → 样本参数。 */
export function pointColorFromLumBar(ny: number): { luminance: number } {
  return { luminance: Math.round(100 - clamp01(ny) * 200) };
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
}

/** 单个样本对某个 HSL 像素的作用权重 0..1。 */
export function pointColorWeight(
  h: number,
  s: number,
  l: number,
  sample: PointColorSample,
): number {
  const target = rgbToHsl(sample.rgb[0] / 255, sample.rgb[1] / 255, sample.rgb[2] / 255);
  const r = clamp(sample.range, 0, 100) / 100;
  const hueTol = 0.02 + r * 0.28;
  const satTol = 0.05 + r * 0.55;
  const lumTol = 0.05 + r * 0.55;
  const wh = 1 - smoothstep(hueTol * 0.35, hueTol, hueDistance(h, target.h));
  const ws = 1 - smoothstep(satTol * 0.35, satTol, Math.abs(s - target.s));
  const wl = 1 - smoothstep(lumTol * 0.35, lumTol, Math.abs(l - target.l));
  return clamp01(wh * ws * wl);
}

/** 范围叠加可视化：受影响区域为白色 alpha 面，可直接染色画到预览上。 */
export function pointColorMaskAlpha(
  w: number,
  h: number,
  buf: Pick<RgbaBuffer, "data">,
  sample: PointColorSample,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const target = rgbToHsl(sample.rgb[0] / 255, sample.rgb[1] / 255, sample.rgb[2] / 255);
  const r = clamp(sample.range, 0, 100) / 100;
  const hueTol = 0.02 + r * 0.28;
  const satTol = 0.05 + r * 0.55;
  const lumTol = 0.05 + r * 0.55;
  for (let i = 0; i < w * h; i += 1) {
    if (buf.data[i * 4 + 3] === 0) continue;
    const { h: ph, s: ps, l: pl } = rgbToHsl(
      buf.data[i * 4] / 255,
      buf.data[i * 4 + 1] / 255,
      buf.data[i * 4 + 2] / 255,
    );
    const wh = 1 - smoothstep(hueTol * 0.35, hueTol, hueDistance(ph, target.h));
    const ws = 1 - smoothstep(satTol * 0.35, satTol, Math.abs(ps - target.s));
    const wl = 1 - smoothstep(lumTol * 0.35, lumTol, Math.abs(pl - target.l));
    out[i * 4] = 255;
    out[i * 4 + 1] = 255;
    out[i * 4 + 2] = 255;
    out[i * 4 + 3] = Math.round(clamp01(wh * ws * wl) * 255);
  }
  return out;
}

/** 就地应用所有可见点颜色样本；没有样本或全零时恒等。 */
export function applyPointColors(img: RgbaBuffer, samples: readonly PointColorSample[] | undefined): void {
  const active = (samples ?? []).filter((s) => s.visible);
  if (!active.length) return;
  const { data: d, width: w, height: h } = img;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0) continue;
      let { h: ph, s: ps, l: pl } = rgbToHsl(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
      let changed = false;
      for (const sample of active) {
        const weight = pointColorWeight(ph, ps, pl, sample);
        if (weight <= 1e-4) continue;
        const target = rgbToHsl(sample.rgb[0] / 255, sample.rgb[1] / 255, sample.rgb[2] / 255);
        // 变量：负值向样本靠拢，正值放大原本差异。
        const spread = 1 + clamp(sample.variance, -100, 100) / 100;
        let toward = target.h + (ph - target.h) * spread;
        if (toward < 0) toward += 1;
        if (toward >= 1) toward -= 1;
        const targetS = clamp01(target.s + (ps - target.s) * spread);
        const nextH = (ph + (toward - ph) * weight + (sample.hue / 360) * weight + 1) % 1;
        const nextS = clamp01(ps + (targetS - ps) * weight + (sample.saturation / 100) * weight);
        const nextL = clamp01(pl + (sample.luminance / 100) * weight);
        ph = nextH;
        ps = nextS;
        pl = nextL;
        changed = true;
      }
      if (!changed) continue;
      const [r, g, b] = hslToRgb(ph, ps, pl);
      d[i] = Math.round(clamp01(r) * 255);
      d[i + 1] = Math.round(clamp01(g) * 255);
      d[i + 2] = Math.round(clamp01(b) * 255);
    }
  }
}
