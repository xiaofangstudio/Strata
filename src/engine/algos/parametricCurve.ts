/**
 * Camera Raw 参数曲线（Parametric Curve）的像素内核。
 *
 * 截图里的四个区域滑杆（高光 / 亮调 / 暗调 / 阴影）各自只作用于自己的
 * 亮度带，三个分隔线滑杆控制带的边界；Refine Saturation 在曲线之后作用。
 * 全部参数取默认值时逐像素恒等。
 */
import type { RgbaBuffer } from "../filters/kernels";

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function smoothstep(a: number, b: number, x: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export interface ParametricCurveOptions {
  highlights: number;
  lights: number;
  darks: number;
  shadows: number;
  /** 三个区域分隔线，0..100。 */
  split1: number;
  split2: number;
  split3: number;
  /** 100 = 不改饱和度。 */
  refineSaturation: number;
  /** 3 = RGB 复合，0/1/2 = 红/绿/蓝。 */
  channel?: number;
}

/** 生成 256 级亮度 LUT；四个区域权重之和恒为 1。 */
export function parametricCurveLut(opt: ParametricCurveOptions): Float32Array {
  const sp = [
    clamp(opt.split1, 5, 95) / 100,
    clamp(opt.split2, 5, 95) / 100,
    clamp(opt.split3, 5, 95) / 100,
  ];
  const s1 = Math.min(sp[0], sp[1] - 0.05);
  const s2 = Math.min(Math.max(sp[1], s1 + 0.05), sp[2] - 0.05);
  const s3 = Math.max(sp[2], s2 + 0.05);
  const amounts = [opt.shadows, opt.darks, opt.lights, opt.highlights];
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const x = i / 255;
    const a = 1 - smoothstep(0, s1, x);
    const b = smoothstep(0, s1, x) * (1 - smoothstep(s1, s2, x));
    const c = smoothstep(s1, s2, x) * (1 - smoothstep(s2, s3, x));
    const d = smoothstep(s2, s3, x);
    const delta =
      (a * amounts[0] + b * amounts[1] + c * amounts[2] + d * amounts[3]) / 100 * 0.42;
    lut[i] = clamp01(x + delta);
  }
  return lut;
}

/** 就地应用参数曲线与 Refine Saturation。 */
export function applyParametricCurve(img: RgbaBuffer, opt: ParametricCurveOptions): void {
  const neutral =
    opt.highlights === 0 && opt.lights === 0 && opt.darks === 0 && opt.shadows === 0 &&
    opt.refineSaturation === 100;
  if (neutral) return;
  const lut = parametricCurveLut(opt);
  const sat = clamp(opt.refineSaturation, 0, 300) / 100;
  const channel = clamp(Math.round(opt.channel ?? 3), 0, 3);
  const { data: d, width: w, height: h } = img;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0) continue;
      const before = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
      let r = channel === 3 ? lut[d[i]] : channel === 0 ? lut[d[i]] : before[0];
      let g = channel === 3 ? lut[d[i + 1]] : channel === 1 ? lut[d[i + 1]] : before[1];
      let b = channel === 3 ? lut[d[i + 2]] : channel === 2 ? lut[d[i + 2]] : before[2];
      if (sat !== 1) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = clamp01(l + (r - l) * sat);
        g = clamp01(l + (g - l) * sat);
        b = clamp01(l + (b - l) * sat);
      }
      d[i] = Math.round(r * 255);
      d[i + 1] = Math.round(g * 255);
      d[i + 2] = Math.round(b * 255);
    }
  }
}
