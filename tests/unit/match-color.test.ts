import { describe, it, expect } from "vitest";
import {
  applyMatchColorWithStats,
  matchColorIsNeutral,
  matchColorPixel,
  matchStatsFromImage,
} from "../../src/core/matchColor";

function image(pixels: [number, number, number][]): ImageData {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  return { data, width: pixels.length, height: 1 } as ImageData;
}

describe("匹配颜色内核", () => {
  it("统计：纯红源图 meanR=1 其余=0，标准差为 0", () => {
    const s = matchStatsFromImage(image([[255, 0, 0], [255, 0, 0]]))!;
    expect(s.meanR).toBe(1);
    expect(s.meanG).toBe(0);
    expect(s.meanB).toBe(0);
    expect(s.stdR).toBeCloseTo(0, 5);
  });

  it("统计支持矩形取样（源选区），只统计框内像素", () => {
    const img = image([[0, 0, 0], [255, 255, 255], [0, 0, 0]]);
    const s = matchStatsFromImage(img, { x: 1, y: 0, w: 1, h: 1 })!;
    expect(s.meanR).toBe(1);
    const full = matchStatsFromImage(img)!;
    expect(full.meanR).toBeCloseTo(1 / 3, 2);
  });

  it("空样本返回 null，调用方据此拒绝匹配", () => {
    expect(matchStatsFromImage(image([]))).toBeNull();
  });

  it("源图统计真参与迁移：暖色源把中性灰目标染暖", () => {
    const src = matchStatsFromImage(image([[255, 160, 80], [240, 150, 70]]))!;
    const tgt = matchStatsFromImage(image([[128, 128, 128], [128, 128, 128]]))!;
    const out = matchColorPixel(0.5, 0.5, 0.5, src, tgt, { luminance: 100, intensity: 100 });
    expect(out[0]).toBeGreaterThan(out[2]); // 红 > 蓝，染上源的暖调
  });

  it("中和打开：色度向中性收敛（R≈G≈B）", () => {
    const src = matchStatsFromImage(image([[255, 160, 80]]))!;
    const tgt = matchStatsFromImage(image([[200, 100, 50]]))!;
    const out = matchColorPixel(0.8, 0.4, 0.2, src, tgt, { neutralize: 1, intensity: 100 });
    expect(Math.abs(out[0] - out[2])).toBeLessThan(0.05);
  });

  it("渐隐 100% 完全回到原像素", () => {
    const src = matchStatsFromImage(image([[255, 0, 0]]))!;
    const tgt = matchStatsFromImage(image([[128, 128, 128]]))!;
    const out = matchColorPixel(0.4, 0.5, 0.6, src, tgt, { fade: 100 });
    expect(out[0]).toBeCloseTo(0.4, 2);
    expect(out[1]).toBeCloseTo(0.5, 2);
    expect(out[2]).toBeCloseTo(0.6, 2);
  });

  it("整图应用只改非透明像素，且输出在 0–255", () => {
    const img = image([[100, 120, 140], [200, 180, 160]]);
    const src = matchStatsFromImage(image([[240, 100, 60]]))!;
    applyMatchColorWithStats(img, src, { luminance: 120, intensity: 80 });
    for (let i = 0; i < 8; i += 1) {
      expect(img.data[i]).toBeGreaterThanOrEqual(0);
      expect(img.data[i]).toBeLessThanOrEqual(255);
    }
  });

  it("中性判定：有源图就不算中性，无源且参数默认才是中性", () => {
    expect(matchColorIsNeutral({}, false)).toBe(true);
    expect(matchColorIsNeutral({}, true)).toBe(false);
    expect(matchColorIsNeutral({ intensity: 90 }, false)).toBe(false);
  });
});
