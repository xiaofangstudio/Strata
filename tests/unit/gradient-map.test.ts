import { describe, it, expect } from "vitest";
import {
  BAYER_OFFSET,
  GRADIENT_PRESETS,
  applyGradientMap,
  bayerOffset,
  cloneStops,
  gradientLuma,
  gradientPreset,
  sampleGradient,
} from "../../src/core/gradientMap";

function img(w: number, h: number, fill: [number, number, number]): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h } as ImageData;
}

describe("渐变映射内核", () => {
  it("八套预设齐全，灰度预设是黑白两端", () => {
    expect(GRADIENT_PRESETS.length).toBe(8);
    expect(gradientPreset("gray").stops[0].color).toBe("#000000");
    expect(gradientPreset("不存在").id).toBe("gray");
  });

  it("cloneStops 深拷贝，改副本不动预设表", () => {
    const copy = cloneStops(gradientPreset("sepia").stops);
    copy[0].color = "#ffffff";
    expect(gradientPreset("sepia").stops[0].color).toBe("#1a0e00");
  });

  it("采样：端点取端点色，中间插值", () => {
    const stops = [{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }];
    expect(sampleGradient(stops, 0)[0]).toBe(0);
    expect(sampleGradient(stops, 1)[0]).toBe(1);
    expect(sampleGradient(stops, 0.5)[0]).toBeCloseTo(0.5, 2);
  });

  it("三种方法给出不同灰度，线性光对中间值更暗", () => {
    const [r, g, b] = [0.5, 0.5, 0.5];
    const perceptual = gradientLuma(r, g, b, 0);
    const linear = gradientLuma(r, g, b, 1);
    expect(gradientLuma(1, 0, 0, 2)).toBe(1);
    expect(linear).toBeLessThan(perceptual);
  });

  it("Bayer 抖动每格落在一个 8 位量化步长内，四周期循环", () => {
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        const v = bayerOffset(x, y);
        expect(v).toBeGreaterThanOrEqual(-BAYER_OFFSET - 1e-9);
        expect(v).toBeLessThanOrEqual(BAYER_OFFSET + 1e-9);
      }
    }
    expect(bayerOffset(0, 0)).toBe(bayerOffset(4, 4));
  });

  it("整图映射：灰度图经棕褐预设变成暖色", () => {
    const source = img(2, 1, [128, 128, 128]);
    applyGradientMap(source, gradientPreset("sepia").stops, 0, false);
    expect(source.data[0]).toBeGreaterThan(source.data[2]); // R > B
    expect(source.data[0]).not.toBe(128);
  });

  it("仿色在恒灰区域制造相邻像素差异，打散色带", () => {
    const plain = img(4, 1, [128, 128, 128]);
    const dithered = img(4, 1, [128, 128, 128]);
    applyGradientMap(plain, gradientPreset("gray").stops, 0, false);
    applyGradientMap(dithered, gradientPreset("gray").stops, 0, true);
    const distinct = new Set([0, 1, 2, 3].map((i) => dithered.data[i * 4]));
    expect(distinct.size).toBeGreaterThan(1);
  });
});
