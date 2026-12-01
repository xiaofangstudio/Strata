import { describe, it, expect } from "vitest";
import {
  MIXER_PRESETS,
  mixerHasClipping,
  mixerMatrixRows,
  mixerMonoPatch,
  mixerOutputPatch,
  mixerPreset,
  mixerTotal,
} from "../../src/core/channelMixerPresets";

describe("通道混合器预设与总计", () => {
  it("六款黑白滤镜预设齐全，红外线是 -70/+200/-30", () => {
    expect(MIXER_PRESETS.length).toBe(6);
    expect(mixerPreset("infrared").weights).toEqual([-70, 200, -30]);
    expect(mixerPreset("不存在").id).toBe("infrared");
  });

  it("单色补丁让三行输出源权重完全一致", () => {
    const patch = mixerMonoPatch([-70, 200, -30], 10);
    expect(patch.rr).toBe(-70);
    expect(patch.gr).toBe(-70);
    expect(patch.br).toBe(-70);
    expect(patch.gg).toBe(200);
    expect(patch.bc).toBe(10);
  });

  it("选输出通道时：该通道源=100，其余=0", () => {
    const patch = mixerOutputPatch(1, 5);
    expect(patch.gr).toBe(0);
    expect(patch.gg).toBe(100);
    expect(patch.gb).toBe(0);
    expect(patch.gc).toBe(5);
    // 别的输出行不出现在补丁里 —— 调用方 {...旧参数, ...patch} 时原样保留
    expect(patch.rr).toBeUndefined();
    expect(Object.keys(patch).sort()).toEqual(["gb", "gc", "gg", "gr"]);
  });

  it("单色矩阵：三行 RGB 输出行相同，alpha 行保持", () => {
    const patch = mixerMonoPatch([50, 30, 20], 0);
    const rows = mixerMatrixRows(patch, true);
    expect(rows.length).toBe(20);
    expect(rows.slice(0, 5)).toEqual(rows.slice(5, 10));
    expect(rows.slice(5, 10)).toEqual(rows.slice(10, 15));
    expect(rows.slice(16, 20)).toEqual([0, 0, 1, 0]);
  });

  it("总计只对源通道求和，不含常数", () => {
    const p = { rr: 60, rg: 50, rb: 40, rc: 100 };
    expect(mixerTotal(p, "r")).toBe(150);
    expect(mixerHasClipping(p)).toBe(true);
    expect(mixerHasClipping({ rr: 30, rg: 30, rb: 40 })).toBe(false);
  });
});
