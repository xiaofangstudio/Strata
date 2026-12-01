/**
 * 历史记录画笔真值测试。
 *
 * PS 双曲线磨皮的关键收尾：整层表面模糊后，用历史记录画笔把眼睛、眉毛、
 * 发丝这些该保持锐利的细节从「模糊前的历史步」按同坐标刷回来。
 *
 * 核心混色抽成纯函数 historyBrushMix，钉死它和仿制图章 / 修复画笔的区别：
 * 同坐标、不偏移、不按低频对齐，纯按覆盖率混回历史像素。
 */
import { describe, expect, it } from "vitest";
import { historyBrushMix } from "../../src/engine/retouch";

describe("historyBrushMix", () => {
  it("覆盖率 0 时完全保持当前像素（刷过边缘的渐变区）", () => {
    const out = historyBrushMix([128, 64, 32, 255], [220, 10, 30, 255], 0);
    expect(out).toEqual([128, 64, 32, 255]);
  });

  it("覆盖率 1 时完全还原历史像素", () => {
    const out = historyBrushMix([128, 128, 128, 255], [220, 40, 30, 255], 1);
    expect(out).toEqual([220, 40, 30, 255]);
  });

  it("覆盖率 0.5 时是历史与当前的中间值", () => {
    const out = historyBrushMix([0, 0, 0, 200], [200, 100, 50, 100], 0.5);
    expect(out[0]).toBe(100);
    expect(out[1]).toBe(50);
    expect(out[2]).toBe(25);
    expect(out[3]).toBe(150); // alpha 也按覆盖率混
  });

  it("同坐标语义：红像素只在历史也是红的地方被还原，不会搬到别处", () => {
    // 模拟表面模糊把整层刷成灰 128，历史快照左半红、右半蓝
    const blurred = [128, 128, 128, 255];
    const leftHist = [220, 30, 30, 255]; // 左半：红
    const rightHist = [30, 30, 220, 255]; // 右半：蓝
    const left = historyBrushMix(blurred, leftHist, 1);
    const right = historyBrushMix(blurred, rightHist, 1);
    expect(left[0]).toBeGreaterThan(left[2]); // 左半刷回红
    expect(right[2]).toBeGreaterThan(right[0]); // 右半刷回蓝
  });

  it("反复涂抹不越界：weight 被夹在 0–1", () => {
    expect(historyBrushMix([10, 10, 10, 10], [250, 250, 250, 250], 5)).toEqual([
      250, 250, 250, 250,
    ]);
    expect(historyBrushMix([10, 10, 10, 10], [250, 250, 250, 250], -3)).toEqual([
      10, 10, 10, 10,
    ]);
  });
});
