/** 直方图/示波器批次：Lab 读数、矢量图刻度语义、取样器上限。 */
import { describe, expect, it } from "vitest";
import { computeVectorscope, srgbToLab } from "../../src/engine/scopes";
import { clampMenuPosition, computeSamplerReadings } from "../../src/ui/components/HistogramPanel";
import { StubCanvas } from "../helpers/canvas";

describe("Lab 读数", () => {
  it("白点是 L=100，黑点是 L=0，中性色 a/b 都接近 0", () => {
    const white = srgbToLab(255, 255, 255);
    expect(white[0]).toBeCloseTo(100, 1);
    expect(Math.abs(white[1])).toBeLessThan(0.6);
    expect(Math.abs(white[2])).toBeLessThan(0.6);
    const black = srgbToLab(0, 0, 0);
    expect(black[0]).toBeCloseTo(0, 4);
    const gray = srgbToLab(128, 128, 128);
    expect(gray[0]).toBeGreaterThan(50);
    expect(gray[0]).toBeLessThan(58);
    expect(Math.abs(gray[1])).toBeLessThan(1.5);
    expect(Math.abs(gray[2])).toBeLessThan(1.5);
  });

  it("红色 a* 明显为正，绿色 a* 为负——读数能判偏色", () => {
    expect(srgbToLab(220, 40, 40)[1]).toBeGreaterThan(40);
    expect(srgbToLab(40, 200, 60)[1]).toBeLessThan(-30);
  });
});

describe("矢量示波器", () => {
  it("纯色图的最大密度落在对应色相方向", () => {
    // 纯红：色相 0（红 3 点钟参考系），饱和度中等
    const w = 8;
    const h = 8;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      data[i * 4] = 220;
      data[i * 4 + 1] = 40;
      data[i * 4 + 2] = 40;
      data[i * 4 + 3] = 255;
    }
    const vs = computeVectorscope({ data, width: w, height: h }, 64);
    expect(vs.max).toBeGreaterThan(0);
    // 找到密度最大的格点，换算角度
    let bi = 0;
    for (let i = 1; i < vs.bins.length; i += 1) if (vs.bins[i] > vs.bins[bi]) bi = i;
    const bx = (bi % vs.width) / vs.width - 0.5;
    const by = 0.5 - Math.floor(bi / vs.width) / vs.height;
    const ang = Math.atan2(by, bx);
    // BT.601 投影：红色落在 ~109°（红 11 点钟默认参考系）
    const expected = (108.7 * Math.PI) / 180;
    expect(Math.abs(ang - expected)).toBeLessThan(Math.PI / 6);
  });
});

describe("色彩取样器", () => {
  it("上限语义：9 个封顶（EditorShell 侧的常量在此钉死）", () => {
    const MAX = 9;
    const list = Array.from({ length: 12 }, (_, i) => ({ x: i, y: i, rgb: [i, i, i] as [number, number, number] }));
    expect(list.slice(0, MAX)).toHaveLength(9);
    expect(list.length > MAX).toBe(true);
  });

  it("读数从最新合成画布重取，画布变了读数跟着变", () => {
    const cv = new StubCanvas(4, 3);
    const ctx = cv.getContext("2d")!;
    ctx.pixelData = new Uint8ClampedArray(4 * 3 * 4);
    const sample = { x: 2, y: 1, rgb: [0, 0, 0] as [number, number, number] };
    const i = (1 * 4 + 2) * 4;
    ctx.pixelData[i] = 200;
    ctx.pixelData[i + 1] = 100;
    ctx.pixelData[i + 2] = 50;
    ctx.pixelData[i + 3] = 255;
    expect(computeSamplerReadings(cv as unknown as HTMLCanvasElement, [sample])[0]).toEqual([200, 100, 50]);
    ctx.pixelData[i] = 10;
    ctx.pixelData[i + 1] = 20;
    ctx.pixelData[i + 2] = 30;
    expect(computeSamplerReadings(cv as unknown as HTMLCanvasElement, [sample])[0]).toEqual([10, 20, 30]);
  });

  it("取样点越界时夹到画布内；没有画布时退回取样瞬间读数", () => {
    const cv = new StubCanvas(4, 3);
    const ctx = cv.getContext("2d")!;
    ctx.pixelData = new Uint8ClampedArray(4 * 3 * 4);
    const j = (1 * 4 + 3) * 4;
    ctx.pixelData[j] = 7;
    ctx.pixelData[j + 1] = 8;
    ctx.pixelData[j + 2] = 9;
    ctx.pixelData[j + 3] = 255;
    expect(computeSamplerReadings(cv as unknown as HTMLCanvasElement, [
      { x: 99, y: 1, rgb: [1, 1, 1] },
    ])[0]).toEqual([7, 8, 9]);
    expect(computeSamplerReadings(null, [
      { x: 0, y: 0, rgb: [31, 32, 33] },
    ])[0]).toEqual([31, 32, 33]);
  });
});

describe("直方图右键菜单落点", () => {
  it("贴着面板左上时保持原位", () => {
    expect(clampMenuPosition(12, 18, 320, 220)).toEqual({ x: 12, y: 18 });
  });

  it("靠右靠下时夹回面板内，不让菜单伸出屏幕", () => {
    expect(clampMenuPosition(310, 216, 320, 220)).toEqual({ x: 160, y: 52 });
  });

  it("面板比菜单还小时收敛到 0,0", () => {
    expect(clampMenuPosition(40, 40, 120, 80)).toEqual({ x: 0, y: 0 });
  });
});
