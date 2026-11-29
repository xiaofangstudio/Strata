import { describe, expect, it } from "vitest";
import {
  cumulativeLengths,
  layoutOnPath,
  pointAtLength,
  type PathPoint,
} from "../../src/engine/textOnPath";

const line: PathPoint[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
];

describe("沿路径排版文字", () => {
  it("累计弧长与按弧长反查点、切线角正确", () => {
    const square: PathPoint[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    const cum = cumulativeLengths(square);
    expect(cum).toEqual([0, 10, 20]);
    expect(pointAtLength(square, cum, 5)).toEqual({ x: 5, y: 0, angle: 0 });
    const mid = pointAtLength(square, cum, 15)!;
    expect(mid.x).toBeCloseTo(10, 6);
    expect(mid.y).toBeCloseTo(5, 6);
    expect(mid.angle).toBeCloseTo(Math.PI / 2, 6);
    // 越界钳在端点，不给 NaN
    expect(pointAtLength(square, cum, 999)!.x).toBe(10);
    expect(pointAtLength(square, cum, -10)!.x).toBe(0);
    expect(pointAtLength([], [], 5)).toBeNull();
  });

  it("逐字沿路径推进并按切线旋转；字距与起点比例真实生效", () => {
    const chars = ["A", "B", "C"];
    const widths = [20, 20, 20];
    const glyphs = layoutOnPath(chars, widths, line, 0, 0);
    expect(glyphs.map((g) => g.ch)).toEqual(chars);
    expect(glyphs.map((g) => g.x)).toEqual([10, 30, 50]);
    expect(glyphs.every((g) => g.y === 0)).toBe(true);
    expect(glyphs.every((g) => Math.abs(g.angle) < 1e-9)).toBe(true);

    const spaced = layoutOnPath(chars, widths, line, 0.5, 10);
    // 起点 50，首字中心 60，后续每次推进 30；第三字越过路径末端会钳在端点
    expect(spaced.map((g) => g.x)).toEqual([60, 90, 100]);
  });

  it("翻转到路径另一侧时角度旋转 180°，圆路径上字形方向连续变化", () => {
    const flipped = layoutOnPath(["A", "B"], [10, 10], line, 0, 0, true);
    expect(flipped[0].angle).toBeCloseTo(Math.PI, 6);

    const circle: PathPoint[] = Array.from({ length: 25 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return { x: Math.cos(a) * 50, y: Math.sin(a) * 50 };
    });
    const around = layoutOnPath(["A", "B", "C", "D"], [12, 12, 12, 12], circle, 0.25, 0);
    expect(around).toHaveLength(4);
    // 从 (50,0) 起逆时针采样，1/4 处切线指向左侧，角度 ≈ -π；后面各字继续变化
    expect(around[0].angle).toBeCloseTo(-Math.PI, 0);
    expect(new Set(around.map((g) => g.angle.toFixed(2))).size).toBe(4);
  });

  it("空内容与退化路径不产生字形，不给 NaN", () => {
    expect(layoutOnPath([], [], line)).toEqual([]);
    expect(layoutOnPath(["A"], [10], [{ x: 1, y: 1 }])).toEqual([]);
    expect(layoutOnPath(["A"], [10], [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])).toEqual([]);
  });
});
