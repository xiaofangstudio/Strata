/**
 * 拾色器三角几何的单测。
 *
 * 盯的就是用户报的那个手感问题：拖动时颜色必须"跟着手走"，
 * 所以除了顶点映射，重点验 pointToSV / svToPoint 互为逆运算 ——
 * 顺带覆盖每一个色相角，避免"某个角度下整体转圈"这种只在特定色相出现的坑。
 */
import { describe, expect, it } from "vitest";
import {
  barycentric,
  hitZone,
  pointToHue,
  pointToSV,
  svToPoint,
  wheelGeom,
} from "../src/ui/components/colorWheelGeom";

const SIZE = 158;

describe("wheelGeom 顶点", () => {
  it("三个顶点按色相转，半径分别对应白/黑/色相", () => {
    const g = wheelGeom(SIZE, 0);
    expect(g.white.x).toBeLessThan(g.c);
    expect(g.white.y).toBeLessThan(g.c);
    expect(g.black.x).toBeLessThan(g.c);
    expect(g.black.y).toBeGreaterThan(g.c);
    expect(g.hue.x).toBeGreaterThan(g.c);
    expect(Math.abs(g.hue.y - g.c)).toBeLessThan(1e-9);
  });

  it("色相转 90° 后色相顶点落在正上方", () => {
    const g = wheelGeom(SIZE, 90);
    expect(Math.abs(g.hue.x - g.c)).toBeLessThan(1e-6);
    expect(g.hue.y).toBeLessThan(g.c);
  });
});

describe("pointToSV", () => {
  for (const hue of [0, 37, 90, 143, 210, 300, 359]) {
    it(`hue=${hue}：三个顶点分别映射到 白 / 黑 / 纯色`, () => {
      const g = wheelGeom(SIZE, hue);
      const white = pointToSV(g, g.white);
      expect(white.s).toBeLessThan(0.001);
      expect(white.v).toBeGreaterThan(0.999);

      const black = pointToSV(g, g.black);
      expect(black.v).toBeLessThan(0.001);

      const hueC = pointToSV(g, g.hue);
      expect(hueC.s).toBeGreaterThan(0.999);
      expect(hueC.v).toBeGreaterThan(0.999);
    });
  }

  it("圆心是偏亮的中灰（不是纯白也不是纯黑）", () => {
    const g = wheelGeom(SIZE, 0);
    const { s, v } = pointToSV(g, { x: g.c, y: g.c });
    expect(v).toBeGreaterThan(0.6);
    expect(v).toBeLessThan(0.72);
    expect(s).toBeGreaterThan(0.4);
    expect(s).toBeLessThan(0.55);
  });

  it("三角外的点会投影到边，不会跳成白色", () => {
    const g = wheelGeom(SIZE, 0);
    const outside = { x: g.white.x - 10, y: g.white.y };
    const { v } = pointToSV(g, outside);
    expect(v).toBeGreaterThan(0.8);
  });
});

describe("svToPoint 是 pointToSV 的逆运算", () => {
  for (const hue of [0, 61, 120, 200, 288]) {
    it(`hue=${hue}：任意内部点往返误差 < 1px`, () => {
      const g = wheelGeom(SIZE, hue);
      const samples = [
        { x: 0.2, y: 0.2 },
        { x: 0.5, y: 0.5 },
        { x: 0.8, y: 0.1 },
        { x: 0.1, y: 0.9 },
        { x: 0.95, y: 0.05 },
        { x: 0.33, y: 0.77 },
      ];
      for (const s of samples) {
        const p = svToPoint(g, s.x, s.y);
        const back = pointToSV(g, p);
        expect(Math.abs(back.s - s.x)).toBeLessThan(0.002);
        expect(Math.abs(back.v - s.y)).toBeLessThan(0.002);
        const p2 = svToPoint(g, back.s, back.v);
        expect(Math.hypot(p2.x - p.x, p2.y - p.y)).toBeLessThan(1);
      }
    });
  }
});

describe("重心坐标与命中区", () => {
  it("重心权重和为 1", () => {
    const g = wheelGeom(SIZE, 42);
    const [w, k, h] = barycentric({ x: g.c, y: g.c }, g.white, g.black, g.hue);
    expect(w + k + h).toBeCloseTo(1, 6);
    expect(w).toBeGreaterThan(0);
    expect(k).toBeGreaterThan(0);
    expect(h).toBeGreaterThan(0);
  });

  it("环带判环、中间空档判三角、圆外返回 null", () => {
    const g = wheelGeom(SIZE, 0);
    expect(hitZone(g, { x: g.c, y: g.c })).toBe("tri");
    expect(hitZone(g, { x: g.c + (g.rInner + g.rOuter) / 2, y: g.c })).toBe("ring");
    expect(hitZone(g, { x: 0, y: 0 })).toBe(null);
  });

  it("色相角：右侧 0°，上方 90°", () => {
    const g = wheelGeom(SIZE, 0);
    expect(pointToHue(g, { x: g.c + 10, y: g.c })).toBeCloseTo(0, 4);
    expect(pointToHue(g, { x: g.c, y: g.c - 10 })).toBeCloseTo(90, 4);
    expect(pointToHue(g, { x: g.c - 10, y: g.c })).toBeCloseTo(180, 4);
  });
});
