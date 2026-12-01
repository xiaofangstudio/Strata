/**
 * 分离色调（Split Toning）真值测试。
 *
 * 这是电影感青橙调色的核心：阴影/高光各自染色，中间调平滑过渡，
 * 亮度守恒。绝不许"整张图糊一层色"或者"零参数也改像素"。
 */
import { describe, expect, it } from "vitest";
import {
  applySplitToning,
  DEFAULT_SPLIT_TONING,
  hslToRgb,
  rgbToHsl,
  splitTonePixel,
  toneWeights,
} from "../../src/engine/splitToning";

describe("HSL 往返", () => {
  it("rgbToHsl / hslToRgb 对基本色可逆", () => {
    for (const [r, g, b] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1], [0.5, 0.25, 0.75]]) {
      const hsl = rgbToHsl(r, g, b);
      const [rr, gg, bb] = hslToRgb(hsl.h, hsl.s, hsl.l);
      expect(rr).toBeCloseTo(r, 5);
      expect(gg).toBeCloseTo(g, 5);
      expect(bb).toBeCloseTo(b, 5);
    }
  });
});

describe("toneWeights", () => {
  it("暗部权重偏阴影、亮部权重偏高光", () => {
    const dark = toneWeights(0.1, 0);
    expect(dark.shadow).toBeGreaterThan(0.9);
    expect(dark.highlight).toBeLessThan(0.1);
    const bright = toneWeights(0.9, 0);
    expect(bright.highlight).toBeGreaterThan(0.9);
    expect(bright.shadow).toBeLessThan(0.1);
  });

  it("中间调两者各半", () => {
    const mid = toneWeights(0.5, 0);
    expect(mid.shadow).toBeCloseTo(0.5, 5);
    expect(mid.highlight).toBeCloseTo(0.5, 5);
  });

  it("balance 会挪动分界点", () => {
    const base = toneWeights(0.6, 0).highlight;
    const shifted = toneWeights(0.6, 50).highlight;
    expect(shifted).toBeGreaterThan(base); // 正 balance = 更多区域算高光
  });
});

describe("splitTonePixel", () => {
  it("零强度逐像素恒等", () => {
    const [r, g, b] = splitTonePixel(0.4, 0.5, 0.6, {
      ...DEFAULT_SPLIT_TONING,
      shadowAmount: 0,
      highlightAmount: 0,
    });
    expect(r).toBe(0.4);
    expect(g).toBe(0.5);
    expect(b).toBe(0.6);
  });

  it("只给阴影染色时，暗像素变色而亮像素几乎不动", () => {
    const opt = { ...DEFAULT_SPLIT_TONING, shadowHue: 210, shadowAmount: 100, highlightAmount: 0 };
    const dark = [0.15, 0.15, 0.15] as const;
    const bright = [0.92, 0.92, 0.92] as const;
    const shaded = splitTonePixel(...dark, opt);
    const light = splitTonePixel(...bright, opt);
    // 暗部被染上蓝色（B 相对 R 抬高）
    expect(shaded[2] - shaded[0]).toBeGreaterThan(0.02);
    // 亮部不应有可察觉的染色
    expect(Math.abs(light[2] - light[0])).toBeLessThan(0.01);
  });

  it("只给高光染色时，亮像素变色而暗像素几乎不动", () => {
    const opt = { ...DEFAULT_SPLIT_TONING, highlightHue: 45, highlightAmount: 100, shadowAmount: 0 };
    const dark = [0.12, 0.12, 0.12] as const;
    const bright = [0.9, 0.9, 0.9] as const;
    const shaded = splitTonePixel(...dark, opt);
    const light = splitTonePixel(...bright, opt);
    // 高光被染上暖黄（R 相对 B 抬高）
    expect(light[0] - light[2]).toBeGreaterThan(0.02);
    expect(Math.abs(shaded[0] - shaded[2])).toBeLessThan(0.01);
  });

  it("亮度守恒：染色前后 luma 不漂移", () => {
    const opt = { ...DEFAULT_SPLIT_TONING, shadowAmount: 80, highlightAmount: 70 };
    for (const [r, g, b] of [[0.2, 0.3, 0.4], [0.6, 0.65, 0.55], [0.85, 0.8, 0.9]]) {
      const before = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const [rr, gg, bb] = splitTonePixel(r, g, b, opt);
      const after = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
      expect(after).toBeCloseTo(before, 2);
    }
  });
});

describe("applySplitToning", () => {
  it("整幅面：零强度不动任何像素", () => {
    const r = new Float32Array([0.1, 0.5, 0.9]);
    const g = new Float32Array([0.2, 0.5, 0.8]);
    const b = new Float32Array([0.3, 0.5, 0.7]);
    const r0 = [...r], g0 = [...g], b0 = [...b];
    applySplitToning(r, g, b, DEFAULT_SPLIT_TONING);
    expect([...r]).toEqual(r0);
    expect([...g]).toEqual(g0);
    expect([...b]).toEqual(b0);
  });

  it("青橙分离：暗部偏青、亮部偏橙，中间调居中", () => {
    const r = new Float32Array([0.15, 0.5, 0.9]);
    const g = new Float32Array([0.15, 0.5, 0.9]);
    const b = new Float32Array([0.15, 0.5, 0.9]);
    applySplitToning(r, g, b, {
      ...DEFAULT_SPLIT_TONING,
      shadowHue: 200, shadowAmount: 90,
      highlightHue: 35, highlightAmount: 90,
    });
    expect(b[0] - r[0]).toBeGreaterThan(0.02); // 暗部青
    expect(r[2] - b[2]).toBeGreaterThan(0.02); // 亮部橙
  });
});
