import { describe, it, expect } from "vitest";
import { applyColorBalancePixel, balanceWeights } from "../../src/core/colorBalance";

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe("色彩平衡像素内核", () => {
  it("三档权重在 0 / 0.5 / 1 处各自达到峰值", () => {
    expect(balanceWeights(0)[0]).toBeGreaterThan(balanceWeights(0)[2]);
    expect(balanceWeights(0.5)[1]).toBeGreaterThan(balanceWeights(0.5)[0]);
    expect(balanceWeights(1)[2]).toBeGreaterThan(balanceWeights(1)[1]);
  });

  it("加红真的抬红，且不超过 1", () => {
    const out = applyColorBalancePixel(0.4, 0.4, 0.4, { tone: -1, mdcr: 80 });
    expect(out[0]).toBeGreaterThan(0.4);
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("保持亮度：改色后明度仍回到原值", () => {
    const src: [number, number, number] = [0.5, 0.35, 0.2];
    const p = { tone: -1, mdcr: 90, preserveLum: 1 };
    const out = applyColorBalancePixel(...src, p);
    expect(lum(...out)).toBeCloseTo(lum(...src), 4);
  });

  it("不保持亮度时明度会漂", () => {
    const src: [number, number, number] = [0.5, 0.35, 0.2];
    const out = applyColorBalancePixel(...src, { tone: -1, mdcr: 90, preserveLum: 0 });
    expect(Math.abs(lum(...out) - lum(...src))).toBeGreaterThan(1e-3);
  });

  it("tone 单选：只作用于指定影调，暗色在高光档几乎不变", () => {
    const dark: [number, number, number] = [0.1, 0.1, 0.1];
    const hL = applyColorBalancePixel(...dark, { tone: 2, hicr: 100 });
    const mL = applyColorBalancePixel(...dark, { tone: 0, shcr: 100 });
    expect(Math.abs(hL[0] - dark[0])).toBeLessThan(Math.abs(mL[0] - dark[0]));
  });
});
