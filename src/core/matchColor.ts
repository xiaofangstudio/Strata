/**
 * 匹配颜色（Match Color）内核：从「源图」取 RGB 均值与标准差，
 * 把「目标图」的亮度与色度迁移到源的统计分布（Reinhard 风格），
 * 再叠加明亮度 / 颜色强度 / 渐隐 / 中和四个 PS 参数。
 *
 * 关键：源统计是**纯数字**（9 个数 + 亮度均值），可 JSON 序列化，
 * 因此能安全放进 AdjustState（落 .strata 不丢、cloneAdjust 可拷）。
 * 真正取 ImageData 的地方在 compositor / layerOps，它们持有 doc。
 */

/** 各通道的均值与标准差，外加整体亮度均值。 */
export interface MatchStats {
  meanR: number;
  meanG: number;
  meanB: number;
  stdR: number;
  stdG: number;
  stdB: number;
  meanL: number;
  stdL: number;
}

export const NEUTRAL_MATCH_STATS: MatchStats = {
  meanR: 0.5, meanG: 0.5, meanB: 0.5,
  stdR: 0.2, stdG: 0.2, stdB: 0.2,
  meanL: 0.5, stdL: 0.2,
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * 从 ImageData 统计（可按矩形区域取样，供「使用选区计算」用）。
 * rect 省略时统计全图；空样本返回 NULL（调用方据此拒绝匹配）。
 */
export function matchStatsFromImage(
  img: ImageData,
  rect?: { x: number; y: number; w: number; h: number } | { x: number; y: number; width: number; height: number },
): MatchStats | null {
  const w = img.width;
  const h = img.height;
  const rw = rect ? ("w" in rect ? rect.w : rect.width) : 0;
  const rh = rect ? ("h" in rect ? rect.h : rect.height) : 0;
  const x0 = rect ? Math.max(0, Math.min(w - 1, Math.floor(rect.x))) : 0;
  const y0 = rect ? Math.max(0, Math.min(h - 1, Math.floor(rect.y))) : 0;
  const x1 = rect ? Math.max(x0 + 1, Math.min(w, Math.ceil(rect.x + rw))) : w;
  const y1 = rect ? Math.max(y0 + 1, Math.min(h, Math.ceil(rect.y + rh))) : h;
  let n = 0;
  let sr = 0, sg = 0, sb = 0, sl = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4;
      if (img.data[i + 3] === 0) continue;
      const r = img.data[i] / 255;
      const g = img.data[i + 1] / 255;
      const b = img.data[i + 2] / 255;
      sr += r; sg += g; sb += b; sl += luma(r, g, b);
      n += 1;
    }
  }
  if (n === 0) return null;
  const meanR = sr / n, meanG = sg / n, meanB = sb / n, meanL = sl / n;
  let vr = 0, vg = 0, vb = 0, vl = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4;
      if (img.data[i + 3] === 0) continue;
      const r = img.data[i] / 255;
      const g = img.data[i + 1] / 255;
      const b = img.data[i + 2] / 255;
      const dr = r - meanR, dg = g - meanG, db = b - meanB, dl = luma(r, g, b) - meanL;
      vr += dr * dr; vg += dg * dg; vb += db * db; vl += dl * dl;
    }
  }
  return {
    meanR, meanG, meanB, meanL,
    stdR: Math.sqrt(vr / n), stdG: Math.sqrt(vg / n),
    stdB: Math.sqrt(vb / n), stdL: Math.sqrt(vl / n),
  };
}

/** 目标图统计（没有源图时就是自图版）—— 从 ImageData 全图统计。 */
export function targetStats(img: ImageData): MatchStats {
  return matchStatsFromImage(img) ?? NEUTRAL_MATCH_STATS;
}

/**
 * 单像素颜色迁移。
 *
 * @param src 源统计（决定目标均值/标准差）
 * @param tgt 目标自身统计（用来先去均值再乘标准差）
 * @param p luminance/intensity/fade/neutralize
 */
export function matchColorPixel(
  r: number, g: number, b: number,
  src: MatchStats,
  tgt: MatchStats,
  p: Record<string, number>,
): [number, number, number] {
  const luminance = typeof p.luminance === "number" ? p.luminance / 100 : 1;
  const intensity = typeof p.intensity === "number" ? p.intensity / 100 : 1;
  const fade = typeof p.fade === "number" ? p.fade / 100 : 0;
  const neutralize = (p.neutralize ?? 0) > 0.5;

  // 源没有选或中和打开 → 色度向中性灰收敛
  const sMeanR = neutralize ? 0.5 : src.meanR;
  const sMeanG = neutralize ? 0.5 : src.meanG;
  const sMeanB = neutralize ? 0.5 : src.meanB;

  const l0 = luma(r, g, b);
  // 亮度：把目标亮度分布映射到源的亮度分布，strength 由 luminance 控制。
  // 「中和」是 Lab 里把 a/b 归零，只去色偏不动明暗 —— 此时保持原亮度。
  let l1 = neutralize ? l0 : sMeanLWith(src, tgt, l0, luminance);
  const lumRatio = l0 > 1e-4 ? l1 / l0 : 1;
  let rr = r * lumRatio;
  let gg = g * lumRatio;
  let bb = b * lumRatio;

  // 色度：去目标均值 / 乘源标准差 / 加源均值；intensity 控制混合强度
  const scaleR = safeRatio(src.stdR, tgt.stdR);
  const scaleG = safeRatio(src.stdG, tgt.stdG);
  const scaleB = safeRatio(src.stdB, tgt.stdB);
  const matchedR = (rr - tgt.meanR) * scaleR + sMeanR;
  const matchedG = (gg - tgt.meanG) * scaleG + sMeanG;
  const matchedB = (bb - tgt.meanB) * scaleB + sMeanB;
  const k = neutralize ? Math.min(1, intensity * 1.2) : intensity;
  if (neutralize) {
    // 中和：按 intensity 把「带色像素」拉向同亮度的中性灰
    rr = r + (l0 - r) * k;
    gg = g + (l0 - g) * k;
    bb = b + (l0 - b) * k;
  } else {
    rr = rr + (matchedR - rr) * k;
    gg = gg + (matchedG - gg) * k;
    bb = bb + (matchedB - bb) * k;
  }

  // fade 与原像素混
  return [
    clamp01(rr * (1 - fade) + r * fade),
    clamp01(gg * (1 - fade) + g * fade),
    clamp01(bb * (1 - fade) + b * fade),
  ];
}

/**
 * 亮度迁移：先把目标亮度按自己的分布归一化成 z 分数，再映射到源的
 * 均值/标准差；strength 在 0（完全不动）与 1（完全映射）之间线性插值。
 */
function sMeanLWith(src: MatchStats, tgt: MatchStats, l0: number, strength: number): number {
  const z = tgt.stdL > 1e-4 ? (l0 - tgt.meanL) / tgt.stdL : 0;
  const mapped = src.meanL + z * src.stdL;
  return clamp01(l0 + (mapped - l0) * Math.max(0, Math.min(1, strength)));
}

function safeRatio(a: number, b: number): number {
  if (b < 1e-4) return 1;
  return Math.max(0, Math.min(4, a / b));
}

/** 整图应用，原地修改 data。 */
export function applyMatchColorWithStats(
  img: ImageData,
  src: MatchStats | null,
  p: Record<string, number>,
): void {
  const tgt = targetStats(img);
  const source = src ?? tgt;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const [r, g, b] = matchColorPixel(
      d[i] / 255, d[i + 1] / 255, d[i + 2] / 255,
      source, tgt, p,
    );
    d[i] = Math.round(r * 255);
    d[i + 1] = Math.round(g * 255);
    d[i + 2] = Math.round(b * 255);
  }
}

/** 中性判定：没有源统计且四个参数都是默认，等于没改。 */
export function matchColorIsNeutral(p: Record<string, number>, hasSource: boolean): boolean {
  if (hasSource) return false;
  return (
    (p.luminance ?? 100) === 100 &&
    (p.intensity ?? 100) === 100 &&
    (p.fade ?? 0) === 0 &&
    (p.neutralize ?? 0) === 0
  );
}
