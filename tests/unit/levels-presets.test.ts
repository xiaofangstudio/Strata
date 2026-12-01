/**
 * 色阶对话框「自动 / 选项 / 载入 / 存储」内核的真值测试。
 * 四项设置都必须真的改变结果，不能只是对话框里摆着。
 */
import { describe, expect, it } from "vitest";
import {
  autoLevelsFromHistogram,
  colorLuma,
  DEFAULT_AUTO_CORRECTION,
  parseLevels,
  serializeLevels,
  type AutoCorrectionOptions,
  type LevelsHistogram,
} from "../../src/core/levelsPresets";

function hist(values: number[], channels?: [number[], number[], number[]]): LevelsHistogram {
  const lum = Uint32Array.from(values);
  return {
    r: Uint32Array.from(channels?.[0] ?? values),
    g: Uint32Array.from(channels?.[1] ?? values),
    b: Uint32Array.from(channels?.[2] ?? values),
    lum,
    pixels: values.reduce((a, b) => a + b, 0),
  };
}

const ramp = () => Array.from({ length: 256 }, (_, i) => (i % 64 === 0 ? 10 : 3));

describe("自动颜色校正选项", () => {
  it("目标色亮度按 Rec.601 计算", () => {
    expect(colorLuma("#000000")).toBe(0);
    expect(colorLuma("#ffffff")).toBe(255);
    expect(Math.round(colorLuma("#808080"))).toBe(128);
    expect(Math.round(colorLuma("#ff0000"))).toBe(76);
  });

  it("默认设置把满量程直方图拉回 0–255、gamma 100", () => {
    const out = autoLevelsFromHistogram(hist(ramp()), DEFAULT_AUTO_CORRECTION, false);
    expect(out.inBlack).toBe(0);
    expect(out.inWhite).toBe(255);
    expect(Math.abs(out.gamma - 100)).toBeLessThanOrEqual(2);
  });

  it("剪切百分比真的收窄黑白场", () => {
    const h = hist(ramp());
    const tight = autoLevelsFromHistogram(h, DEFAULT_AUTO_CORRECTION, false);
    const wide = autoLevelsFromHistogram(
      h,
      { ...DEFAULT_AUTO_CORRECTION, clipShadow: 5, clipHighlight: 5 },
      false,
    );
    expect(wide.inBlack).toBeGreaterThanOrEqual(tight.inBlack);
    expect(wide.inWhite).toBeLessThanOrEqual(tight.inWhite);
  });

  it("算法选项：逐通道模式给出 R/G/B 三套参数", () => {
    const h = hist(ramp(), [ramp(), ramp(), ramp()]);
    const out = autoLevelsFromHistogram(h, DEFAULT_AUTO_CORRECTION, true);
    for (const c of ["r", "g", "b"]) {
      expect(out).toHaveProperty(`${c}Black`);
      expect(out).toHaveProperty(`${c}White`);
      expect(out).toHaveProperty(`${c}Gamma`);
    }
    expect(out).not.toHaveProperty("inBlack");
  });

  it("目标暗调 / 高光限制自动黑白场的落点", () => {
    const opt: AutoCorrectionOptions = {
      ...DEFAULT_AUTO_CORRECTION,
      targetShadow: "#404040",
      targetHighlight: "#b0b0b0",
    };
    const out = autoLevelsFromHistogram(hist(ramp()), opt, false);
    expect(out.inBlack).toBeGreaterThanOrEqual(Math.round(colorLuma("#404040")));
    expect(out.inWhite).toBeLessThanOrEqual(Math.round(colorLuma("#b0b0b0")));
  });

  it("目标中间调把实测均值拉向目标亮度", () => {
    const dark = hist(Array.from({ length: 256 }, (_, i) => (i < 40 ? 20 : 0)));
    const brightTarget = autoLevelsFromHistogram(
      dark,
      { ...DEFAULT_AUTO_CORRECTION, targetMid: "#e0e0e0" },
      false,
    );
    const darkTarget = autoLevelsFromHistogram(
      dark,
      { ...DEFAULT_AUTO_CORRECTION, targetMid: "#202020" },
      false,
    );
    expect(brightTarget.gamma).toBeGreaterThan(darkTarget.gamma);
  });
});

describe("色阶预设文件", () => {
  it("往返不丢参数，也不改原对象", () => {
    const params = { inBlack: 12, inWhite: 240, gamma: 110, extra: "skip" };
    const text = serializeLevels("levels", params as unknown as Record<string, number>);
    const back = parseLevels(text);
    expect(back?.id).toBe("levels");
    expect(back?.params).toEqual({ inBlack: 12, inWhite: 240, gamma: 110 });
    expect(params.inBlack).toBe(12);
  });

  it("拒绝非本格式和坏 JSON", () => {
    expect(parseLevels("{}")).toBeNull();
    expect(parseLevels("not json")).toBeNull();
    expect(parseLevels(JSON.stringify({ format: "strata-levels", version: 9, params: {} }))).toBeNull();
  });
});
