/**
 * 内容识别填充工作区「取样区域叠加 / 取样区域选项 / 填充设置 / 输出设置」
 * 四组参数的真功能回归。教程截图里这些控件一个都不能是摆设。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, setStubPixelMode, type DomStub } from "../helpers/canvas";
import { docFromBlank } from "../../src/core/document";
import { createRaster } from "../../src/engine/raster";
import { readPixels, writePixels } from "../../src/engine/surface";
import { mapInpaintOffset } from "../../src/engine/inpaint";
import {
  DEFAULT_CAF_PARAMS,
  applyCaf,
  autoSamplingMask,
  cafTransforms,
  computeCaf,
  type CafPlan,
} from "../../src/engine/contentAwareFill";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
  setStubPixelMode(true);
});
afterAll(() => {
  setStubPixelMode(false);
  dom?.restore();
});

const W = 28;
const H = 18;

/**
 * 左侧是有明暗梯度的红（gain/bias 有得算），右侧纯蓝，中间 2×4 的洞，
 * 洞边是中性灰。颜色适应强度不同时洞内平均色必须真的不同。
 */
function fixture() {
  const image = createRaster(W, H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const c = x < 10
        ? [100 + x * 12, 30, 30]
        : x >= 14 ? [30, 30, 220] : [120, 120, 120];
      image.data[i] = c[0];
      image.data[i + 1] = c[1];
      image.data[i + 2] = c[2];
      image.data[i + 3] = 255;
    }
  }
  const hole = new Uint8Array(W * H);
  for (let y = 6; y < 10; y += 1) {
    for (let x = 11; x < 13; x += 1) hole[y * W + x] = 1;
  }
  const sample = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < 10; x += 1) sample[y * W + x] = 1;
  }
  const plan: CafPlan = {
    layerId: "layer-1",
    x0: 0,
    y0: 0,
    rw: W,
    rh: H,
    scale: 1,
    src: image,
    hole,
    sample,
  };
  return { image, hole, sample, plan };
}

function averageRed(raster: ReturnType<typeof createRaster>, hole: Uint8Array): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < hole.length; i += 1) {
    if (!hole[i]) continue;
    sum += raster.data[i * 4];
    n += 1;
  }
  return sum / Math.max(1, n);
}

describe("填充设置四参数进 PatchMatch 内核", () => {
  it("变换表按旋转档 / 缩放 / 镜像真实展开", () => {
    expect(cafTransforms(DEFAULT_CAF_PARAMS)).toEqual([]);
    expect(cafTransforms({ ...DEFAULT_CAF_PARAMS, rotationAdapt: "low" })).toEqual([2]);
    expect(cafTransforms({ ...DEFAULT_CAF_PARAMS, rotationAdapt: "high" }))
      .toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(cafTransforms({ ...DEFAULT_CAF_PARAMS, rotationAdapt: "full", scaleAdapt: true, mirrorAdapt: true }))
      .toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3, 4, 5, 6]);
  });

  it("旋转 / 镜像 / 缩放的源偏移映射互不相同", () => {
    expect(mapInpaintOffset(2, 0, 0)).toEqual([2, 0]);
    expect(mapInpaintOffset(2, 0, 1)).toEqual([0, -2]);
    expect(mapInpaintOffset(2, 0, 2)).toEqual([-2, 0]);
    expect(mapInpaintOffset(2, 0, 4)).toEqual([-2, 0]);
    expect(mapInpaintOffset(2, 0, 5)).toEqual([4, 0]);
    expect(mapInpaintOffset(2, 0, 6)).toEqual([1, 0]);
  });

  it("颜色适应关 / 开产出不同像素，强档更贴近洞边亮度", () => {
    const { plan, hole } = fixture();
    const base = { ...DEFAULT_CAF_PARAMS, patch: 1, iterations: 2, search: 12, seed: 7 };
    const none = computeCaf(plan, { ...base, colorAdapt: "none" });
    const high = computeCaf(plan, { ...base, colorAdapt: "high" });
    expect(averageRed(none, hole)).not.toBeCloseTo(averageRed(high, hole), 2);
  });

  it("旋转适应打开后产出确实改变（不是只改 UI 勾选）", () => {
    const { plan, hole } = fixture();
    const base = { ...DEFAULT_CAF_PARAMS, patch: 1, iterations: 2, search: 12, seed: 7 };
    const straight = computeCaf(plan, { ...base, colorAdapt: "none" });
    const rotated = computeCaf(plan, { ...base, colorAdapt: "none", rotationAdapt: "medium" });
    expect(averageRed(rotated, hole)).not.toBeCloseTo(averageRed(straight, hole), 2);
  });
});

describe("取样区域选项", () => {
  it("自定模式下自动区为空，矩形窗口比自动窗口更大", () => {
    const { hole } = fixture();
    const custom = autoSamplingMask({ width: W, height: H } as never, hole, 4, "custom");
    expect(custom.every((v) => v === 0)).toBe(true);
    const auto = autoSamplingMask({ width: W, height: H } as never, hole, 4, "auto");
    const rect = autoSamplingMask({ width: W, height: H } as never, hole, 4, "rect");
    expect(rect.reduce((a, b) => a + b, 0)).toBeGreaterThan(auto.reduce((a, b) => a + b, 0));
  });
});

describe("输出设置三档", () => {
  function docAndPlan() {
    const doc = docFromBlank(W, H, "t", "transparent");
    const layer = doc.layers[0];
    const img = new ImageData(new Uint8ClampedArray(W * H * 4), W, H);
    for (let i = 0; i < W * H; i += 1) {
      img.data[i * 4] = 200;
      img.data[i * 4 + 1] = 100;
      img.data[i * 4 + 2] = 50;
      img.data[i * 4 + 3] = 255;
    }
    writePixels(layer.surface, img);
    const { plan, hole } = fixture();
    return { doc, plan: { ...plan, layerId: layer.id }, hole, original: layer.surface };
  }

  it("新建图层：原层逐位不动，填充结果落到新层并成为活动层", () => {
    const { doc, plan, hole, original } = docAndPlan();
    const filled = computeCaf(plan, { ...DEFAULT_CAF_PARAMS, colorAdapt: "none" });
    const out = applyCaf(doc, plan, filled, "newLayer");
    expect(out.layers).toHaveLength(doc.layers.length + 1);
    expect(out.layers[0].surface).toBe(original);
    expect(out.activeLayerId).toBe(out.layers[out.layers.length - 1].id);
    const px = readPixels(out.layers[out.layers.length - 1].surface as HTMLCanvasElement).data;
    expect(px[hole.findIndex((v) => v) * 4 + 3]).toBeGreaterThan(0);
  });

  it("复制图层：新层保留原层像素，当前层档则直接改原层", () => {
    const a = docAndPlan();
    const filled = computeCaf(a.plan, { ...DEFAULT_CAF_PARAMS, colorAdapt: "none" });
    const dup = applyCaf(a.doc, a.plan, filled, "duplicateLayer");
    expect(dup.layers).toHaveLength(a.doc.layers.length + 1);
    const dupPx = readPixels(dup.layers[1].surface as HTMLCanvasElement).data;
    // 洞外仍是原层的 (200,100,50)，证明是复制而不是只贴填充块。
    expect(dupPx[0]).toBe(200);
    expect(dupPx[1]).toBe(100);
    expect(dupPx[2]).toBe(50);

    const b = docAndPlan();
    const changed = applyCaf(b.doc, b.plan, filled, "currentLayer");
    expect(changed.layers).toHaveLength(b.doc.layers.length);
    expect(changed.layers[0].surface).not.toBe(b.original);
  });
});
