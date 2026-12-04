/**
 * Camera Raw 直方图溢出警告的纯统计测试。
 * 左上蓝三角 = 阴影剪贴，右上红三角 = 高光剪贴；没有剪贴时两个计数都为 0。
 */
import { describe, expect, it } from "vitest";
import { clippingFromStats, formatHistogramHover, type HistStats } from "../../src/ui/components/HistogramPanel";

function statsWith(bins: Partial<Record<"r" | "g" | "b", [number, number]>>): HistStats {
  const mk = (pair?: [number, number]) => {
    const a = new Uint32Array(256);
    if (pair) {
      a[pair[0]] = pair[1];
    }
    return a;
  };
  return {
    r: mk(bins.r),
    g: mk(bins.g),
    b: mk(bins.b),
    lum: new Uint32Array(256),
    max: 1,
    mean: 0,
    std: 0,
    median: 0,
    pixels: 1,
  };
}

describe("formatHistogramHover", () => {
  it("先报色阶再报三通道计数，不把计数误写成 RGB 读数", () => {
    const s = statsWith({ r: [35, 12], g: [35, 7], b: [35, 3] });
    expect(formatHistogramHover(s, 35, "色阶")).toBe("色阶:35  R:12  G:7  B:3");
  });

  it("空直方图不显示读数", () => {
    const s = statsWith({});
    s.max = 0;
    expect(formatHistogramHover(s, 0, "色阶")).toBeNull();
    expect(formatHistogramHover(null, 0, "色阶")).toBeNull();
  });
});

describe("clippingFromStats", () => {
  it("无统计数据时两个警告都关", () => {
    expect(clippingFromStats(null)).toEqual({ shadow: 0, highlight: 0 });
  });

  it("左端有像素触发阴影警告", () => {
    expect(clippingFromStats(statsWith({ b: [0, 12] })).shadow).toBe(12);
    expect(clippingFromStats(statsWith({ b: [0, 12] })).highlight).toBe(0);
  });

  it("右端有像素触发高光警告", () => {
    expect(clippingFromStats(statsWith({ r: [255, 7] })).highlight).toBe(7);
    expect(clippingFromStats(statsWith({ r: [255, 7] })).shadow).toBe(0);
  });

  it("取三通道最大值，不漏掉单通道剪贴", () => {
    const s = statsWith({ r: [255, 3], g: [0, 9], b: [255, 5] });
    expect(clippingFromStats(s)).toEqual({ shadow: 9, highlight: 5 });
  });
});
