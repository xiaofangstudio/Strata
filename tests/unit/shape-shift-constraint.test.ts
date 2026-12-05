/**
 * Shift 约束（标准化）真值测试：直线 45° 吸附、矩形→正方、椭圆→正圆。
 * 这是全应用统一的「按住 Shift = 标准化」手感的一部分，不许悄悄退化。
 */
import { describe, expect, it } from "vitest";
import { constrainEnd, type ShapePaint } from "../../src/engine/shapes";

const shape = (kind: ShapePaint["kind"], a: { x: number; y: number }, b: { x: number; y: number }): ShapePaint => ({
  kind,
  a,
  b,
  fill: true,
  stroke: false,
  strokeWidth: 0,
  fillColor: "#000000",
  strokeColor: "#000000",
});

describe("Shift 约束", () => {
  it("直线吸附到 45° 的整数倍，长度不变", () => {
    const s = shape("line", { x: 0, y: 0 }, { x: 100, y: 58 });
    const b = constrainEnd(s, true);
    // 30° → 吸附到 45°（|30-45|=15 < |30-0|=30），长度保持 94.87
    expect(Math.round((Math.atan2(b.y, b.x) * 180) / Math.PI)).toBe(45);
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(Math.hypot(100, 58), 6);
    expect(b.x).toBeCloseTo(b.y, 6);
    // 已是 45° 的直线不动
    const d = shape("line", { x: 0, y: 0 }, { x: 50, y: 50 });
    const b2 = constrainEnd(d, true);
    expect(b2.x).toBeCloseTo(50, 6);
    expect(b2.y).toBeCloseTo(50, 6);
  });

  it("矩形 → 正方（取较长边），椭圆 → 正圆", () => {
    const r = shape("rect", { x: 0, y: 0 }, { x: 120, y: 60 });
    const rb = constrainEnd(r, true);
    // 取较长边 120 → 正方
    expect(rb.x).toBe(120);
    expect(rb.y).toBe(120);
    const r2 = shape("rect", { x: 0, y: 0 }, { x: -60, y: -100 });
    const rb2 = constrainEnd(r2, true);
    expect(rb2.x).toBe(-100);
    expect(rb2.y).toBe(-100);
    const e = shape("ellipse", { x: 10, y: 10 }, { x: 210, y: 110 });
    const eb = constrainEnd(e, true);
    // 取较长边 200 → 正圆
    expect(eb.x).toBe(210);
    expect(eb.y).toBe(210);
  });

  it("不按 Shift 时终点原样返回", () => {
    const s = shape("rect", { x: 0, y: 0 }, { x: 33, y: 77 });
    expect(constrainEnd(s, false)).toEqual({ x: 33, y: 77 });
  });
});
