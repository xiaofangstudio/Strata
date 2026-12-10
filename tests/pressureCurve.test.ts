import { describe, expect, it } from "vitest";
import {
  CURVE_PRESETS,
  evalCurve,
  normalizePoints,
  curvePressure,
  readCurvePoints,
} from "../src/engine/input/pressureCurve";

describe("压感曲线", () => {
  it("线性预设等价于透传", () => {
    const pts = CURVE_PRESETS[0].points;
    for (let i = 0; i <= 10; i += 1) {
      const p = i / 10;
      expect(evalCurve(pts, p)).toBeCloseTo(p, 3);
    }
  });

  it("所有预设都是单调不减的", () => {
    for (const preset of CURVE_PRESETS) {
      let prev = -1;
      for (let i = 0; i <= 50; i += 1) {
        const y = evalCurve(preset.points, i / 50);
        expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
        prev = y;
      }
    }
  });

  it("硬朗曲线把前段压力压低、轻柔抬高", () => {
    const hard = evalCurve(CURVE_PRESETS.find((p) => p.id === "hard")!.points, 0.3);
    const soft = evalCurve(CURVE_PRESETS.find((p) => p.id === "soft")!.points, 0.3);
    expect(hard).toBeLessThan(0.2);
    expect(soft).toBeGreaterThan(0.4);
  });

  it("规范化会补首尾并排序", () => {
    const pts = normalizePoints([
      { x: 0.6, y: 0.7 },
      { x: 0.2, y: 0.1 },
    ]);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 1, y: 1 });
    expect(pts[1].x).toBeCloseTo(0.2, 5);
  });

  it("极端输入被夹到 0..1", () => {
    expect(evalCurve(CURVE_PRESETS[2].points, -5)).toBe(0);
    expect(evalCurve(CURVE_PRESETS[2].points, 5)).toBe(1);
  });

  it("无存储时回落到线性", () => {
    const pts = readCurvePoints();
    expect(pts.length).toBeGreaterThanOrEqual(2);
    expect(curvePressure(0)).toBe(0);
    expect(curvePressure(1)).toBeCloseTo(1, 3);
  });
});
