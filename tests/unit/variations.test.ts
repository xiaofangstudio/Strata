import { describe, it, expect } from "vitest";
import {
  VARIATION_COLORS,
  VARIATION_STEPS,
  applyVariationsPixel,
  markClipped,
  toneWeight,
  variationStep,
  variationTarget,
  variationsNeutral,
} from "../../src/core/variations";

describe("变化命令 Variations 内核", () => {
  it("九宫格六色互为补色：加深红 + 加深青在同一档位互相抵消", () => {
    const red = VARIATION_COLORS.find((c) => c.key === "moreRed")!;
    const cyan = VARIATION_COLORS.find((c) => c.key === "moreCyan")!;
    for (let i = 0; i < 3; i += 1) {
      expect(Math.abs(red.delta[i] + cyan.delta[i])).toBeLessThan(1e-9);
    }
  });

  it("精细到粗糙单调放大，且每两格至少翻倍", () => {
    for (let i = 1; i < VARIATION_STEPS.length; i += 1) {
      expect(VARIATION_STEPS[i]).toBeGreaterThan(VARIATION_STEPS[i - 1]);
    }
    expect(variationStep(8) / variationStep(0)).toBeGreaterThan(15);
    expect(variationStep(-99)).toBe(VARIATION_STEPS[0]);
    expect(variationStep(99)).toBe(VARIATION_STEPS[VARIATION_STEPS.length - 1]);
  });

  it("影调权重：阴影压暗部、中间调压中段、高光压亮部", () => {
    expect(toneWeight(0.1, "shadows")).toBeGreaterThan(toneWeight(0.1, "highlights"));
    expect(toneWeight(0.5, "midtones")).toBeGreaterThan(toneWeight(0.1, "midtones"));
    expect(toneWeight(0.9, "highlights")).toBeGreaterThan(toneWeight(0.9, "shadows"));
    expect(toneWeight(0.4, "saturation")).toBe(1);
  });

  it("target 数值正确映射到四档", () => {
    expect(variationTarget({ target: 0 })).toBe("shadows");
    expect(variationTarget({ target: 1 })).toBe("midtones");
    expect(variationTarget({ target: 2 })).toBe("highlights");
    expect(variationTarget({ target: 3 })).toBe("saturation");
    expect(variationTarget({})).toBe("midtones");
  });

  it("加深红色真的抬红压绿蓝，并落在 0–1 内", () => {
    const p = { target: 1, coarse: 8, moreRed: 12 };
    const out = applyVariationsPixel(0.5, 0.5, 0.5, p).rgb as number[];
    expect(out[0]).toBeGreaterThan(0.5);
    expect(out[1]).toBeLessThan(0.5);
    expect(out[2]).toBeLessThan(0.5);
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("较亮 / 渐暗方向相反：重复叠加单调", () => {
    const base = { target: 2, coarse: 4 };
    const b1 = applyVariationsPixel(0.4, 0.4, 0.4, { ...base, brighter: 1 }).rgb[0];
    const b5 = applyVariationsPixel(0.4, 0.4, 0.4, { ...base, brighter: 5 }).rgb[0];
    const d1 = applyVariationsPixel(0.4, 0.4, 0.4, { ...base, darker: 1 }).rgb[0];
    expect(b5).toBeGreaterThan(b1);
    expect(b1).toBeGreaterThan(0.4);
    expect(d1).toBeLessThan(0.4);
  });

  it("饱和度档位：高饱和拉大通道差，低饱和收敛", () => {
    const base = { target: 3, coarse: 6 };
    const [r, g, b] = [0.8, 0.35, 0.2];
    const spread = (v: readonly [number, number, number]) => Math.max(...v) - Math.min(...v);
    expect(spread(applyVariationsPixel(r, g, b, { ...base, satUp: 3 }).rgb)).toBeGreaterThan(
      spread([r, g, b]),
    );
    expect(spread(applyVariationsPixel(r, g, b, { ...base, satDown: 3 }).rgb)).toBeLessThan(
      spread([r, g, b]),
    );
  });

  it("裁切检测：极端加亮会把白场标成剪贴", () => {
    const out = applyVariationsPixel(0.9, 0.9, 0.9, { target: 2, coarse: 8, brighter: 12 });
    expect(out.clipped).toBe(true);
  });

  it("显示剪贴板把标记像素染成品红", () => {
    const img = {
      data: new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]),
      width: 2,
      height: 1,
    } as ImageData;
    markClipped(img, new Uint8Array([0, 1]));
    expect([...img.data.slice(0, 4)]).toEqual([10, 20, 30, 255]);
    expect([...img.data.slice(4, 8)]).toEqual([255, 0, 255, 255]);
  });

  it("中性判定：默认参数不算改动，点过一格就算改动", () => {
    expect(variationsNeutral({ target: 1, coarse: 2 })).toBe(true);
    expect(variationsNeutral({ target: 1, coarse: 2, moreRed: 1 })).toBe(false);
    expect(variationsNeutral({ target: 0, coarse: 2 })).toBe(false);
  });
});
