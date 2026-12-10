/**
 * 图像大小对话框的「重新采样 / 插值方法」回归。
 * 之前对话框只有宽高和比例，教程截图里的分辨率、重采样开关、插值下拉全是摆设；
 * 这里钉死每个档位真的走到不同的像素路径（属性 / 后处理调用）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, type DomStub, type StubCanvas } from "../helpers/canvas";
import { docFromBlank } from "../../src/core/document";
import { resizeDocument } from "../../src/core/layerOps";
import { mustCtx } from "../../src/engine/surface";

let dom: DomStub;
beforeAll(() => { dom = installDomStub(); });
afterAll(() => { dom?.restore(); });

function surfaceOf(doc: ReturnType<typeof resizeDocument>): HTMLCanvasElement {
  return doc.layers[0].surface as HTMLCanvasElement;
}

function postPasses(surface: HTMLCanvasElement): number {
  const ctx = (surface as unknown as StubCanvas).__ctx;
  return ctx ? ctx.calls.filter((c) => c === "putImageData").length : 0;
}

describe("图像大小插值方法", () => {
  it("邻近 / 两次线性 / 两次立方走不同的平滑设置", () => {
    const doc = docFromBlank(16, 16, "t", "transparent");
    const near = resizeDocument(doc, 8, 8, "nearest");
    const linear = resizeDocument(doc, 8, 8, "bilinear");
    const cubic = resizeDocument(doc, 8, 8, "bicubic");
    expect(mustCtx(surfaceOf(near)).imageSmoothingEnabled).toBe(false);
    expect(mustCtx(surfaceOf(linear)).imageSmoothingQuality).toBe("medium");
    expect(mustCtx(surfaceOf(cubic)).imageSmoothingQuality).toBe("high");
  });

  it("自动档按放大/缩小选不同质量", () => {
    const doc = docFromBlank(16, 16, "t", "transparent");
    const down = resizeDocument(doc, 8, 8, "auto");
    const up = resizeDocument(doc, 32, 32, "auto");
    expect(mustCtx(surfaceOf(down)).imageSmoothingQuality).toBe("high");
    expect(mustCtx(surfaceOf(up)).imageSmoothingQuality).toBe("medium");
  });

  it("较锐利 / 较平滑 / 保留细节多跑一遍后处理，普通档不跑", () => {
    const doc = docFromBlank(16, 16, "t", "transparent");
    expect(postPasses(surfaceOf(resizeDocument(doc, 8, 8, "bicubic")))).toBe(0);
    expect(postPasses(surfaceOf(resizeDocument(doc, 8, 8, "bicubicSharper")))).toBe(1);
    expect(postPasses(surfaceOf(resizeDocument(doc, 8, 8, "bicubicSmoother")))).toBe(1);
    expect(postPasses(surfaceOf(resizeDocument(doc, 8, 8, "preserveDetails")))).toBe(1);
  });

  it("蒙版与选区不被锐化后处理，避免边缘抬白", () => {
    const base = docFromBlank(16, 16, "t", "transparent");
    const doc = {
      ...base,
      layers: base.layers.map((l) => ({ ...l, mask: l.surface })),
      selection: base.layers[0].surface,
    };
    const out = resizeDocument(doc, 8, 8, "bicubicSharper");
    expect(postPasses(out.layers[0].mask as HTMLCanvasElement)).toBe(0);
    expect(postPasses(out.selection as HTMLCanvasElement)).toBe(0);
  });
});
