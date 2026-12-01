import { describe, it, expect } from "vitest";
import { curveFromPencil, curveIsIdentity, gridLines, setPointFrom255, to255 } from "../../src/core/curveTools";

describe("曲线工具内核", () => {
  it("铅笔笔画抽成有序点集，同 X 取最后一个样本", () => {
    const pts = curveFromPencil(
      [{ x: 0.2, y: 0.3 }, { x: 0.2, y: 0.7 }, { x: 0.5, y: 0.4 }, { x: 0.8, y: 0.9 }],
      0.1,
    );
    expect(pts.length).toBeGreaterThan(0);
    for (let i = 1; i < pts.length; i += 1) expect(pts[i].x).toBeGreaterThan(pts[i - 1].x);
    const at2 = pts.find((p) => Math.abs(p.x - 0.2) < 1e-6)!;
    expect(at2.y).toBeCloseTo(0.7, 2);
  });

  it("空笔画返回空点集", () => {
    expect(curveFromPencil([])).toEqual([]);
  });

  it("数值框：端点 X 锁定，中间点 X 夹在邻居之间", () => {
    const pts = [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }];
    expect(setPointFrom255(pts, 0, "x", 200)[0].x).toBe(0);
    expect(setPointFrom255(pts, 2, "x", 20)[2].x).toBe(1);
    const mid = setPointFrom255(pts, 1, "x", 255)[1].x;
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(0.5);
  });

  it("数值框：Y 按 0–255 精确映射", () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    expect(setPointFrom255(pts, 0, "y", 128)[0].y).toBeCloseTo(128 / 255, 5);
    expect(to255(1)).toBe(255);
    expect(to255(0)).toBe(0);
  });

  it("恒等判定与网格档位", () => {
    expect(curveIsIdentity([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(true);
    expect(curveIsIdentity([{ x: 0, y: 0 }, { x: 0.5, y: 0.8 }, { x: 1, y: 1 }])).toBe(false);
    expect(gridLines(0)).toEqual([]);
    expect(gridLines(1)).toEqual([0.25, 0.5, 0.75]);
    expect(gridLines(2).length).toBe(15);
  });
});
