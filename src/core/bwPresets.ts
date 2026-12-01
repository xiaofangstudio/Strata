/**
 * 黑白调整的预设与「自动」混色。
 *
 * 权重顺序与内核 blackWhiteGray 一致：红、黄、绿、青、蓝、洋红（0–100）。
 * 预设值照 PS 的胶片滤镜语义给出；自动混色按图像各色域的平均贡献
 * 反推权重，让灰度分布最大化（与 PS「自动」按钮同方向）。
 */

export const BW_WEIGHT_KEYS = ["red", "yellow", "green", "cyan", "blue", "magenta"] as const;
export type BwWeights = readonly [number, number, number, number, number, number];

export interface BwPreset {
  id: string;
  label: string;
  weights: BwWeights;
}

/** PS 黑白面板预设：默认 + 六种胶片滤镜 + 两极。 */
export const BW_PRESETS: readonly BwPreset[] = [
  { id: "default", label: "默认值", weights: [40, 60, 40, 60, 20, 80] },
  { id: "blue", label: "蓝色滤镜", weights: [67, 50, 50, 33, 17, 100] },
  { id: "darker", label: "较暗", weights: [20, 30, 20, 30, 10, 40] },
  { id: "green", label: "绿色滤镜", weights: [40, 60, 80, 60, 20, 80] },
  { id: "hcBlue", label: "高对比度蓝色滤镜", weights: [100, 60, 60, 0, 0, 100] },
  { id: "hcRed", label: "高对比度红色滤镜", weights: [100, 100, 20, 0, 0, 20] },
  { id: "infrared", label: "红外线", weights: [0, 0, 100, 100, 20, 0] },
  { id: "lighter", label: "较亮", weights: [80, 100, 80, 100, 60, 100] },
  { id: "maxBlack", label: "最黑", weights: [0, 0, 0, 0, 0, 0] },
  { id: "maxWhite", label: "最白", weights: [100, 100, 100, 100, 100, 100] },
  { id: "neutral", label: "中灰密度", weights: [30, 60, 30, 60, 60, 30] },
  { id: "red", label: "红色滤镜", weights: [100, 80, 30, 20, 20, 50] },
  { id: "yellow", label: "黄色滤镜", weights: [60, 100, 40, 60, 20, 80] },
];

/** 按 id 找预设，找不到回退默认值。 */
export function bwPreset(id: string): BwPreset {
  return BW_PRESETS.find((p) => p.id === id) ?? BW_PRESETS[0];
}

/**
 * 六个色域的像素计数 → 自动混色权重。
 *
 * counts 顺序同 BW_WEIGHT_KEYS。某色域占比越高，给它越高的灰度权重，
 * 这样该颜色在转灰度时更亮、灰度动态范围被拉开；全空时回退默认权重。
 */
export function autoBwWeights(counts: readonly number[]): BwWeights {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return BW_PRESETS[0].weights;
  const max = Math.max(...counts);
  if (max <= 0) return BW_PRESETS[0].weights;
  return counts.map((c) => Math.round((c / max) * 100)) as unknown as BwWeights;
}

/** 把 RGB(0–1) 归进六个色域之一，返回索引 0–5（与 BW_WEIGHT_KEYS 对齐）。 */
export function rgbBwBucket(r: number, g: number, b: number): number {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx - mn < 0.06) return -1; // 灰 / 黑白不归入彩色桶
  // 次级通道接近最大值 → 是间色（黄 / 青 / 洋红），优先于原色判定
  const near = (v: number) => Math.abs(v - mx) < 0.06;
  if (near(b) && near(g) && r < mx - 0.06) return 3; // 青（绿+蓝）
  if (near(g) && near(r) && b < mx - 0.06) return 1; // 黄（红+绿）
  if (near(r) && near(b) && g < mx - 0.06) return 5; // 洋红（红+蓝）
  if (mx === r) return 0; // 红
  if (mx === g) return 2; // 绿
  return 4; // 蓝
}

/** 把权重写进 AdjustState.params 的补丁。 */
export function bwWeightPatch(w: BwWeights): Record<string, number> {
  const out: Record<string, number> = {};
  BW_WEIGHT_KEYS.forEach((k, i) => {
    out[k] = w[i];
  });
  return out;
}
