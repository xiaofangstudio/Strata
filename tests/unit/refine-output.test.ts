/**
 * 选择并遮住的三种输出：选区 / 图层蒙版 / 新图层带蒙版。
 * 这条是教程里「输出到：带有图层蒙版的新图层」的真实落点。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRefineOutput } from "../../src/core/refineOutput";
import { activeLayer, docFromBlank } from "../../src/core/document";
import { createSurface, mustCtx } from "../../src/engine/surface";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

const doc = () => docFromBlank(8, 8, "t", "transparent");
const selection = () => {
  const c = createSurface(8, 8);
  // canvas 替身不保存 putImageData，直接给 getImageData 一个非空选区。
  (mustCtx(c) as unknown as { getImageData: () => ImageData }).getImageData = () =>
    ({ data: new Uint8ClampedArray(8 * 8 * 4).fill(255), width: 8, height: 8 }) as ImageData;
  return c;
};

describe("选择并遮住输出设置", () => {
  it("输出到选区：只更新选区，不动图层栈", () => {
    const base = doc();
    const sel = selection();
    const next = applyRefineOutput(base, "selection", sel);
    expect(next.selection).toBe(sel);
    expect(next.layers).toHaveLength(base.layers.length);
  });

  it("输出到图层蒙版：当前层真的多一张启用蒙版", () => {
    const next = applyRefineOutput(doc(), "layerMask", selection());
    expect(next.layers).toHaveLength(1);
    expect(activeLayer(next)?.mask).toBeTruthy();
    expect(activeLayer(next)?.maskActive).toBe(true);
  });

  it("输出到新图层（带蒙版）：原层保留，新层置顶并带蒙版", () => {
    const base = doc();
    const originalId = base.layers[0].id;
    const next = applyRefineOutput(base, "newLayerWithMask", selection());
    expect(next.layers).toHaveLength(2);
    expect(next.layers[0].id).toBe(originalId);
    expect(activeLayer(next)?.name).toBe("背景 抠图");
    expect(activeLayer(next)?.mask).toBeTruthy();
    expect(activeLayer(next)?.maskActive).toBe(true);
    expect(next.dirty).toBe(true);
  });
});
