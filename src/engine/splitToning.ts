/**
 * 分离色调（Split Toning / 色调分离）。
 *
 * 电影感调色教程里的核心步骤：给阴影和高光各自指定一个色相与饱和度，
 * 中间调按亮度平滑过渡。这是真正的像素算法 —— 不是把画面整体染一层色。
 *
 * 口径与 PS / Camera Raw 一致：
 *   - 色相 hue：0–360°，0 与 360 等价；
 *   - 饱和度 amount：-100–100，正值 = 把该色调往目标色相推，负值 = 反向；
 *   - 平衡 balance：-100–100，正 = 高光权重大，负 = 阴影权重大；
 *   - 权重按亮度（luma）决定，中心 0.5，两端用 smoothstep 过渡，
 *     保证 0 参数时逐像素恒等（不染一点色）。
 */

export interface SplitToneOptions {
  shadowHue: number;
  shadowAmount: number;
  highlightHue: number;
  highlightAmount: number;
  balance: number;
  /** 中间调色轮（Camera Raw 颜色分级新增）。 */
  midHue?: number;
  midAmount?: number;
  /** 色轮之间的重叠程度 0..100。 */
  blending?: number;
}

export const DEFAULT_SPLIT_TONING: SplitToneOptions = {
  shadowHue: 210,
  shadowAmount: 0,
  highlightHue: 45,
  highlightAmount: 0,
  balance: 0,
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** RGB → HSL，h/s/l 都归一化到 0–1。 */
export function rgbToHsl(
  r: number,
  g: number,
  b: number,
): { h: number; s: number; l: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / delta + 2) / 6;
  else h = ((r - g) / delta + 4) / 6;
  return { h, s, l };
}

/** HSL → RGB（h/s/l 归一化 0–1）。 */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

/** 阴影/高光各自的作用权重；balance 只是把 0.5 的分界点左右挪。 */
export function toneWeights(luma: number, balance: number): { shadow: number; highlight: number } {
  const center = 0.5 - balance * 0.0035; // ±35% 亮度范围，够教程里的冷暖分离
  const t = clamp01((luma - center) * 2 + 0.5);
  // smoothstep：端点导数为 0，避免中间调出现接缝
  const hp = t * t * (3 - 2 * t);
  return { shadow: 1 - hp, highlight: hp };
}

/**
 * 单像素分离色调。
 *
 * 做法：目标色相与当前色相按该区域权重做圆周插值（走最短弧），
 * 饱和度按 amount 增减；亮度保持不变（luma 守恒，不破坏原图明暗）。
 */
export function splitTonePixel(
  r: number,
  g: number,
  b: number,
  opt: SplitToneOptions,
): [number, number, number] {
  const sa = clamp01(Math.abs(opt.shadowAmount) / 100);
  const ha = clamp01(Math.abs(opt.highlightAmount) / 100);
  const ma = clamp01(Math.abs(opt.midAmount ?? 0) / 100);
  if (sa === 0 && ha === 0 && ma === 0) return [r, g, b]; // 恒等，零参数不能碰像素

  const { h, s, l } = rgbToHsl(r, g, b);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const { shadow, highlight } = toneWeights(y, opt.balance);
  // 颜色分级的 blending：越大，三个色轮在中间调重叠越多。
  const blending = clamp(opt.blending ?? 50, 0, 100) / 100;
  const mid = clamp01((1 - Math.abs(2 * y - 1)) * blending * 0.85);
  const sw = shadow * (1 - mid);
  const hw = highlight * (1 - mid);

  // 每个区域的目标：色相朝目标靠拢、饱和度按强度提升；amount 为负则朝补色走
  const apply = (baseH: number, baseS: number, hueDeg: number, amount: number) => {
    const strength = clamp01(Math.abs(amount) / 100);
    const targetH = (((hueDeg + (amount < 0 ? 180 : 0)) % 360) + 360) % 360 / 360;
    // 圆周最短弧插值
    let diff = targetH - baseH;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    // 接近灰的像素更容易被染色；已经很鲜艳的像素少加，避免溢出
    const gain = baseS < 0.15 ? 0.55 : 0.25;
    return {
      h: baseH + diff * strength,
      s: clamp01(baseS + strength * gain),
    };
  };

  const sh = apply(h, s, opt.shadowHue, opt.shadowAmount * shadow);
  const hi = apply(h, s, opt.highlightHue, opt.highlightAmount * highlight);
  const md = apply(h, s, opt.midHue ?? 210, (opt.midAmount ?? 0) * mid);
  // 三色轮的色相插值都要走最短弧
  const mixHue = (a: number, b: number, t: number) => {
    let diff = b - a;
    if (diff > 0.5) diff -= 1;
    if (diff < -0.5) diff += 1;
    return (a + diff * t + 1) % 1;
  };
  const total = sw + hw + mid || 1;
  let outH = mixHue(sh.h, hi.h, hw / (sw + hw || 1));
  outH = mixHue(outH, md.h, mid / total);
  const outS = sh.s * sw + hi.s * hw + md.s * mid;

  const [rr, gg, bb] = hslToRgb(outH, clamp01(outS), l);
  // 保亮度：把 HSL 往返带来的亮度漂移补回去，原图明暗不变
  const outY = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
  if (outY <= 1e-6) return [r, g, b];
  const k = y / outY;
  return [clamp01(rr * k), clamp01(gg * k), clamp01(bb * k)];
}

/** 就地处理一整张显示域浮点面（r/g/b 各一条 Float32Array）。 */
export function applySplitToning(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array,
  opt: SplitToneOptions,
): void {
  const sa = Math.abs(opt.shadowAmount) / 100;
  const ha = Math.abs(opt.highlightAmount) / 100;
  const ma = Math.abs(opt.midAmount ?? 0) / 100;
  if (sa <= 0 && ha <= 0 && ma <= 0) return;
  for (let i = 0; i < r.length; i += 1) {
    const [rr, gg, bb] = splitTonePixel(r[i], g[i], b[i], opt);
    r[i] = rr;
    g[i] = gg;
    b[i] = bb;
  }
}
