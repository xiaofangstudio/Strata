/**
 * 斜面浮雕第 5 种「描边浮雕」真渲染测试。
 * style=4 必须生成一圈环带蒙版（bevel-ring SVG 滤镜），明暗剖面只落在这圈上，
 * 不能退化成 style=2 的「整幅画布浮雕」——那是带入口的假功能。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, type DomStub } from "../helpers/canvas";
import { createLayer, newLayerStyle } from "../../src/core/layer";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom?.restore();
});

describe("描边浮雕环带真渲染", () => {
  it("bevelStyle=4 画样式时创建 bevel-ring 滤镜；style=2 不创建", async () => {
    const { paintStyledLayer } = await import("../../src/engine/styles");
    const make = (style: number) => {
      const layer = createLayer(16, 16, "浮雕");
      layer.styles = [{ ...newLayerStyle("bevelemboss"), bevelStyle: style, size: 8, distance: 4 }];
      return layer;
    };
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d")!;

    paintStyledLayer(ctx, make(2));
    const before = dom.filters().filter((f) => (f.id || "").startsWith("bevel-ring-")).length;
    expect(before).toBe(0);

    paintStyledLayer(ctx, make(4));
    const after = dom.filters().filter((f) => (f.id || "").startsWith("bevel-ring-")).length;
    expect(after).toBe(1);
  });
});
