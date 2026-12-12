/**
 * 滤镜参数完整性 —— 「入口必须有出口」。
 *
 * 背景：以前「查找边缘」「曝光过度」「锐化」等 7 个滤镜只有菜单项，点开
 * 参数栏是空的（没有一处能调），用户合理地认为这是假功能。现在所有
 * 注册滤镜都至少带一个真参数，并由本测试锁死：谁再注册无参数滤镜就直接红。
 */
import { describe, expect, it } from "vitest";
import { FILTER_DEFS, filterDef, filterParams } from "../../src/engine/filters/defs";
import { average, findEdges, makeBuffer, ntscColors, rng, sharpenKernel, convolve3x3, solarize } from "../../src/engine/filters/kernels";
import type { RgbaBuffer } from "../../src/engine/filters/kernels";

function makeImage(fill: (x: number, y: number) => [number, number, number]): RgbaBuffer {
  const w = 16;
  const h = 16;
  const b = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, bl] = fill(x, y);
      const o = (y * w + x) * 4;
      b.data[o] = r;
      b.data[o + 1] = g;
      b.data[o + 2] = bl;
      b.data[o + 3] = 255;
    }
  }
  return b;
}

function diff(a: RgbaBuffer, b: RgbaBuffer): number {
  let d = 0;
  for (let i = 0; i < a.data.length; i += 1) d += Math.abs(a.data[i] - b.data[i]);
  return d;
}

describe("滤镜参数完整性", () => {
  it("每个注册滤镜都至少有一个可调参数", () => {
    const empty = FILTER_DEFS.filter((d) => d.params.length === 0).map((d) => d.id);
    expect(empty).toEqual([]);
  });

  it("默认参数齐全（filterParams 覆盖每个参数的 def）", () => {
    for (const def of FILTER_DEFS) {
      const p = filterParams(def);
      for (const param of def.params) {
        expect(Object.prototype.hasOwnProperty.call(p, param.id)).toBe(true);
        expect(p[param.id]).toBe(param.def);
      }
    }
  });

  it("查找边缘：数量越大边缘越强，反相后黑白对调", () => {
    const img = makeImage((x) => [x * 16, 128, 255 - x * 16]);
    const soft = findEdges(img, 20, 0);
    const hard = findEdges(img, 200, 0);
    const inv = findEdges(img, 100, 1);
    expect(diff(hard, img)).toBeGreaterThan(0);
    // 白底黑线 vs 黑底白线：同一像素两者应互为反相
    expect(Math.abs(soft.data[0] - hard.data[0])).toBeGreaterThan(0);
    expect(inv.data[0] + findEdges(img, 100, 0).data[0]).toBeCloseTo(255, 0);
  });

  it("曝光过度：阈值决定哪些通道被反相", () => {
    const img = makeImage(() => [200, 200, 200]);
    const low = solarize(img, 100);
    const high = solarize(img, 250);
    expect(low.data[0]).toBe(55);
    expect(high.data[0]).toBe(200);
  });

  it("平均：强度 0 保持原图，100 全填平均色", () => {
    const img = makeImage((x) => [x * 10, 0, 0]);
    const zero = average(img, 0);
    const full = average(img, 100);
    expect(diff(zero, img)).toBe(0);
    expect(full.data[0]).toBe(full.data[(img.width - 1) * 4]);
  });

  it("NTSC 颜色：强度 0 不动，100 压掉高饱和", () => {
    const img = makeImage(() => [255, 0, 0]);
    const off = ntscColors(img, 0, 200);
    const on = ntscColors(img, 100, 200);
    expect(diff(off, img)).toBe(0);
    expect(on.data[0]).toBeLessThan(255);
    expect(on.data[1]).toBeGreaterThan(0);
  });

  it("锐化：强度参数真的改变结果", () => {
    const rand = rng(7);
    const img = makeImage(() => [rand() * 255, rand() * 255, rand() * 255]);
    const s1 = convolve3x3(img, sharpenKernel(1));
    const s4 = convolve3x3(img, sharpenKernel(4));
    expect(diff(s1, s4)).toBeGreaterThan(0);
  });

  it("查找边缘 / 曝光过度 / 去斑 / 锐化 都挂在注册表里且有参数", () => {
    for (const id of [
      "filter.stylize.findEdges",
      "filter.stylize.solarize",
      "filter.noise.despeckle",
      "filter.sharpen.sharpen",
      "filter.sharpen.sharpenMore",
      "filter.blur.average",
      "filter.video.ntscColors",
    ]) {
      const def = filterDef(id);
      expect(def, id).toBeTruthy();
      expect(def!.params.length, id).toBeGreaterThan(0);
    }
  });
});
