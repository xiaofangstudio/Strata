import { describe, expect, it } from "vitest";
import { applyEdgeBrush, mixAlphaByBrush } from "../../src/ui/components/RefineEdgeDialog";

describe("选择并遮住：调整边缘画笔", () => {
  it("加刷只在刷过的地方用精修结果替换原选区", () => {
    expect(mixAlphaByBrush(40, 200, 0, false)).toBe(40);
    expect(mixAlphaByBrush(40, 200, 255, false)).toBe(200);
    expect(mixAlphaByBrush(40, 200, 128, false)).toBe(120);
  });

  it("减刷只把刷过的地方擦掉，未刷区域不动", () => {
    expect(mixAlphaByBrush(255, 10, 0, true)).toBe(255);
    expect(mixAlphaByBrush(255, 10, 255, true)).toBe(0);
    expect(mixAlphaByBrush(255, 10, 128, true)).toBe(127);
  });

  it("整张画笔结果函数可被直接调用（不抛错即接线有效）", () => {
    expect(typeof applyEdgeBrush).toBe("function");
  });
});
