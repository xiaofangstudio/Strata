/**
 * Photoshop「变化 / Variations」命令的像素内核。
 *
 * 变化命令的灵魂不是那几个滑块，而是「缩略图矩阵」：每个缩略图点一下，
 * 就在指定影调范围（阴影 / 中间调 / 高光 / 饱和度）上叠加一次固定方向的
 * 颜色或亮度偏移，精细 / 粗糙决定单次偏移的幅度。这里把这套语义做成
 * 纯函数，缩略图预览、主画布预览、确定落库三处共用，保证所见即所得。
 *
 * 所有状态都存在 AdjustState.params 这个 Record<string, number> 里，
 * 因此 cloneAdjust / newAdjustState / 中性判定（JSON 比较）自动生效，
 * 不需要给 AdjustState 增加额外字段。
 */

/** 影调目标，对应对话框右上角四个单选。 */
export type VariationTarget = "shadows" | "midtones" | "highlights" | "saturation";

export interface VariationColor {
  /** 参数键，点击一次 +1，点相反色相当于负值 */
  key: string;
  /** 中文名（缩略图标签） */
  label: string;
  /** 该方向在 RGB 三个通道上的单位偏移，和为 0 表示不额外改变亮度 */
  delta: readonly [number, number, number];
}

/**
 * 六个颜色缩略图。顺序与 PS 一致：上排 加深红 / 加深黄 / 加深绿，
 * 下排 加深青 / 加深蓝 / 加深洋红。互为补色的两格相加正好抵消。
 */
export const VARIATION_COLORS: readonly VariationColor[] = [
  { key: "moreRed", label: "加深红色", delta: [1, -0.5, -0.5] },
  { key: "moreYellow", label: "加深黄色", delta: [0.5, 0.5, -1] },
  { key: "moreGreen", label: "加深绿色", delta: [-0.5, 1, -0.5] },
  { key: "moreCyan", label: "加深青色", delta: [-1, 0.5, 0.5] },
  { key: "moreBlue", label: "加深蓝色", delta: [-0.5, -0.5, 1] },
  { key: "moreMagenta", label: "加深洋红", delta: [0.5, -1, 0.5] },
];

/**
 * 精细 → 粗糙共 9 档。PS 的规矩是「滑一格幅度翻倍」，这里每两格翻倍，
 * 让最细一档真的细微、最粗一档一眼可见，同时避免数值爆炸。单位：0–1。
 */
export const VARIATION_STEPS: readonly number[] = [
  0.008, 0.012, 0.018, 0.026, 0.038, 0.055, 0.08, 0.115, 0.16,
];

/** 把 0–8 的档位夹到合法范围内。 */
export function variationStep(index: number): number {
  const i = Math.max(0, Math.min(VARIATION_STEPS.length - 1, Math.round(index)));
  return VARIATION_STEPS[i];
}

/** 由参数里的 target 数值读出目标；0 阴影 1 中间调 2 高光 3 饱和度。 */
export function variationTarget(params: Record<string, number>): VariationTarget {
  const v = Math.round(typeof params.target === "number" ? params.target : 1);
  if (v === 0) return "shadows";
  if (v === 2) return "highlights";
  if (v === 3) return "saturation";
  return "midtones";
}

/**
 * 影调权重。阴影 / 中间调 / 高光是三条互相重叠的钟形曲线，
 * 饱和度为恒定 1；这样「点一下加深红」只会动目标影调那一带。
 */
export function toneWeight(luma: number, target: VariationTarget): number {
  const l = Math.max(0, Math.min(1, luma));
  switch (target) {
    case "shadows":
      return (1 - l) * (1 - l);
    case "midtones":
      return 4 * l * (1 - l);
    case "highlights":
      return l * l;
    case "saturation":
      return 1;
  }
}

/** RGB → HSL，h/s/l 都是 0–1。 */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h: number;
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (mx === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

/** HSL → RGB。 */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export interface VariationResult {
  rgb: readonly [number, number, number];
  /** 任一通道被裁到 0 或 255 —— 「显示剪贴板」据此标出溢色区域 */
  clipped: boolean;
}

/**
 * 单像素变化运算。
 *
 * @param r/g/b 0–1 的输入通道
 * @param params AdjustState.params，读取 target / coarse / 六色点击数 / 亮度点击数 / 饱和度点击数
 */
export function applyVariationsPixel(
  r: number,
  g: number,
  b: number,
  params: Record<string, number>,
): VariationResult {
  const target = variationTarget(params);
  const step = variationStep(typeof params.coarse === "number" ? params.coarse : 2);
  const w = toneWeight(0.2126 * r + 0.7152 * g + 0.0722 * b, target);
  const n = (k: string) =>
    typeof params[k] === "number" && Number.isFinite(params[k]) ? params[k] : 0;

  let out: [number, number, number] = [r, g, b];

  if (target === "saturation") {
    // 饱和度目标下，六色缩略图换成「低饱和度 / 高饱和度」两格。
    const delta = (n("satUp") - n("satDown")) * step * w;
    const [h, s, l] = rgbToHsl(r, g, b);
    out = hslToRgb(h, clamp01(s * (1 + delta)), l);
  } else {
    const gains: [number, number, number] = [0, 0, 0];
    for (const c of VARIATION_COLORS) {
      const count = n(c.key);
      if (count === 0) continue;
      const a = count * step * w;
      for (let i = 0; i < 3; i += 1) gains[i] += c.delta[i] * a;
    }
    out = [clamp01(out[0] + gains[0]), clamp01(out[1] + gains[1]), clamp01(out[2] + gains[2])];

    // 较亮 / 渐暗：向白 / 向黑插值，同样受影调权重约束。
    const brighter = n("brighter") * step * w;
    const darker = n("darker") * step * w;
    if (brighter > 0) {
      out = out.map((v) => v + (1 - v) * Math.min(1, brighter)) as [number, number, number];
    }
    if (darker > 0) {
      out = out.map((v) => v * (1 - Math.min(1, darker))) as [number, number, number];
    }
  }

  const clipped = out.some((v) => v <= 0.0001 || v >= 0.9999);
  return { rgb: out, clipped };
}

/** 对整张 ImageData 应用变化。返回被裁切的像素数，供「显示剪贴板」提示。 */
export function applyVariations(img: ImageData, params: Record<string, number>): number {
  const d = img.data;
  let clipped = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const res = applyVariationsPixel(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, params);
    if (res.clipped) clipped += 1;
    d[i] = Math.round(res.rgb[0] * 255);
    d[i + 1] = Math.round(res.rgb[1] * 255);
    d[i + 2] = Math.round(res.rgb[2] * 255);
  }
  return clipped;
}

/** 一次点击的增量参数，缩略图用「当前状态 + 这一下」生成预览。 */
export function variationClickParams(
  params: Record<string, number>,
  key: string,
): Record<string, number> {
  return { ...params, [key]: (params[key] ?? 0) + 1 };
}

/** 这一份参数是不是完全没动过（确定按钮据此禁用）。 */
export function variationsNeutral(params: Record<string, number>): boolean {
  const keys = [
    "target", "coarse", "satUp", "satDown", "brighter", "darker",
    ...VARIATION_COLORS.map((c) => c.key),
  ];
  const defaults: Record<string, number> = { target: 1, coarse: 2 };
  return keys.every((k) => (params[k] ?? defaults[k] ?? 0) === (defaults[k] ?? 0));
}

/** 「显示剪贴板」打开时，把裁切像素标成品红，缩略图上肉眼可见。 */
export function markClipped(img: ImageData, clipped: Uint8Array): void {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (clipped[i / 4]) {
      d[i] = 255;
      d[i + 1] = 0;
      d[i + 2] = 255;
    }
  }
}
