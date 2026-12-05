/**
 * 形状描边选项真值测试：类型 / 对齐 / 端点 / 角点 / 虚线间隙。
 * 这些参数来自 PS 形状工具选项栏截图，不能只是 UI 摆设。
 */
import { describe, expect, it } from "vitest";
import { StubCanvas, StubContext2D } from "../helpers/canvas";
import { DEFAULT_SHAPE, drawShape, type ShapePaint } from "../../src/engine/shapes";

function paint(patch: Partial<ShapePaint> = {}): ShapePaint {
  return {
    kind: "rect",
    a: { x: 10, y: 10 },
    b: { x: 70, y: 50 },
    fill: false,
    stroke: true,
    strokeWidth: 4,
    fillColor: "#ff0000",
    strokeColor: "#00ff00",
    ...patch,
  };
}

function draw(s: ShapePaint): { cv: StubCanvas; ctx: StubContext2D } {
  const cv = new StubCanvas(100, 100);
  const ctx = cv.getContext("2d") as StubContext2D;
  expect(drawShape(cv as unknown as HTMLCanvasElement, s)).toBe(true);
  return { cv, ctx };
}

describe("形状描边默认值", () => {
  it("默认实线 / 居中 / 圆头圆角，虚线长度与间隙可用", () => {
    expect(DEFAULT_SHAPE.strokeType).toBe(0);
    expect(DEFAULT_SHAPE.strokeAlign).toBe(0);
    expect(DEFAULT_SHAPE.lineCap).toBe(1);
    expect(DEFAULT_SHAPE.lineJoin).toBe(1);
    expect(DEFAULT_SHAPE.dashLength).toBeGreaterThan(0);
    expect(DEFAULT_SHAPE.gapLength).toBeGreaterThan(0);
  });
});

describe("描边类型与角点端点", () => {
  it("实线清空虚线，虚线按长度/间隙写入，点线用短线圆点", () => {
    expect(draw(paint({ strokeType: 0 })).ctx.lineDash).toEqual([]);
    expect(draw(paint({ strokeType: 1, dashLength: 9, gapLength: 5 })).ctx.lineDash).toEqual([9, 5]);
    const dots = draw(paint({ strokeType: 2, gapLength: 7 })).ctx.lineDash;
    expect(dots[0]).toBeLessThanOrEqual(2);
    expect(dots[1]).toBe(7);
  });

  it("平头 / 方头与斜接 / 斜角都落到 Canvas 状态", () => {
    const a = draw(paint({ lineCap: 0, lineJoin: 0 })).ctx;
    expect(a.lineCap).toBe("butt");
    expect(a.lineJoin).toBe("miter");
    const b = draw(paint({ lineCap: 2, lineJoin: 2 })).ctx;
    expect(b.lineCap).toBe("square");
    expect(b.lineJoin).toBe("bevel");
    const c = draw(paint({ lineCap: 1, lineJoin: 1 })).ctx;
    expect(c.lineCap).toBe("round");
    expect(c.lineJoin).toBe("round");
  });
});

describe("描边对齐", () => {
  it("居中时不做裁剪，线宽原样", () => {
    const ctx = draw(paint({ strokeAlign: 0, strokeWidth: 6 })).ctx;
    expect(ctx.calls).not.toContain("clip");
    expect(ctx.lineWidth).toBe(6);
  });

  it("内侧 / 外侧都用路径裁剪，并把描边加宽一倍", () => {
    for (const align of [1, 2]) {
      const ctx = draw(paint({ strokeAlign: align, strokeWidth: 6 })).ctx;
      expect(ctx.calls).toContain("clip");
      expect(ctx.lineWidth).toBe(12);
    }
  });

  it("开放直线只支持居中，不裁剪", () => {
    const ctx = draw(
      paint({ kind: "line", strokeAlign: 2, strokeWidth: 6, b: { x: 70, y: 50 } }),
    ).ctx;
    expect(ctx.calls).not.toContain("clip");
    expect(ctx.lineWidth).toBe(6);
  });
});
