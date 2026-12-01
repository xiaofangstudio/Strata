import { describe, it, expect } from "vitest";
import {
  BW_PRESETS,
  BW_WEIGHT_KEYS,
  autoBwWeights,
  bwPreset,
  bwWeightPatch,
  rgbBwBucket,
} from "../../src/core/bwPresets";

describe("黑白预设与自动混色", () => {
  it("预设表含 PS 截图里的 13 项，默认权重与内核默认一致", () => {
    expect(BW_PRESETS.length).toBe(13);
    expect(bwPreset("default").weights).toEqual([40, 60, 40, 60, 20, 80]);
    expect(bwPreset("不存在的").id).toBe("default");
  });

  it("每个预设都是六权重且都在 0–100", () => {
    for (const p of BW_PRESETS) {
      expect(p.weights.length).toBe(6);
      for (const w of p.weights) {
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(100);
      }
    }
  });

  it("六个色域名与内核参数键顺序对齐", () => {
    expect([...BW_WEIGHT_KEYS]).toEqual(["red", "yellow", "green", "cyan", "blue", "magenta"]);
    const patch = bwWeightPatch([1, 2, 3, 4, 5, 6]);
    expect(patch.red).toBe(1);
    expect(patch.magenta).toBe(6);
  });

  it("自动混色：占比最大的色域权重拉满，空的归零", () => {
    const w = autoBwWeights([100, 50, 0, 0, 0, 0]);
    expect(w[0]).toBe(100);
    expect(w[1]).toBe(50);
    expect(w[2]).toBe(0);
  });

  it("空图像回退默认权重", () => {
    expect(autoBwWeights([0, 0, 0, 0, 0, 0])).toEqual(BW_PRESETS[0].weights);
  });

  it("RGB 归桶：红/黄/绿/青/蓝/洋红各归其位，灰色不入桶", () => {
    expect(rgbBwBucket(1, 0, 0)).toBe(0);
    expect(rgbBwBucket(1, 1, 0)).toBe(1);
    expect(rgbBwBucket(0, 1, 0)).toBe(2);
    expect(rgbBwBucket(0, 1, 1)).toBe(3);
    expect(rgbBwBucket(0, 0, 1)).toBe(4);
    expect(rgbBwBucket(1, 0, 1)).toBe(5);
    expect(rgbBwBucket(0.5, 0.5, 0.5)).toBe(-1);
  });
});
