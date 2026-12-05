/**
 * 图层样式渐变叠加真值测试。
 * 截图里有色标 / 不透明度 / 角度 / 反向 / 缩放 / 与图层对齐，这里逐项验证，
 * 杜绝「只有一个 color→透明」的假渐变叠加。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_STYLE_GRADIENT,
  normalizeStyleStops,
  sampleStyleGradient,
  styleGradientCss,
  styleGradientEnds,
  styleStopCss,
  type StyleGradientStop,
} from "../../src/core/styleGradient";
import { newLayerStyle } from "../../src/core/layer";
import { applyGlobalLightToStyles } from "../../src/core/layerOps";
import { installDomStub, setStubPixelMode, type DomStub } from "../helpers/canvas";

const stops: StyleGradientStop[] = [
  { at: 0.7, color: "#ff0000", alpha: 100 },
  { at: 0, color: "#0000ff", alpha: 0 },
  { at: 0.35, color: "#00ff00", alpha: 50 },
];

describe("色标归一化", () => {
  it("按位置排序并夹取，少于两个色标时回到默认", () => {
    const n = normalizeStyleStops(stops);
    expect(n.map((s) => s.at)).toEqual([0, 0.35, 0.7]);
    expect(normalizeStyleStops([{ at: 2, color: "#fff", alpha: 500 }])[0].alpha).toBe(100);
    expect(normalizeStyleStops([])).toEqual(DEFAULT_STYLE_GRADIENT);
  });
});

describe("渐变取色", () => {
  it("端点取端点颜色，中间线性插值，alpha 一起插值", () => {
    const n = normalizeStyleStops(stops);
    expect(sampleStyleGradient(n, 0)).toEqual([0, 0, 255, 0]);
    expect(sampleStyleGradient(n, 0.7)).toEqual([255, 0, 0, 255]);
    const mid = sampleStyleGradient(n, 0.35);
    expect(mid[1]).toBe(255);
    expect(mid[3]).toBeCloseTo(128, -1);
    expect(sampleStyleGradient(n, -1)).toEqual(sampleStyleGradient(n, 0));
    expect(sampleStyleGradient(n, 9)).toEqual(sampleStyleGradient(n, 1));
  });

  it("单色标 CSS 直接输出颜色与不透明度", () => {
    expect(styleStopCss({ at: 0, color: "#ff8800", alpha: 50 })).toBe("rgba(255,136,0,0.5000)");
    expect(styleGradientCss(normalizeStyleStops(stops), 0)).toContain("rgba(0,0,255,0.0000)");
  });
});

describe("渐变几何", () => {
  it("0° 横向、90° 纵向，缩放改变跨度", () => {
    const a = styleGradientEnds(0, 10, 10, 100, 50, 100);
    expect(a.y0).toBe(35);
    expect(a.y1).toBe(35);
    expect(a.x1).toBeGreaterThan(a.x0);

    const b = styleGradientEnds(90, 10, 10, 100, 50, 100);
    expect(b.x0).toBe(60);
    expect(b.x1).toBe(60);
    expect(b.y1).toBeGreaterThan(b.y0);

    const wide = styleGradientEnds(0, 0, 0, 100, 50, 200);
    expect(wide.x1 - wide.x0).toBeGreaterThan(a.x1 - a.x0);
  });
});

describe("图层样式模型", () => {
  it("渐变叠加默认带角度 90，色标字段可随样式落盘", () => {
    const s = newLayerStyle("gradientoverlay");
    expect(s.angle).toBe(90);
    expect({ ...s, gradientStops: stops, gradientScale: 140, gradientReverse: true }).toMatchObject({
      gradientStops: stops,
      gradientScale: 140,
      gradientReverse: true,
    });
  });
});



describe("渐变叠加渲染", () => {
  let dom: DomStub;
  beforeAll(() => {
    dom = installDomStub();
  });
  afterAll(() => {
    dom.restore();
  });

  it("色标 / 角度 / 反向 / 缩放在渲染规格里真实生效", async () => {
    const { gradientOverlaySpec } = await import("../../src/engine/styles");
    const { createSurface } = await import("../../src/engine/surface");
    const eff = createSurface(40, 30);
    const baseStyle = newLayerStyle("gradientoverlay");

    const normal = gradientOverlaySpec(
      {
        ...baseStyle,
        angle: 90,
        gradientStops: stops,
        gradientScale: 100,
        gradientReverse: false,
        gradientAlign: false,
      },
      eff,
      40,
      30,
    );
    expect(normal.stops).toHaveLength(3);
    expect(normal.stops[1].css).toContain("rgba(0,255,0,0.5000)");
    expect(normal.ends.x0).toBe(normal.ends.x1);
    expect(normal.ends.y1).toBeGreaterThan(normal.ends.y0);

    const reversed = gradientOverlaySpec(
      {
        ...baseStyle,
        angle: 90,
        gradientStops: stops,
        gradientReverse: true,
        gradientAlign: false,
      },
      eff,
      40,
      30,
    );
    expect(reversed.stops[0].css).toContain("255,0,0");

    const zoomed = gradientOverlaySpec(
      { ...baseStyle, angle: 0, gradientStops: stops, gradientScale: 200, gradientAlign: false },
      eff,
      40,
      30,
    );
    expect(zoomed.ends.x1 - zoomed.ends.x0).toBeGreaterThan(normal.ends.y1 - normal.ends.y0);
  });
});


describe("等高线范围", () => {
  let dom: DomStub;
  beforeAll(() => {
    dom = installDomStub();
    setStubPixelMode(true);
  });
  afterAll(() => {
    setStubPixelMode(false);
    dom.restore();
  });

  it("范围 100 是原样映射，缩小范围真的改变等高线输出", async () => {
    const { applyContour } = await import("../../src/engine/contour");
    const { createSurface } = await import("../../src/engine/surface");
    const mk = () => {
      const cv = createSurface(1, 1);
      const ctx = cv.getContext("2d")!;
      const img = ctx.createImageData(1, 1);
      img.data[0] = 255;
      img.data[1] = 255;
      img.data[2] = 255;
      img.data[3] = 128;
      ctx.putImageData(img, 0, 0);
      return cv;
    };
    const a = mk();
    const b = mk();
    applyContour(a, "cone", 100);
    applyContour(b, "cone", 25);
    const c = mk();
    applyContour(c, "cone", 100, true);
    expect(c.getContext("2d")!.getImageData(0, 0, 1, 1).data[3]).toBe(
      255 - a.getContext("2d")!.getImageData(0, 0, 1, 1).data[3],
    );
    expect(a.getContext("2d")!.getImageData(0, 0, 1, 1).data[3]).not.toBe(
      b.getContext("2d")!.getImageData(0, 0, 1, 1).data[3],
    );
  });
});


describe("使用全局光", () => {
  it("勾选的样式角度跟随全局光，取消勾选的保留自己的角度", () => {
    const a = { ...newLayerStyle("dropshadow"), angle: 30 };
    const b = { ...newLayerStyle("innershadow"), angle: 200, useGlobalLight: false };
    const out = applyGlobalLightToStyles([a, b], 90);
    expect(out[0].angle).toBe(90);
    expect(out[1].angle).toBe(200);
    expect(a.angle).toBe(30); // 不原地改旧对象
  });
});
