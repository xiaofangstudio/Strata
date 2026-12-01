/**
 * 人像精修教程的高低频分离：低频保光影、高频保纹理，两层线性光叠回原图。
 * 用 canvas 替身只测纯像素数学与图层结构，不依赖真实浏览器。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { highFrequencyData, splitFrequency } from "../../src/core/frequencySeparation";
import { addLayer } from "../../src/core/layerOps";
import { docFromBlank, activeLayer, type StrataDoc } from "../../src/core/document";
import { createSurface, mustCtx, readPixels } from "../../src/engine/surface";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

function paint(doc: StrataDoc, pixel: (x: number, y: number) => [number, number, number]) {
  const layer = activeLayer(doc);
  if (!layer) throw new Error("no layer");
  const c = createSurface(doc.width, doc.height);
  const ctx = mustCtx(c);
  const img = ctx.createImageData(doc.width, doc.height);
  for (let y = 0; y < doc.height; y += 1) {
    for (let x = 0; x < doc.width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const o = (y * doc.width + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

describe("高低频分离", () => {
  it("高频 = 原图 − 低频 + 128 灰；纯色画面高频恒为 128", () => {
    const orig = new Uint8ClampedArray([80, 90, 100, 255, 80, 90, 100, 255]);
    const low = new Uint8ClampedArray([70, 85, 105, 255, 75, 90, 95, 255]);
    const hi = highFrequencyData(orig, low);
    expect(Array.from(hi)).toEqual([138, 133, 123, 255, 133, 128, 133, 255]);

    const flat = new Uint8ClampedArray(16).fill(64);
    flat.fill(255, 3, 16);
    expect(Array.from(highFrequencyData(flat, flat).slice(0, 3))).toEqual([128, 128, 128]);
  });

  it("分离后真的多出低频/高频两层，高频走线性光，原层隐藏", () => {
    let doc = addLayer(docFromBlank(24, 24, "t", "transparent"), "原始");
    const surface = paint(doc, (x, y) => [x * 8, y * 8, 120]);
    const cur = activeLayer(doc)!;
    doc = {
      ...doc,
      layers: doc.layers.map((l) => (l.id === cur.id ? { ...l, surface } : l)),
    };
    const originalId = cur.id;
    const next = splitFrequency(doc, { radius: 4, threshold: 2 });

    expect(next).not.toBe(doc);
    expect(next.layers).toHaveLength(doc.layers.length + 2);
    expect(next.layers.map((l) => l.name).slice(-3)).toEqual(["原始", "低频", "高频"]);
    expect(activeLayer(next)?.blend).toBe("linear-light");
    expect(next.layers.find((l) => l.id === originalId)?.visible).toBe(false);
    expect(doc.layers.find((l) => l.id === originalId)?.visible).toBe(true);

    // 低频确实被抹平：同一行相邻像素差应小于原图
    const low = readPixels(next.layers[next.layers.length - 2].surface);
    const src = readPixels(surface);
    const diff = (d: Uint8ClampedArray) => Math.abs(d[0] - d[4 * 5]);
    expect(diff(low.data)).toBeLessThanOrEqual(diff(src.data));
  });

  it("锁定 / 非像素层不分离，原文档引用不变", () => {
    const doc = docFromBlank(8, 8, "t", "transparent");
    const cur = activeLayer(doc)!;
    const locked = {
      ...doc,
      layers: doc.layers.map((l) => (l.id === cur.id ? { ...l, locked: true } : l)),
    };
    expect(splitFrequency(locked, { radius: 4, threshold: 2 })).toBe(locked);
  });
});
