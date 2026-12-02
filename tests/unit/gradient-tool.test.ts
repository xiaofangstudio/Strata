/**
 * 渐变工具的解析几何：五种类型的进度 t 与 alpha 解析。
 * 渲染本身走 Canvas stub 光栅化不了，这里验证的是数学——t 曲线对不对，
 * PS 的五种渐变形状就全对。
 */
import { describe, expect, it } from "vitest";
import { gradientT, rgbaQuad } from "../../src/engine/paint";

// 基准：从 (0,0) 拖到 (100,0)，长度 100，方向 +x
const VX = 100;
const VY = 0;
const LEN = 100;
const INV = 1 / (LEN * LEN);
const BASE = Math.atan2(VY, VX);

describe("gradientT 五种类型", () => {
  it("线性：投影位置就是进度", () => {
    expect(gradientT("linear", 0, 0, VX, VY, LEN, INV, BASE)).toBe(0);
    expect(gradientT("linear", 100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("linear", 50, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
    // 垂直方向不改变线性进度
    expect(gradientT("linear", 50, 30, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
    // 起点之后夹到 0
    expect(gradientT("linear", -20, 0, VX, VY, LEN, INV, BASE)).toBe(0);
  });

  it("径向：到起点的距离决定进度", () => {
    expect(gradientT("radial", 0, 0, VX, VY, LEN, INV, BASE)).toBe(0);
    expect(gradientT("radial", 100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("radial", 0, 50, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
  });

  it("对称：以起点为轴镜像", () => {
    expect(gradientT("reflected", 50, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
    expect(gradientT("reflected", -50, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
    expect(gradientT("reflected", 100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("reflected", -100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
  });

  it("菱形：切比雪夫距离，(100,0) 与 (0,100) 都是 1", () => {
    expect(gradientT("diamond", 100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("diamond", 0, 100, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("diamond", 0, -100, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    expect(gradientT("diamond", 50, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(0.5);
  });

  it("角度：起点方向 0，正对侧 1，再转回去回落到 0", () => {
    expect(gradientT("angle", 100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(0);
    expect(gradientT("angle", -100, 0, VX, VY, LEN, INV, BASE)).toBeCloseTo(1);
    // 逆时针 90°（屏幕坐标 y 向下，atan2 -90° 是 -y 方向）≈ 0.5
    const up = gradientT("angle", 0, -100, VX, VY, LEN, INV, BASE);
    expect(up).toBeCloseTo(0.5);
  });
});

describe("rgbaQuad（透明区域）", () => {
  it("6 位 hex alpha 为 255", () => {
    expect(rgbaQuad("#ff6b35")).toEqual([255, 107, 53, 255]);
  });
  it("8 位 hex 解析出 alpha", () => {
    expect(rgbaQuad("#ff6b3580")).toEqual([255, 107, 53, 128]);
  });
  it("3 位短写展开", () => {
    expect(rgbaQuad("#f0a")).toEqual([255, 0, 170, 255]);
  });
  it("非法输入退回黑色不透明", () => {
    expect(rgbaQuad("not-a-color")).toEqual([0, 0, 0, 255]);
  });
});
