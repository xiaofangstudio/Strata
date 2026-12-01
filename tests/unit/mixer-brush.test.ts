import { describe, expect, it } from "vitest";
import {
  DEFAULT_MIXER,
  hexToRgb,
  mixerGrain,
  mixerMix,
  type MixerSettings,
} from "../../src/engine/mixerBrush";
import { TOOLS, usesBrush, type ToolId } from "../../src/tools/catalog";

const FG = { r: 30, g: 60, b: 90 };
const PIGMENT = { r: 230, g: 180, b: 40 };

describe("混合器画笔", () => {
  it("工具目录里是真工具，不是待接入占位", () => {
    const def = TOOLS.find((t) => t.id === "mixerBrush");
    expect(def).toBeDefined();
    expect(def?.ready).toBe(true);
    expect(usesBrush("mixerBrush" as ToolId)).toBe(true);
  });

  it("默认四项符合 PS 教程：湿润/载入/混合 100，干燥 0", () => {
    expect(DEFAULT_MIXER).toEqual({ wetness: 100, load: 100, mix: 100, dry: 0 });
  });

  it("混合 100 用吸入颜料，混合 0 用前景色，中间真的插值", () => {
    const base = DEFAULT_MIXER;
    const allPigment = mixerMix(FG, PIGMENT, { ...base, wetness: 100, mix: 100 });
    expect(allPigment.r).toBe(PIGMENT.r);
    expect(allPigment.g).toBe(PIGMENT.g);
    expect(allPigment.b).toBe(PIGMENT.b);

    const allFg = mixerMix(FG, PIGMENT, { ...base, wetness: 100, mix: 0 });
    expect(allFg.r).toBe(FG.r);
    expect(allFg.g).toBe(FG.g);

    const half = mixerMix(FG, PIGMENT, { ...base, wetness: 100, mix: 50 });
    expect(half.r).toBe(Math.round((FG.r + PIGMENT.r) / 2));

    // 湿润为 0 时吸不进颜料，只剩前景色 —— 参数不是摆设。
    const dryBrush = mixerMix(FG, PIGMENT, { ...base, wetness: 0, mix: 100 });
    expect(dryBrush.r).toBe(FG.r);
  });

  it("载入决定浓度，干燥把一部分像素挖空形成颗粒", () => {
    const s: MixerSettings = { wetness: 100, load: 100, mix: 100, dry: 0 };
    expect(mixerMix(FG, PIGMENT, s).a).toBe(1);
    expect(mixerMix(FG, PIGMENT, { ...s, load: 40 }).a).toBeCloseTo(0.4, 6);

    const dry = mixerMix(FG, PIGMENT, { ...s, dry: 100 }, 0);
    expect(dry.a).toBe(0);
    expect(mixerMix(FG, PIGMENT, { ...s, dry: 100 }, 0.9).a).toBeGreaterThan(0);
  });

  it("颜色解析与颗粒坐标稳定", () => {
    expect(hexToRgb("#ff8000")).toEqual({ r: 255, g: 128, b: 0 });
    expect(hexToRgb("#f80")).toEqual({ r: 255, g: 136, b: 0 });
    expect(hexToRgb("not-a-color")).toEqual({ r: 0, g: 0, b: 0 });
    expect(mixerGrain(12, 34)).toBe(mixerGrain(12, 34));
    const g = mixerGrain(12, 34);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(g).toBeLessThan(1);
  });
});
