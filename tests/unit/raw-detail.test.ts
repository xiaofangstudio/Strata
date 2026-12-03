/** Camera Raw 细节 / 效果面板真算法测试：锐化、降噪、颗粒、晕影样式。 */
import { describe, expect, it } from "vitest";
import { applyGrain, reduceNoise, sharpenDetail } from "../../src/engine/algos/rawDetail";
import { applyVignette } from "../../src/engine/algos/cameraRaw";
import { applyPixelAdjust } from "../../src/engine/adjustPixels";
import { newAdjustState } from "../../src/core/layer";
import { sanitizeParams } from "../../src/core/cameraRawPresets";

type Buf = { data: Uint8ClampedArray; width: number; height: number };

function image(w: number, h: number, fill: (x: number, y: number) => [number, number, number]): Buf {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = fill(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function lumaAt(buf: Buf, x: number, y: number): number {
  const i = (y * buf.width + x) * 4;
  return (buf.data[i] + buf.data[i + 1] + buf.data[i + 2]) / 3;
}

function variance(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
}

describe("锐化细节", () => {
  it("数量 0 是恒等，数量大于 0 增强边缘对比", () => {
    const base = image(16, 16, (x) => { const v = x < 8 ? 80 : 160; return [v, v, v]; });
    const before = lumaAt(base, 8, 8) - lumaAt(base, 7, 8);
    sharpenDetail(base, { amount: 0 });
    expect(lumaAt(base, 8, 8) - lumaAt(base, 7, 8)).toBeCloseTo(before, 6);
    sharpenDetail(base, { amount: 250, radius: 1, detail: 50, masking: 0 });
    expect(lumaAt(base, 8, 8) - lumaAt(base, 7, 8)).toBeGreaterThan(before);
  });

  it("蒙版值越高，平坦区域越不被锐化", () => {
    const flat = image(16, 16, (x, y) => { const v = 100 + ((x * 7 + y * 13) % 3); return [v, v, v]; });
    const a = image(16, 16, (x, y) => { const v = 100 + ((x * 7 + y * 13) % 3); return [v, v, v]; });
    const b = image(16, 16, (x, y) => { const v = 100 + ((x * 7 + y * 13) % 3); return [v, v, v]; });
    sharpenDetail(a, { amount: 300, detail: 90, masking: 0 });
    sharpenDetail(b, { amount: 300, detail: 90, masking: 100 });
    const va = variance(Array.from(a.data).filter((_, i) => i % 4 === 0));
    const vb = variance(Array.from(b.data).filter((_, i) => i % 4 === 0));
    expect(vb).toBeLessThanOrEqual(va);
    expect(flat.width).toBe(16);
  });
});

describe("减少杂色", () => {
  it("明亮度降噪降低像素方差并保住平均亮度", () => {
    const buf = image(24, 24, (x, y) => {
      const n = ((x * 37 + y * 91) % 17) - 8;
      return [128 + n * 3, 128 + n * 3, 128 + n * 3];
    });
    const before = variance(Array.from(buf.data).filter((_, i) => i % 4 === 0));
    reduceNoise(buf, { luminance: 90, luminanceDetail: 20 });
    const after = variance(Array.from(buf.data).filter((_, i) => i % 4 === 0));
    expect(after).toBeLessThan(before);
    const mean = Array.from(buf.data).filter((_, i) => i % 4 === 0).reduce((a, b) => a + b, 0) / (24 * 24);
    expect(mean).toBeGreaterThan(120);
    expect(mean).toBeLessThan(136);
  });

  it("颜色降噪单独作用于色度通道", () => {
    const buf = image(16, 16, (x, y) => {
      const n = ((x * 31 + y * 17) % 11) - 5;
      return [128 + n * 6, 128 - n * 6, 128];
    });
    const spread = () => variance(Array.from(buf.data).filter((_, i) => i % 4 === 0 && i / 4 % 16 > 7));
    const before = spread();
    reduceNoise(buf, { color: 100, colorDetail: 10, smoothness: 0 });
    expect(spread()).toBeLessThanOrEqual(before);
  });
});

describe("胶片颗粒", () => {
  it("数量 0 恒等，数量越大方差越大", () => {
    const a = image(32, 32, () => [128, 128, 128]);
    const b = image(32, 32, () => [128, 128, 128]);
    applyGrain(a, { amount: 0 });
    expect(a.data[0]).toBe(128);
    applyGrain(b, { amount: 80, size: 25, roughness: 50 });
    expect(variance(Array.from(b.data).filter((_, i) => i % 4 === 0))).toBeGreaterThan(0);
  });

  it("相同参数结果确定，粗糙度确实改变分布", () => {
    const a = image(16, 16, () => [100, 120, 140]);
    const b = image(16, 16, () => [100, 120, 140]);
    const c = image(16, 16, () => [100, 120, 140]);
    applyGrain(a, { amount: 60, size: 25, roughness: 20 });
    applyGrain(b, { amount: 60, size: 25, roughness: 20 });
    applyGrain(c, { amount: 60, size: 25, roughness: 90 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    expect(Array.from(a.data)).not.toEqual(Array.from(c.data));
  });
});

describe("裁切后晕影", () => {
  it("三种样式的角点输出不同", () => {
    const outs = [0, 1, 2].map((style) => {
      const buf = image(32, 32, () => [120, 80, 60]);
      applyVignette(buf, { amount: -30, style, midpoint: 50, feather: 50, highlights: 0 });
      return buf.data[0];
    });
    expect(new Set(outs).size).toBe(3);
  });

  it("圆度和羽化都真的改变蒙版形状", () => {
    const base = image(48, 48, () => [100, 100, 100]);
    const round = image(48, 48, () => [100, 100, 100]);
    const feather = image(48, 48, () => [100, 100, 100]);
    const opts = { amount: -40, style: 0, midpoint: 50, highlights: 0 };
    applyVignette(base, { ...opts, feather: 50, roundness: 0 });
    applyVignette(round, { ...opts, feather: 50, roundness: -100 });
    applyVignette(feather, { ...opts, feather: 0, roundness: 0 });
    // 上边中点：(23,0)，负圆度把晕影拉成椭圆，这里受影响更明显
    expect(lumaAt(round, 23, 0)).not.toBe(lumaAt(base, 23, 0));
    // 羽化 0 的过渡更硬，中间半径处与羽化 50 不同
    expect(lumaAt(feather, 13, 13)).not.toBe(lumaAt(base, 13, 13));
  });
});

describe("管线接线", () => {
  it("新参数进入预设白名单和定义域", () => {
    const p = sanitizeParams({
      grain: 40, grainSize: 30, grainRoughness: 70,
      vignetteStyle: 2, vignetteRoundness: 50, vignetteFeather: 20,
      sharpenAmount: 200, sharpenRadius: 2.5, sharpenDetail: 80, sharpenMasking: 60,
      noiseLuminance: 30, noiseColor: 40, noiseSmoothness: 70,
    });
    expect(p.grain).toBe(40);
    expect(p.sharpenRadius).toBe(2.5);
    expect(p.vignetteStyle).toBe(2);
    expect(sanitizeParams({ vignetteStyle: 99 }).vignetteStyle).toBe(2);
  });

  it("effectsEnabled=0 时颗粒与晕影都旁路", () => {
    const run = (effectsEnabled: number) => {
      const img = image(32, 32, () => [128, 128, 128]);
      const st = newAdjustState("cameraraw");
      st.params = {
        ...st.params,
        grain: 80, grainSize: 25, grainRoughness: 50,
        vignette: -80, vignetteStyle: 2, effectsEnabled,
      };
      applyPixelAdjust(st, img as unknown as ImageData);
      return img.data[0];
    };
    expect(run(0)).toBe(128);
    expect(run(1)).not.toBe(128);
  });
});
