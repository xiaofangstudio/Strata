/**
 * 混合选项高级混合字段随 .strata 工程落盘往返测试。
 * 透明形状图层 / 图层蒙版隐藏效果关掉后必须能存进工程、重开仍生效，
 * 否则用户勾了重启就丢 —— 典型的「设置假保存」。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installDomStub, type DomStub } from "../helpers/canvas";
import { docFromBlank } from "../../src/core/document";
import { encodeProject, decodeProject } from "../../src/engine/project";

let dom: DomStub;
let origBitmap: unknown;

/** 替身 canvas 不实现 toDataURL；工程编码要用它存 surface，补最小桩。 */
function stubPng(layer: { surface: unknown }): void {
  (layer.surface as { toDataURL?: (t: string) => string }).toDataURL = () =>
    "data:image/png;base64,iVBORw0KGgo=";
}

beforeAll(() => {
  dom = installDomStub();
  origBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  // decodeProject 会把 surface PNG 过一遍 createImageBitmap，替身里直接回一个带 width/height 的假对象
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = vi.fn(async () => ({
    width: 8,
    height: 8,
    close() {},
  }));
});
afterAll(() => {
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origBitmap;
  dom?.restore();
});

describe("高级混合字段随 .strata 往返", () => {
  it("关闭的两项存进工程后重开仍为 false", async () => {
    const base = docFromBlank(8, 8, "t", "transparent");
    const doc = {
      ...base,
      layers: base.layers.map((l, i) =>
        i === 0
          ? {
              ...l,
              transparencyShape: false,
              layerMaskHidesEffects: false,
              blendInterior: true,
              blendClipped: false,
              knockoutMode: "deep" as const,
            }
          : l,
      ),
    };
    doc.layers.forEach(stubPng);
    const bytes = await encodeProject(doc);
    const out = await decodeProject(bytes);
    expect(out.layers[0].transparencyShape).toBe(false);
    expect(out.layers[0].layerMaskHidesEffects).toBe(false);
    expect(out.layers[0].blendInterior).toBe(true);
    expect(out.layers[0].blendClipped).toBe(false);
    expect(out.layers[0].knockoutMode).toBe("deep");
  });

  it("默认开启的层落盘重开仍为 true", async () => {
    const doc = docFromBlank(8, 8, "t", "transparent");
    doc.layers.forEach(stubPng);
    const bytes = await encodeProject(doc);
    const out = await decodeProject(bytes);
    expect(out.layers[0].transparencyShape).toBe(true);
    expect(out.layers[0].layerMaskHidesEffects).toBe(true);
    expect(out.layers[0].blendInterior).toBe(false);
    expect(out.layers[0].blendClipped).toBe(true);
    expect(out.layers[0].knockoutMode).toBe("none");
  });
});
