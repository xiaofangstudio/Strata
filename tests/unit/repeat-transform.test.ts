/**
 * 重复变换（Ctrl+Shift+T / Ctrl+Alt+Shift+T）真值测试。
 *
 * 立体字厚度堆叠、万花筒放射对称都靠它：每次记住上一步的缩放/旋转/位移
 * 增量，重复时把增量再叠一次。「并复制」则先复制层再变换，原层保留。
 */
import { describe, expect, it } from "vitest";
import {
  applyFreeTransformNumeric,
  freeTransformNumeric,
  repeatTransformStep,
  type FreeTransform,
  type TransformStep,
} from "../../src/core/transform";

const base = (over: Partial<FreeTransform> = {}): FreeTransform => ({
  layerId: "L1",
  src: null as unknown as HTMLCanvasElement, // 纯数学测试不碰像素
  cx: 100,
  cy: 100,
  w: 200,
  h: 200,
  angle: 0,
  flipH: false,
  flipV: false,
  ...over,
});

const step = (over: Partial<TransformStep> = {}): TransformStep => ({
  sx: 1,
  sy: 1,
  dAngle: 0,
  flipH: false,
  flipV: false,
  ...over,
});

describe("repeatTransformStep", () => {
  it("缩放相乘：重复两次得到平方缩放", () => {
    const s = step({ sx: 1.01, sy: 1.02 });
    const once = repeatTransformStep(base(), s);
    const twice = repeatTransformStep(once, s);
    expect(once.w).toBeCloseTo(202, 6);
    expect(once.h).toBeCloseTo(204, 6);
    expect(twice.w).toBeCloseTo(204.02, 4);
    expect(twice.h).toBeCloseTo(208.08, 4);
  });

  it("角度相加：每次 22.5°，16 次转满 360°", () => {
    const s = step({ dAngle: 22.5 });
    let t = base();
    for (let i = 0; i < 16; i += 1) t = repeatTransformStep(t, s);
    expect(t.angle).toBeCloseTo(360, 6); // 万花筒的 16 片放射对称
  });

  it("位移累加：逐次平移堆出立体字厚度", () => {
    const s = step({ dx: 2, dy: -1 });
    const once = repeatTransformStep(base(), s);
    const twice = repeatTransformStep(once, s);
    expect(once.cx).toBe(102);
    expect(once.cy).toBe(99);
    expect(twice.cx).toBe(104);
    expect(twice.cy).toBe(98);
  });

  it("翻转异或：同一翻转做两次回到原状", () => {
    const s = step({ flipH: true, flipV: true });
    const once = repeatTransformStep(base(), s);
    expect(once.flipH).toBe(true);
    expect(once.flipV).toBe(true);
    const twice = repeatTransformStep(once, s);
    expect(twice.flipH).toBe(false);
    expect(twice.flipV).toBe(false);
  });

  it("不修改入参（纯函数，撤销栈与 diff 安全）", () => {
    const b = base();
    const s = step({ sx: 1.5, dAngle: 30, dx: 5 });
    const snapshot = { ...b };
    repeatTransformStep(b, s);
    expect(b).toEqual(snapshot);
  });

  it("全零增量是恒等变换", () => {
    const t = repeatTransformStep(base(), step());
    expect(t.w).toBe(200);
    expect(t.h).toBe(200);
    expect(t.angle).toBe(0);
    expect(t.cx).toBe(100);
    expect(t.cy).toBe(100);
    expect(t.flipH).toBe(false);
    expect(t.flipV).toBe(false);
  });
});


describe("自由变换数值栏", () => {
  it("角度在内部用弧度、界面显示度", () => {
    const t = base({ w: 123.456, h: 80.04, angle: Math.PI / 4, flipH: true });
    const n = freeTransformNumeric(t);
    expect(n.w).toBe(123.5);
    expect(n.h).toBe(80);
    expect(n.angle).toBe(45);
    expect(n.flipH).toBe(true);
    expect(n.flipV).toBe(false);
  });

  it("数值输入写回浮层：角度转弧度、宽高夹到至少 1、翻转独立", () => {
    const t = base();
    applyFreeTransformNumeric(t, { w: 0, h: 320.55, angle: 90, flipV: true });
    expect(t.w).toBe(1);
    expect(t.h).toBe(320.55);
    expect(t.angle).toBeCloseTo(Math.PI / 2, 6);
    expect(t.flipH).toBe(false);
    expect(t.flipV).toBe(true);
    applyFreeTransformNumeric(t, { flipH: true, flipV: false, angle: -45 });
    expect(t.flipH).toBe(true);
    expect(t.flipV).toBe(false);
    expect(t.angle).toBeCloseTo(-Math.PI / 4, 6);
  });
});
