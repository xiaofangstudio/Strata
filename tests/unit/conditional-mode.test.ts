/**
 * 文件 > 自动 > 条件模式更改 / 适配图像 回归。
 *
 * 之前条件模式更改直接打开「索引颜色」对话框（假入口），适配图像用
 * window.prompt 且只能输长边；这里钉死 PS 语义：命中源模式才转换、
 * 两个尺寸上限取较小比例、不放大，以及颜色模式必须随 .strata 落盘。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installDomStub, setStubPixelMode, type DomStub } from "../helpers/canvas";
import { docFromBlank } from "../../src/core/document";
import {
  CONDITIONAL_MODES,
  applyConditionalMode,
  conditionalModePlan,
} from "../../src/core/conditionalMode";
import { fitImage, fitImageToBounds } from "../../src/core/batchOps";
import { encodeProject, decodeProject } from "../../src/engine/project";
import { readPixels, writePixels } from "../../src/engine/surface";

let dom: DomStub;
let origBitmap: unknown;

beforeAll(() => {
  dom = installDomStub();
  setStubPixelMode(true);
  origBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = vi.fn(async () => ({
    width: 8,
    height: 8,
    close() {},
  }));
});
afterAll(() => {
  setStubPixelMode(false);
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origBitmap;
  dom?.restore();
});

function opaqueDoc() {
  const doc = docFromBlank(8, 8, "t", "transparent");
  const layer = doc.layers[0];
  const img = new ImageData(new Uint8ClampedArray(8 * 8 * 4), 8, 8);
  for (let i = 0; i < 8 * 8; i += 1) {
    img.data[i * 4] = 200;
    img.data[i * 4 + 1] = 100;
    img.data[i * 4 + 2] = 50;
    img.data[i * 4 + 3] = 255;
  }
  writePixels(layer.surface, img);
  return doc;
}

describe("条件模式更改判定", () => {
  it("八种源模式齐全且顺序对齐 PS 对话框", () => {
    expect([...CONDITIONAL_MODES]).toEqual([
      "bitmap", "grayscale", "duotone", "indexed", "rgb", "cmyk", "lab", "multichannel",
    ]);
  });

  it("当前模式命中源且不同 → convert；相同 → same；没勾 → unmatched", () => {
    expect(conditionalModePlan("rgb", ["rgb", "cmyk"], "cmyk")).toBe("convert");
    expect(conditionalModePlan("rgb", ["rgb", "cmyk"], "rgb")).toBe("same");
    expect(conditionalModePlan("rgb", ["cmyk"], "lab")).toBe("unmatched");
    expect(conditionalModePlan("rgb", [], "lab")).toBe("unmatched");
    expect(conditionalModePlan(undefined, ["rgb"], "rgb")).toBe("same");
  });

  it("不转换时原样返回同一个文档引用（不产生假历史）", () => {
    const doc = opaqueDoc();
    expect(applyConditionalMode(doc, ["cmyk"], "lab").doc).toBe(doc);
    expect(applyConditionalMode(doc, ["rgb"], "rgb").doc).toBe(doc);
  });
});

describe("条件模式更改真转换", () => {
  it("命中时 colorMode 与像素层都真换掉", () => {
    const doc = opaqueDoc();
    const before = doc.layers[0].surface;
    const { doc: next, result } = applyConditionalMode(doc, ["rgb"], "cmyk");
    expect(result).toBe("convert");
    expect(next.colorMode).toBe("cmyk");
    expect(next.layers[0].surface).not.toBe(before);
  });

  it("目标灰度走真去色，并把 colorMode 元数据一起写回", () => {
    const doc = opaqueDoc();
    const { doc: next, result } = applyConditionalMode(doc, ["rgb"], "grayscale");
    expect(result).toBe("convert");
    expect(next.colorMode).toBe("grayscale");
    const px = readPixels(next.layers[0].surface).data;
    expect(px[0]).toBe(px[1]);
    expect(px[1]).toBe(px[2]);
    expect(px[0]).not.toBe(200);
  });
});

describe("适配图像（Fit Image）", () => {
  it("宽高两个上限取较小比例，结果等比", () => {
    const doc = { ...docFromBlank(400, 200, "t", "transparent") };
    const next = fitImageToBounds(doc, 300, 300);
    expect(next.width).toBe(300);
    expect(next.height).toBe(150);
    const tall = fitImageToBounds(doc, 1000, 100);
    expect(tall.width).toBe(200);
    expect(tall.height).toBe(100);
  });

  it("不放大：已经在上限内就原样返回", () => {
    const doc = docFromBlank(400, 200, "t", "transparent");
    expect(fitImageToBounds(doc, 1000, 1000)).toBe(doc);
    expect(fitImageToBounds(doc, 0, 0)).toBe(doc);
  });

  it("旧长边口径仍等价（两个上限都填同一值）", () => {
    const doc = docFromBlank(400, 200, "t", "transparent");
    const a = fitImage(doc, 300);
    const b = fitImageToBounds(doc, 300, 300);
    expect([a.width, a.height]).toEqual([b.width, b.height]);
  });
});

describe("颜色模式随 .strata 往返", () => {
  it("转换后的模式存盘重开不丢（否则设置假保存）", async () => {
    const doc = { ...opaqueDoc(), colorMode: "cmyk" as const };
    doc.layers.forEach((l) => {
      (l.surface as { toDataURL?: (t: string) => string }).toDataURL = () =>
        "data:image/png;base64,iVBORw0KGgo=";
    });
    const out = await decodeProject(await encodeProject(doc));
    expect(out.colorMode).toBe("cmyk");
  });

  it("老工程没有该字段时打开仍是普通 RGB 文档", async () => {
    const doc = opaqueDoc();
    doc.layers.forEach((l) => {
      (l.surface as { toDataURL?: (t: string) => string }).toDataURL = () =>
        "data:image/png;base64,iVBORw0KGgo=";
    });
    const out = await decodeProject(await encodeProject(doc));
    expect(out.colorMode).toBeUndefined();
  });
});
