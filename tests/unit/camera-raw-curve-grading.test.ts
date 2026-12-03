/** Camera Raw 参数曲线 / 颜色分级 / 单色混色器：截图控件的真算法测试。 */
import { describe, expect, it } from "vitest";
import { applyParametricCurve, parametricCurveLut } from "../../src/engine/algos/parametricCurve";
import { splitTonePixel } from "../../src/engine/splitToning";
import { applyPixelAdjust } from "../../src/engine/adjustPixels";
import { newAdjustState } from "../../src/core/layer";
import { sanitizeParams } from "../../src/core/cameraRawPresets";

type Buf = { data: Uint8ClampedArray; width: number; height: number };

function grayBuf(values: number[]): Buf {
  const data = new Uint8ClampedArray(values.length * 4);
  values.forEach((v, i) => {
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  });
  return { data, width: values.length, height: 1 };
}

function opt(over: Partial<Parameters<typeof applyParametricCurve>[1]> = {}) {
  return {
    highlights: 0, lights: 0, darks: 0, shadows: 0,
    split1: 25, split2: 50, split3: 75, refineSaturation: 100,
    ...over,
  };
}

describe("参数曲线", () => {
  it("默认 LUT 是逐像素恒等", () => {
    const lut = parametricCurveLut(opt());
    for (let i = 0; i < 256; i += 1) expect(lut[i]).toBeCloseTo(i / 255, 6);
  });

  it("高光滑杆只影响高光区，阴影滑杆只影响阴影区", () => {
    const hi = parametricCurveLut(opt({ highlights: 80 }));
    const sh = parametricCurveLut(opt({ shadows: 80 }));
    expect(hi[40]).toBeCloseTo(40 / 255, 6);
    expect(hi[230]).toBeGreaterThan(230 / 255);
    expect(sh[230]).toBeCloseTo(230 / 255, 6);
    expect(sh[20]).toBeGreaterThan(20 / 255);
  });

  it("三个分隔线真的移动区域分界", () => {
    const a = parametricCurveLut(opt({ lights: 60, split1: 25, split2: 50, split3: 75 }));
    const b = parametricCurveLut(opt({ lights: 60, split1: 25, split2: 35, split3: 65 }));
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it("精细饱和度 100 恒等，0 去色、200 加色", () => {
    const base = new Uint8ClampedArray([200, 100, 60, 255]);
    const buf = { data: Uint8ClampedArray.from(base), width: 1, height: 1 };
    applyParametricCurve(buf, opt());
    expect(Array.from(buf.data)).toEqual(Array.from(base));
    applyParametricCurve(buf, opt({ refineSaturation: 0 }));
    const [r, g, b] = [buf.data[0], buf.data[1], buf.data[2]];
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(3);
    const boosted = { data: Uint8ClampedArray.from(base), width: 1, height: 1 };
    applyParametricCurve(boosted, opt({ refineSaturation: 200 }));
    expect(boosted.data[0] - boosted.data[2]).toBeGreaterThan(base[0] - base[2]);
  });
});

describe("颜色分级色轮", () => {
  const neutral = { shadowHue: 210, shadowAmount: 0, highlightHue: 45, highlightAmount: 0, balance: 0 };

  it("零参数是恒等，中间调色轮只改中间亮度", () => {
    expect(splitTonePixel(0.5, 0.5, 0.5, neutral)).toEqual([0.5, 0.5, 0.5]);
    const base = splitTonePixel(0.4, 0.5, 0.6, neutral);
    const tinted = splitTonePixel(0.4, 0.5, 0.6, {
      ...neutral, midHue: 30, midAmount: 80, blending: 100,
    });
    expect(tinted).not.toEqual(base);
    // 亮度守恒：不能把画面压暗或提亮
    const y0 = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
    const y1 = 0.2126 * tinted[0] + 0.7152 * tinted[1] + 0.0722 * tinted[2];
    expect(y1).toBeCloseTo(y0, 5);
  });

  it("blending 越大，中间调受色轮影响越明显", () => {
    const px = [0.42, 0.5, 0.58] as const;
    const low = splitTonePixel(...px, { ...neutral, midHue: 30, midAmount: 80, blending: 10 });
    const high = splitTonePixel(...px, { ...neutral, midHue: 30, midAmount: 80, blending: 100 });
    expect(low).not.toEqual(high);
  });
});

describe("管线与参数白名单", () => {
  it("15 个新参数都进白名单且有定义域", () => {
    const p = sanitizeParams({
      curveHighlights: 40, curveLights: -30, curveDarks: 20, curveShadows: -10,
      curveSplit1: 30, curveSplit2: 60, curveSplit3: 80, refineSaturation: 150,
      midHue: 30, midAmount: 60, gradingBlending: 90,
      mixerColor: 5, mixerHue: -20, mixerSat: 30, mixerLum: 10,
    });
    expect(p.curveHighlights).toBe(40);
    expect(p.refineSaturation).toBe(150);
    expect(p.gradingBlending).toBe(90);
    expect(p.mixerColor).toBe(5);
    expect(sanitizeParams({ refineSaturation: -5 }).refineSaturation).toBe(0);
    expect(sanitizeParams({ mixerColor: 99 }).mixerColor).toBe(7);
  });

  it("参数曲线与单色混色器都真实改变像素", () => {
    const run = (params: Record<string, number>) => {
      const buf = grayBuf([40, 100, 180, 230]);
      const st = newAdjustState("cameraraw");
      st.params = { ...st.params, ...params };
      applyPixelAdjust(st, buf as unknown as ImageData);
      return Array.from(buf.data);
    };
    const base = run({});
    expect(run({ curveHighlights: 80 })).not.toEqual(base);
    // 灰度图没有色相，混色器不应乱染；用带色像素验证单独一路
    const colored = { data: new Uint8ClampedArray([200, 90, 60, 255]), width: 1, height: 1 };
    const st = newAdjustState("cameraraw");
    st.params = { ...st.params, mixerColor: 0, mixerHue: 60, mixerSat: 40 };
    applyPixelAdjust(st, colored as unknown as ImageData);
    expect(Array.from(colored.data)).not.toEqual([200, 90, 60, 255]);
  });
});
