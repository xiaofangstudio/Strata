/**
 * 图像 > 模式 > RGB 颜色：之前这个菜单只弹「已经是 RGB」，从其他模式
 * 转过来就再也回不去（死入口）。这里钉死真转换，包括多通道的 R/G/B 还原。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, setStubPixelMode, type DomStub } from "../helpers/canvas";
import { docFromBlank } from "../../src/core/document";
import { setColorMode, toRgbDocument } from "../../src/core/imageOps";
import { readPixels, writePixels } from "../../src/engine/surface";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
  setStubPixelMode(true);
});
afterAll(() => {
  setStubPixelMode(false);
  dom?.restore();
});

function opaqueDoc() {
  const doc = docFromBlank(8, 8, "t", "transparent");
  const img = new ImageData(new Uint8ClampedArray(8 * 8 * 4), 8, 8);
  for (let i = 0; i < 8 * 8; i += 1) {
    img.data[i * 4] = 200;
    img.data[i * 4 + 1] = 100;
    img.data[i * 4 + 2] = 50;
    img.data[i * 4 + 3] = 255;
  }
  writePixels(doc.layers[0].surface, img);
  return doc;
}

describe("图像 > 模式 > RGB 颜色", () => {
  it("已经是 RGB 时原样返回同一个引用", () => {
    const doc = docFromBlank(8, 8, "t", "transparent");
    expect(toRgbDocument(doc)).toBe(doc);
    const rgb = { ...doc, colorMode: "rgb" as const };
    expect(toRgbDocument(rgb)).toBe(rgb);
  });

  it("从 CMYK / 索引转回：清模式元数据与调色板", () => {
    const cmyk = { ...opaqueDoc(), colorMode: "cmyk" as const };
    const out = toRgbDocument(cmyk);
    expect(out.colorMode).toBe("rgb");
    expect(out.palette).toBeUndefined();
    // 像素本来就是 RGBA 承载，逐位不动。
    expect(out.layers[0].surface).toBe(cmyk.layers[0].surface);
  });

  it("从多通道转回：把拆成 Alpha 通道的 R/G/B 读回像素", () => {
    const mc = setColorMode(opaqueDoc(), "multichannel");
    expect(mc.colorMode).toBe("multichannel");
    const out = toRgbDocument(mc);
    expect(out.colorMode).toBe("rgb");
    const px = readPixels(out.layers[0].surface).data;
    // 拆通道时存的是原通道值（灰度只是可见产物），所以恢复是无损的。
    expect(px[0]).toBe(200);
    expect(px[1]).toBe(100);
    expect(px[2]).toBe(50);
    // 拆出来的三条 mc- 通道已回收，不再挂在文档上。
    expect((out.alphaChannels ?? []).some((c) => c.id.startsWith("mc-"))).toBe(false);
  });
});
