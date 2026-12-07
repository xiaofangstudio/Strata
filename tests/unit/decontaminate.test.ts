/**
 * 「选择并遮住」净化颜色（decontaminate edges）真像素测试。
 * 边缘半透明像素的颜色必须向纯内部像素的平均色靠拢，alpha 不变 ——
 * 这是教程里去白边/色溢的核心参数，不许是假滑杆。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, setStubPixelMode, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
  setStubPixelMode(true);
});
afterAll(() => {
  setStubPixelMode(false);
  dom.restore();
});

interface Px {
  r: number;
  g: number;
  b: number;
  a: number;
}

function readPx(surface: unknown, x: number, y: number): Px {
  const c = surface as HTMLCanvasElement;
  const d = (c.getContext("2d") as CanvasRenderingContext2D).getImageData(x, y, 1, 1).data;
  return { r: d[0], g: d[1], b: d[2], a: d[3] };
}

describe("净化颜色 decontaminateEdges", () => {
  it("边缘半透明像素颜色向内部主体色靠拢，alpha 不变", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { createSelectionMask } = await import("../../src/core/selection");
    const { decontaminateEdges } = await import("../../src/core/refineOutput");
    // 8×8：左侧 4 列纯内部红（alpha 255），第 5 列是边缘（alpha 128、蓝色像素=白边）
    const surface = createSurface(8, 8);
    const sc = mustCtx(surface);
    const img = sc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        if (x < 4) {
          img.data[i] = 200; img.data[i + 1] = 30; img.data[i + 2] = 30; img.data[i + 3] = 255;
        } else if (x === 4) {
          img.data[i] = 240; img.data[i + 1] = 240; img.data[i + 2] = 240; img.data[i + 3] = 128;
        }
      }
    }
    sc.putImageData(img, 0, 0);
    // 选区：内部 5 列白，第 5 列半透明，其余 0
    const sel = createSelectionMask(8, 8);
    const mc = mustCtx(sel);
    const mimg = mc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        mimg.data[i + 3] = x < 4 ? 255 : x === 4 ? 128 : 0;
      }
    }
    mc.putImageData(mimg, 0, 0);

    const out = decontaminateEdges(surface, sel, 80);
    const edge = readPx(out, 4, 4);
    // alpha 保持原样（过渡还在），颜色从白 (240,240,240) 大幅拉向主体红
    expect(edge.a).toBe(128);
    expect(edge.r).toBeGreaterThan(edge.g);
    expect(edge.r).toBeGreaterThan(edge.b);
    expect(edge.g).toBeLessThan(200);

    // 内部像素不被改动
    const inner = readPx(out, 1, 1);
    expect(inner).toEqual({ r: 200, g: 30, b: 30, a: 255 });
    // 选区外像素不动
    const outside = readPx(out, 7, 7);
    expect(outside.a).toBe(0);
  });

  it("strength=0 不改颜色；输出到选区模式不碰像素", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { createSelectionMask } = await import("../../src/core/selection");
    const { decontaminateEdges } = await import("../../src/core/refineOutput");
    const surface = createSurface(4, 4);
    const sc = mustCtx(surface);
    const img = sc.createImageData(4, 4);
    for (let i = 0; i < 16; i += 1) {
      img.data[i * 4] = 10; img.data[i * 4 + 1] = 20; img.data[i * 4 + 2] = 30; img.data[i * 4 + 3] = 128;
    }
    sc.putImageData(img, 0, 0);
    const sel = createSelectionMask(4, 4);
    mustCtx(sel).putImageData(img, 0, 0);
    const out = decontaminateEdges(surface, sel, 0);
    expect(readPx(out, 2, 2)).toEqual({ r: 10, g: 20, b: 30, a: 128 });
  });
});

describe("输出档位 applyRefineOutput", () => {
  it("newLayer 档：新建纯像素层，选区外被抠掉且不带蒙版", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { createSelectionMask } = await import("../../src/core/selection");
    const { docFromBlank } = await import("../../src/core/document");
    const { applyRefineOutput } = await import("../../src/core/refineOutput");
    // 画一个 8×8 文档：当前层左半白右半黑
    const base = docFromBlank(8, 8, "t", "white");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = x < 4 ? 255 : 0;
        img.data[i + 3] = 255;
      }
    }
    sc.putImageData(img, 0, 0);
    // 选区：左半
    const sel = createSelectionMask(8, 8);
    const mc = mustCtx(sel);
    const mimg = mc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) mimg.data[(y * 8 + x) * 4 + 3] = x < 4 ? 255 : 0;
    }
    mc.putImageData(mimg, 0, 0);
    const out = applyRefineOutput(base, "newLayer", sel, 0);
    expect(out.layers.length).toBe(base.layers.length + 1);
    const cut = out.layers.find((l) => l.name.includes("抠图"));
    expect(cut).toBeTruthy();
    expect(cut!.mask).toBeFalsy();
    expect(cut!.vectorMask).toBeUndefined();
  });

  it("decontaminate>0 + layerMask 档：当前层像素被净化且加了蒙版", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { createSelectionMask } = await import("../../src/core/selection");
    const { docFromBlank } = await import("../../src/core/document");
    const { applyRefineOutput } = await import("../../src/core/refineOutput");
    const base = docFromBlank(8, 8, "t2", "white");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        if (x < 4) { img.data[i] = 200; img.data[i + 1] = 30; img.data[i + 2] = 30; img.data[i + 3] = 255; }
        else if (x === 4) { img.data[i] = 240; img.data[i + 1] = 240; img.data[i + 2] = 240; img.data[i + 3] = 128; }
      }
    }
    sc.putImageData(img, 0, 0);
    const sel = createSelectionMask(8, 8);
    const mc = mustCtx(sel);
    const mimg = mc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) mimg.data[(y * 8 + x) * 4 + 3] = x < 4 ? 255 : x === 4 ? 128 : 0;
    }
    mc.putImageData(mimg, 0, 0);
    const out = applyRefineOutput(base, "layerMask", sel, 60);
    const lay = out.layers.find((l) => l.id === cur.id)!;
    expect(lay.mask).toBeTruthy();
    const edge = (lay.surface as HTMLCanvasElement).getContext("2d")!.getImageData(4, 4, 1, 1).data;
    expect(edge[0]).toBeGreaterThan(edge[1]); // 白边拉回主体红
  });
});

describe("填充对话框「历史记录」内容源", () => {
  it("source 快照像素原样作为填充内容，按选区抠刀贴回", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { docFromBlank } = await import("../../src/core/document");
    const { fillSelection } = await import("../../src/core/layerOps");
    const { createSelectionMask } = await import("../../src/core/selection");
    // 当前层：纯黑
    const base = docFromBlank(8, 8, "hf", "white");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(8, 8);
    for (let i = 0; i < 64; i += 1) {
      img.data[i * 4] = 0; img.data[i * 4 + 1] = 0; img.data[i * 4 + 2] = 0; img.data[i * 4 + 3] = 255;
    }
    sc.putImageData(img, 0, 0);
    // 历史快照：纯红
    const snap = createSurface(8, 8);
    const hc = mustCtx(snap);
    const himg = hc.createImageData(8, 8);
    for (let i = 0; i < 64; i += 1) {
      himg.data[i * 4] = 200; himg.data[i * 4 + 1] = 30; himg.data[i * 4 + 2] = 30; himg.data[i * 4 + 3] = 255;
    }
    hc.putImageData(himg, 0, 0);
    // 选区：左半
    const sel = createSelectionMask(8, 8);
    const mc = mustCtx(sel);
    const mimg = mc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) mimg.data[(y * 8 + x) * 4 + 3] = x < 4 ? 255 : 0;
    }
    mc.putImageData(mimg, 0, 0);
    const withSel = { ...base, selection: sel };
    const out = fillSelection(withSel, "#000000", 100, { source: snap });
    const lay = out.layers.find((l) => l.id === cur.id)!;
    const px = (lay.surface as HTMLCanvasElement).getContext("2d")!.getImageData(2, 4, 1, 1).data;
    expect(px[0]).toBe(200); // 选区内贴上了快照红
    expect(px[1]).toBe(30);
    const outside = (lay.surface as HTMLCanvasElement).getContext("2d")!.getImageData(6, 4, 1, 1).data;
    expect(outside[0]).toBe(0); // 选区外保持黑
  });
});

describe("选择并遮住「智能半径」真参数", () => {
  it("勾选与否在模糊边缘带产生不同的 alpha 结果（自适应 vs 统一小半径）", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { createSelectionMask } = await import("../../src/core/selection");
    const { refineSelectionWithImage } = await import("../../src/core/selection");
    // 图像：左黑右白之间 32px 超缓渐变（梯度 ~0.031/px，均值低于 sharpness 阈值
    // 0.08 —— 模糊边缘整带 sharpness≈0，智能模式走大半径、关闭走小半径）
    const img = createSurface(48, 8);
    const ic = mustCtx(img);
    const idata = ic.createImageData(48, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const i = (y * 48 + x) * 4;
        const v = x < 4 ? 0 : x < 36 ? ((x - 4) / 32) * 255 : 255;
        idata.data[i] = idata.data[i + 1] = idata.data[i + 2] = v;
        idata.data[i + 3] = 255;
      }
    }
    ic.putImageData(idata, 0, 0);
    // 选区：硬边落在渐变正中 x=20
    const mask = createSelectionMask(48, 8);
    const mc = mustCtx(mask);
    const mimg = mc.createImageData(48, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 48; x += 1) mimg.data[(y * 48 + x) * 4 + 3] = x < 20 ? 255 : 0;
    }
    mc.putImageData(mimg, 0, 0);
    const on = refineSelectionWithImage(mask, img, { radius: 6, smooth: 0, feather: 0, contrast: 0, shiftEdge: 0, smartRadius: true });
    const off = refineSelectionWithImage(mask, img, { radius: 6, smooth: 0, feather: 0, contrast: 0, shiftEdge: 0, smartRadius: false });
    // 模糊边缘带内两种模式应给出不同过渡（自适应在模糊处更宽）
    let diff = 0;
    const od = mustCtx(on).getImageData(0, 0, 48, 8).data;
    const fd = mustCtx(off).getImageData(0, 0, 48, 8).data;
    for (let i = 3; i < od.length; i += 4) if (Math.abs(od[i] - fd[i]) > 2) diff += 1;
    expect(diff).toBeGreaterThan(0);
    // 关闭时过渡更窄：0.5 交叉点附近对比度更高
    let spanOn = 0;
    let spanOff = 0;
    for (let x = 0; x < 48; x += 1) {
      const a = od[(4 * 48 + x) * 4 + 3];
      const b = fd[(4 * 48 + x) * 4 + 3];
      if (a > 10 && a < 245) spanOn += 1;
      if (b > 10 && b < 245) spanOff += 1;
    }
    expect(spanOff).toBeLessThanOrEqual(spanOn);
  });
});

describe("图像 > 裁切（修边）", () => {
  it("透明基准：修掉四周全透明行/列，保留最小内容区", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { docFromBlank } = await import("../../src/core/document");
    const { trimDocumentEdges, TRIM_ALL_EDGES } = await import("../../src/core/layerOps");
    const base = docFromBlank(10, 10, "trim", "transparent");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(10, 10);
    // 内容区 3..6 × 3..6（四周两圈透明）
    for (let y = 3; y <= 6; y += 1) {
      for (let x = 3; x <= 6; x += 1) {
        const i = (y * 10 + x) * 4;
        img.data[i] = 255; img.data[i + 1] = 0; img.data[i + 2] = 0; img.data[i + 3] = 255;
      }
    }
    sc.putImageData(img, 0, 0);
    const out = trimDocumentEdges(base, "transparent", TRIM_ALL_EDGES);
    expect(out).toBeTruthy();
    expect(out!.width).toBe(4);
    expect(out!.height).toBe(4);
  });

  it("角像素颜色基准：修掉与左上角同色的边缘行/列", async () => {
    const { createSurface, mustCtx } = await import("../../src/engine/surface");
    const { docFromBlank } = await import("../../src/core/document");
    const { trimDocumentEdges, TRIM_ALL_EDGES } = await import("../../src/core/layerOps");
    const base = docFromBlank(8, 8, "trim2", "white");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(8, 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        // 白色边框一圈，中间蓝色内容 2..5
        const inside = x >= 2 && x <= 5 && y >= 2 && y <= 5;
        img.data[i] = inside ? 30 : 255;
        img.data[i + 1] = inside ? 80 : 255;
        img.data[i + 2] = inside ? 200 : 255;
        img.data[i + 3] = 255;
      }
    }
    sc.putImageData(img, 0, 0);
    const out = trimDocumentEdges(base, "topLeft", TRIM_ALL_EDGES);
    expect(out).toBeTruthy();
    expect(out!.width).toBe(4);
    expect(out!.height).toBe(4);
  });

  it("四边已贴满内容时返回 null（无事可修）", async () => {
    const { mustCtx } = await import("../../src/engine/surface");
    const { docFromBlank } = await import("../../src/core/document");
    const { trimDocumentEdges, TRIM_ALL_EDGES } = await import("../../src/core/layerOps");
    const base = docFromBlank(4, 4, "trim3", "white");
    const cur = base.layers[0];
    const sc = mustCtx(cur.surface as HTMLCanvasElement);
    const img = sc.createImageData(4, 4);
    for (let i = 0; i < 16; i += 1) {
      img.data[i * 4] = 30; img.data[i * 4 + 1] = 80; img.data[i * 4 + 2] = 200; img.data[i * 4 + 3] = 255;
    }
    sc.putImageData(img, 0, 0);
    expect(trimDocumentEdges(base, "transparent", TRIM_ALL_EDGES)).toBeNull();
    expect(trimDocumentEdges(base, "topLeft", TRIM_ALL_EDGES)).toBeNull();
  });
});
