/**
 * Camera Raw 细节 / 效果面板的像素内核。
 *
 * 这里实现的是截图里真实存在的控件：锐化数量/半径/细节/蒙版、
 * 减少杂色的明亮度与颜色分支、胶片颗粒数量/大小/粗糙度。
 * 都是纯函数、确定性的，不依赖 DOM 或随机数状态。
 */
import type { RgbaBuffer } from "../filters/kernels";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0) return Float32Array.from(src);
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += src[y * w + clamp(k, 0, w - 1)];
    const inv = 1 / (2 * r + 1);
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum * inv;
      sum -= src[y * w + clamp(x - r, 0, w - 1)];
      sum += src[y * w + clamp(x + r + 1, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += tmp[clamp(k, 0, h - 1) * w + x];
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum * inv;
      sum -= tmp[clamp(y - r, 0, h - 1) * w + x];
      sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x];
    }
  }
  return out;
}

export interface SharpenOptions {
  /** 数量 0..500。 */
  amount: number;
  /** 半径 0.5..5 像素。 */
  radius?: number;
  /** 细节 0..100，越高越保留高频纹理。 */
  detail?: number;
  /** 蒙版 0..100，越高越只锐化强边缘。 */
  masking?: number;
}

/** 不锐化蒙版：蒙版值由局部梯度与低频差共同决定。 */
export function sharpenDetail(img: RgbaBuffer, opts: SharpenOptions): void {
  const amount = clamp(opts.amount, 0, 500) / 100;
  if (amount <= 0) return;
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const detail = clamp(opts.detail ?? 30, 0, 100) / 100;
  const masking = clamp(opts.masking ?? 0, 0, 100) / 100;
  const radius = clamp(opts.radius ?? 1, 0.5, 5);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  }
  const blur = boxBlur(lum, w, h, Math.max(1, Math.round(radius)));
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (d[i * 4 + 3] === 0) continue;
      const diff = lum[i] - blur[i];
      if (Math.abs(diff) < 1e-5) continue;
      let edge = 0;
      if (masking > 0) {
        const xl = Math.max(0, x - 1);
        const xr = Math.min(w - 1, x + 1);
        const yt = Math.max(0, y - 1);
        const yb = Math.min(h - 1, y + 1);
        edge = Math.abs(lum[y * w + xr] - lum[y * w + xl]) + Math.abs(lum[yb * w + x] - lum[yt * w + x]);
        edge = clamp01(edge * 2.5);
      }
      const keep = 1 - masking * edge;
      const gain = amount * (0.5 + detail * 0.7) * keep;
      for (let c = 0; c < 3; c += 1) {
        d[i * 4 + c] = Math.round(clamp(d[i * 4 + c] + diff * gain * 255, 0, 255));
      }
    }
  }
}

export interface NoiseOptions {
  /** 明亮度杂色减少 0..100。 */
  luminance?: number;
  /** 明亮度细节 0..100。 */
  luminanceDetail?: number;
  /** 颜色杂色减少 0..100。 */
  color?: number;
  /** 颜色细节 0..100。 */
  colorDetail?: number;
  /** 平滑度 0..100。 */
  smoothness?: number;
}

function hash2(x: number, y: number): number {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = (v ^ (v >>> 13)) * 1274126177;
  return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
}

/** 亮度保边缘的均值降噪 + 色度低通，细节值越高保留越多边缘。 */
export function reduceNoise(img: RgbaBuffer, opts: NoiseOptions): void {
  const lumAmt = clamp(opts.luminance ?? 0, 0, 100) / 100;
  const colAmt = clamp(opts.color ?? 0, 0, 100) / 100;
  if (lumAmt <= 0 && colAmt <= 0) return;
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const lDetail = clamp(opts.luminanceDetail ?? 50, 0, 100) / 100;
  const cDetail = clamp(opts.colorDetail ?? 50, 0, 100) / 100;
  const smooth = clamp(opts.smoothness ?? 50, 0, 100) / 100;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  }
  const lAvg = boxBlur(lum, w, h, 1);
  const rr = new Float32Array(n);
  const gg = new Float32Array(n);
  const bb = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    rr[i] = d[i * 4] / 255;
    gg[i] = d[i * 4 + 1] / 255;
    bb[i] = d[i * 4 + 2] / 255;
  }
  const rAvg = boxBlur(rr, w, h, 1);
  const gAvg = boxBlur(gg, w, h, 1);
  const bAvg = boxBlur(bb, w, h, 1);
  const lThreshold = 0.02 + (1 - lDetail) * 0.16;
  const cThreshold = 0.01 + (1 - cDetail) * 0.12;
  for (let i = 0; i < n; i += 1) {
    if (d[i * 4 + 3] === 0) continue;
    const r = d[i * 4] / 255;
    const g = d[i * 4 + 1] / 255;
    const b = d[i * 4 + 2] / 255;
    let nr = r;
    let ng = g;
    let nb = b;
    if (lumAmt > 0) {
      const diff = lum[i] - lAvg[i];
      const keep = clamp01((Math.abs(diff) - lThreshold) / 0.12);
      const k = lumAmt * (1 - keep) * 0.9;
      const target = lAvg[i] + diff * keep;
      nr += (target - lum[i]) * k;
      ng += (target - lum[i]) * k;
      nb += (target - lum[i]) * k;
    }
    if (colAmt > 0) {
      const cr = r - lum[i];
      const cg = g - lum[i];
      const cb = b - lum[i];
      const ar = rAvg[i] - lAvg[i];
      const ag = gAvg[i] - lAvg[i];
      const ab = bAvg[i] - lAvg[i];
      const change = Math.hypot(cr - ar, cg - ag, cb - ab);
      const keep = clamp01((change - cThreshold) / 0.15) * (1 - smooth * 0.5);
      const k = colAmt * (1 - keep);
      nr += (ar - cr) * k;
      ng += (ag - cg) * k;
      nb += (ab - cb) * k;
    }
    d[i * 4] = Math.round(clamp01(nr) * 255);
    d[i * 4 + 1] = Math.round(clamp01(ng) * 255);
    d[i * 4 + 2] = Math.round(clamp01(nb) * 255);
  }
}

export interface GrainOptions {
  /** 数量 0..100。 */
  amount: number;
  /** 粒子大小 0..100。 */
  size?: number;
  /** 粗糙度 0..100，越高越不均匀。 */
  roughness?: number;
}

/** 确定性胶片颗粒：块大小来自 size，粗糙度叠加低频幅度调制。 */
export function applyGrain(img: RgbaBuffer, opts: GrainOptions): void {
  const amount = clamp(opts.amount, 0, 100) / 100;
  if (amount <= 0) return;
  const { width: w, height: h, data: d } = img;
  const size = clamp(opts.size ?? 25, 0, 100);
  const rough = clamp(opts.roughness ?? 50, 0, 100) / 100;
  const cell = 1 + Math.floor(size / 30);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (d[i + 3] === 0) continue;
      const bx = Math.floor(x / cell);
      const by = Math.floor(y / cell);
      const fine = hash2(bx, by) - 0.5;
      const coarse = hash2(Math.floor(bx / 8), Math.floor(by / 8)) - 0.5;
      const amp = 1 + coarse * rough * 1.5;
      const noise = (fine * (1 - rough * 0.4) + coarse * rough * 0.8) * amp * amount * 70;
      for (let c = 0; c < 3; c += 1) d[i + c] = Math.round(clamp(d[i + c] + noise, 0, 255));
    }
  }
}
