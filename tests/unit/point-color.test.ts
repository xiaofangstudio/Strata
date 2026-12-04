/** Camera Raw 点颜色 / 曲线通道 / 目标调整控件测试。 */
import { describe, expect, it } from "vitest";
import {
  newPointColorSample,
  pointColorFromField,
  pointColorFromLumBar,
  pointColorMaskAlpha,
  pointColorWeight,
  type PointColorSample,
} from "../../src/engine/algos/pointColor";
import { applyParametricCurve } from "../../src/engine/algos/parametricCurve";
import { applyPixelAdjust } from "../../src/engine/adjustPixels";
import { cloneAdjust, newAdjustState } from "../../src/core/layer";
import { sanitizeParams } from "../../src/core/cameraRawPresets";

type Buf = { data: Uint8ClampedArray; width: number; height: number };

function buf(px: [number, number, number][]): Buf {
  const data = new Uint8ClampedArray(px.length * 4);
  px.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  return { data, width: px.length, height: 1 };
}

const baseOpt = {
  highlights: 0, lights: 0, darks: 0, shadows: 0,
  split1: 25, split2: 50, split3: 75, refineSaturation: 100,
};

describe("点颜色", () => {
  it("默认样本是可见的，范围 50", () => {
    const s = newPointColorSample([200, 90, 60]);
    expect(s.visible).toBe(true);
    expect(s.range).toBe(50);
    expect(s.hue).toBe(0);
  });

  it("权重在取样色最高，远离的色接近 0", () => {
    const s = newPointColorSample([220, 40, 40]);
    const near = pointColorWeight(0.02, 0.85, 0.5, s);
    const far = pointColorWeight(0.6, 0.85, 0.5, s);
    expect(near).toBeGreaterThan(0.2);
    expect(far).toBeLessThan(0.01);
  });

  it("范围越大影响越宽，范围叠加是真 alpha 面", () => {
    const narrow = { ...newPointColorSample([220, 40, 40]), range: 5 };
    const wide = { ...narrow, range: 95 };
    const px = buf([[220, 40, 40], [180, 80, 70], [40, 80, 220]]);
    const a = pointColorMaskAlpha(3, 1, px, narrow);
    const b = pointColorMaskAlpha(3, 1, px, wide);
    expect(a[3]).toBeGreaterThan(0);
    expect(b[7]).toBeGreaterThan(a[7]);
    expect(b[11]).toBe(0);
  });

  it("色相/饱和度/明亮度滑杆真改取样范围内的像素", () => {
    const sample: PointColorSample = {
      ...newPointColorSample([220, 40, 40]),
      hue: 40,
      saturation: 20,
      luminance: 10,
    };
    const img = buf([[220, 40, 40], [40, 80, 220]]);
    const before = Array.from(img.data);
    const st = newAdjustState("cameraraw");
    st.pointColors = [sample];
    applyPixelAdjust(st, img as unknown as ImageData);
    expect(Array.from(img.data)).not.toEqual(before);
    expect(img.data[8]).toBe(before[8]); // 蓝色不在红色样本范围内
  });

  it("变量负值把范围内颜色向样本拉齐", () => {
    const img = buf([[220, 40, 40], [190, 60, 55]]);
    const plain: PointColorSample = { ...newPointColorSample([220, 40, 40]), range: 90 };
    const pulled: PointColorSample = { ...plain, variance: -100 };
    const a = buf([[220, 40, 40], [190, 60, 55]]);
    const b = buf([[220, 40, 40], [190, 60, 55]]);
    const st = newAdjustState("cameraraw");
    st.pointColors = [plain];
    applyPixelAdjust(st, a as unknown as ImageData);
    st.pointColors = [pulled];
    applyPixelAdjust(st, b as unknown as ImageData);
    expect(Array.from(a.data)).not.toEqual(Array.from(b.data));
  });

  it("隐藏的样本不生效，深拷贝不共享样本引用", () => {
    const st = newAdjustState("cameraraw");
    st.pointColors = [newPointColorSample([220, 40, 40])];
    const cp = cloneAdjust(st);
    expect(cp.pointColors).not.toBe(st.pointColors);
    cp.pointColors![0].hue = 99;
    expect(st.pointColors![0].hue).toBe(0);

    const img = buf([[220, 40, 40]]);
    st.pointColors[0].visible = false;
    st.pointColors[0].hue = 60;
    const before = Array.from(img.data);
    applyPixelAdjust(st, img as unknown as ImageData);
    expect(Array.from(img.data)).toEqual(before);
  });
});

describe("点颜色窗格拖动映射", () => {
  it("色域窗格横轴色相、纵轴饱和度，边缘夹取", () => {
    expect(pointColorFromField(0.5, 0.5)).toEqual({ hue: 0, saturation: 50 });
    expect(pointColorFromField(1, 0)).toEqual({ hue: 180, saturation: 100 });
    expect(pointColorFromField(-3, 4)).toEqual({ hue: -180, saturation: 0 });
  });

  it("明亮度条上 +100 / 下 -100，越界夹取", () => {
    expect(pointColorFromLumBar(0)).toEqual({ luminance: 100 });
    expect(pointColorFromLumBar(1)).toEqual({ luminance: -100 });
    expect(pointColorFromLumBar(-2)).toEqual({ luminance: 100 });
  });
});

describe("曲线通道与开关", () => {
  it("通道参数进入白名单并夹取", () => {
    expect(sanitizeParams({ curveChannel: 2 }).curveChannel).toBe(2);
    expect(sanitizeParams({ curveChannel: 99 }).curveChannel).toBe(3);
  });

  it("选红通道时只改红通道，RGB 复合改三通道", () => {
    const a = buf([[200, 100, 50]]);
    const b = buf([[200, 100, 50]]);
    applyParametricCurve(a, { ...baseOpt, highlights: 80, lights: 80, channel: 0 });
    applyParametricCurve(b, { ...baseOpt, highlights: 80, lights: 80, channel: 3 });
    expect(a.data[0]).toBeGreaterThan(200);
    expect(a.data[1]).toBe(100);
    expect(b.data[1]).toBeGreaterThan(100);
  });

  it("curveEnabled=0 时参数曲线完全旁路", () => {
    const img = buf([[200, 100, 50]]);
    const st = newAdjustState("cameraraw");
    st.params = { ...st.params, curveHighlights: 80, curveEnabled: 0 };
    applyPixelAdjust(st, img as unknown as ImageData);
    expect(Array.from(img.data)).toEqual([200, 100, 50, 255]);
  });
});
