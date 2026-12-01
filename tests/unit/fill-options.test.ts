/**
 * 填充对话框新增选项的契约测试。
 *
 * 替身不做真实光栅化，这里只验证控制流：来源是否走平铺、保留透明区域是否
 * 走遮罩裁剪、混合模式是否真的落到合成算子上。像素正确性由 e2e 负责。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fillSelection } from "../../src/core/layerOps";
import { docFromBlank } from "../../src/core/document";
import { installDomStub, type DomStub, type StubCanvas } from "../helpers/canvas";

let dom: DomStub;

beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

function blank() {
  return docFromBlank(8, 8, "fill", "transparent") as any;
}

function surfaceCtx(doc: any) {
  return (doc.layers[0].surface as StubCanvas).__ctx!;
}

describe("填充对话框选项", () => {
  it("保留透明区域走遮罩裁剪，不直接整层平铺", () => {
    const doc = blank();
    const plain = fillSelection(doc, "#ff0000", 100);
    const preserved = fillSelection(doc, "#ff0000", 100, { preserveTransparency: true });

    // 旧路径只有 cloneSurface 的一次 drawImage；新路径多一次 mask 裁剪
    expect(surfaceCtx(plain).drawImageCalls).toHaveLength(1);
    expect(surfaceCtx(preserved).drawImageCalls.length).toBeGreaterThan(1);
  });

  it("图案填充真的创建平铺纹理，而不是退回纯色", () => {
    const doc = blank();
    const tile = document.createElement("canvas") as unknown as HTMLCanvasElement;
    const before = dom.created.length;

    fillSelection(doc, "#ff0000", 100, { pattern: tile });

    const created = dom.created.slice(before);
    expect(created.some((c) => c.__ctx?.calls.includes("createPattern"))).toBe(true);
  });

  it("混合模式落到 Canvas2D 合成算子上", () => {
    const doc = blank();
    const next = fillSelection(doc, "#ff0000", 100, { blend: "multiply" });
    expect(surfaceCtx(next).globalCompositeOperation).toBe("multiply");
  });

  it("软件混合模式真的走逐像素路径", () => {
    const doc = blank();
    const next = fillSelection(doc, "#ff0000", 100, { blend: "linear-dodge" });
    expect(surfaceCtx(next).calls).toContain("putImageData");
  });

  it("旧签名仍然返回新文档且不改入参", () => {
    const doc = blank();
    const original = doc.layers[0].surface;
    const next = fillSelection(doc, "#00ff00", 50);
    expect(next).not.toBe(doc);
    expect(next.layers[0].surface).not.toBe(original);
    expect(doc.layers[0].surface).toBe(original);
  });
});
