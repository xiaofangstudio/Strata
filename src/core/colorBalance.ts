/**
 * 色彩平衡像素内核：阴影 / 中间调 / 高光三档 + 保持亮度。
 *
 * 每个像素按其明度落在三档上的权重，分别施加 CMY↔RGB 的偏移；
 * 「保持亮度」把偏移后的三通道按 Rec.709 明度归一回原明度，
 * 这样只改色相、不改明暗 —— PS「保持明度」复选框的真实语义。
 */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 三档权重（峰位 0 / 0.5 / 1），与 layer.ts balanceWeights 同构。 */
export function balanceWeights(x: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, x));
  return [
    Math.max(0, 1 - t * 2),
    1 - Math.abs(t - 0.5) * 2,
    Math.max(0, t * 2 - 1),
  ];
}

/**
 * 单像素色彩平衡。
 *
 * 参数：三档各三个偏移（阴影 shcr/shmg/shyb，中间 mdcr/mdmg/mdyb，
 * 高光 hicr/himg/hiyb），范围 -100..100；tone 是单选项
 * （-1 全部三档叠加，0/1/2 只作用于某一档）；preserveLum 0/1。
 */
export function applyColorBalancePixel(
  r: number,
  g: number,
  b: number,
  p: Record<string, number>,
): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [ws, wm, wh] = balanceWeights(lum);
  const tone = typeof p.tone === "number" ? Math.round(p.tone) : -1;
  // 单选只挑「编辑哪一档」，强度仍由该档的影调权重决定 —— 暗色在高光档
  // 权重接近 0，因此选中高光也不会把阴影染红，这才是 PS 的真实行为。
  const weights = [ws, wm, wh];
  const tw = (i: number) => (tone < 0 ? weights[i] : (i === tone ? weights[i] : 0));

  const shift = (keys: [string, string, string]) => {
    const [s, m, h] = keys.map((k) => (typeof p[k] === "number" ? (p[k] as number) : 0));
    return (s * tw(0) + m * tw(1) + h * tw(2)) / 100;
  };
  const cr = shift(["shcr", "mdcr", "hicr"]);
  const mg = shift(["shmg", "mdmg", "himg"]);
  const yb = shift(["shyb", "mdyb", "hiyb"]);

  // 加一色 = 减其互补色的一半（与 GIMP 色彩平衡同构）
  const K = 0.4;
  let out: [number, number, number] = [
    clamp01(r + K * (cr - 0.5 * mg - 0.5 * yb)),
    clamp01(g + K * (mg - 0.5 * cr - 0.5 * yb)),
    clamp01(b + K * (yb - 0.5 * cr - 0.5 * mg)),
  ];

  if ((p.preserveLum ?? 0) > 0.5) {
    const outLum = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
    if (outLum > 1e-6) {
      const scale = lum / outLum;
      out = [clamp01(out[0] * scale), clamp01(out[1] * scale), clamp01(out[2] * scale)];
    }
  }
  return out;
}

/** 整图应用。 */
export function applyColorBalance(img: ImageData, p: Record<string, number>): void {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const [r, g, b] = applyColorBalancePixel(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, p);
    d[i] = Math.round(r * 255);
    d[i + 1] = Math.round(g * 255);
    d[i + 2] = Math.round(b * 255);
  }
}
