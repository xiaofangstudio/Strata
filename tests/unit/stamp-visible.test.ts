/**
 * PS「盖印可见图层」：把当前合成结果烙成新层置顶，原图层一个不动。
 * 和「合并可见图层」的本质区别就是可逆 —— 原层必须全部保留。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLayer, stampVisible, updateLayer } from "../../src/core/layerOps";
import { activeLayer, docFromBlank } from "../../src/core/document";
import { createSurface, mustCtx } from "../../src/engine/surface";
import { drawCalls, installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

describe("盖印可见图层", () => {
  it("新增盖印层并选中，原图层完整保留且引用不变", () => {
    const doc = docFromBlank(4, 4, "t", "transparent");
    const originalLayers = [...doc.layers];
    const next = stampVisible(doc);

    expect(next).not.toBe(doc);
    expect(next.layers).toHaveLength(doc.layers.length + 1);
    expect(next.layers.slice(0, -1)).toEqual(originalLayers);
    expect(next.layers[next.layers.length - 1].name).toBe("盖印层");
    expect(next.activeLayerId).toBe(next.layers[next.layers.length - 1].id);
    expect(activeLayer(next)?.name).toBe("盖印层");
    expect(next.dirty).toBe(true);
    expect(doc.layers).toHaveLength(1);
  });

  it("只烙进可见像素：隐藏的红底不会混进蓝点盖印层", () => {
    let doc = docFromBlank(4, 4, "t", "#ff0000");
    doc = addLayer(doc, "蓝点");
    const blueId = activeLayer(doc)!.id;
    const surface = createSurface(4, 4);
    const ctx = mustCtx(surface);
    const image = ctx.createImageData(4, 4);
    image.data[0] = 0;
    image.data[1] = 0;
    image.data[2] = 255;
    image.data[3] = 255;
    ctx.putImageData(image, 0, 0);
    doc = updateLayer(doc, blueId, { surface });
    const backgroundId = doc.layers[0].id;
    doc = updateLayer(doc, backgroundId, { visible: false });

    const next = stampVisible(doc);
    // canvas 替身不保留像素，验证「合成时只画了可见层」这个真实调用契约。
    const calls = drawCalls(next.layers[next.layers.length - 1].surface);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(surface);
    expect(calls.some((c) => c[0] === doc.layers[0].surface)).toBe(false);
    expect(next.layers.find((l) => l.id === backgroundId)?.visible).toBe(false);
    expect(next.layers.find((l) => l.id === blueId)?.surface).toBe(surface);
  });
});
