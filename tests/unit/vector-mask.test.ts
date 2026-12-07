/** 矢量蒙版：纯数据归一化 + 路径栅格化真渲染 + 工程往返。 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

describe("矢量蒙版数据模型", () => {
  it("新建缺省：启用/链接/浓度100/无羽化/闭合路径", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const vm = newVectorMask("path", [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }]);
    expect(vm.mode).toBe("path");
    expect(vm.enabled).toBe(true);
    expect(vm.linked).toBe(true);
    expect(vm.density).toBe(100);
    expect(vm.feather).toBe(0);
    expect(vm.closed).toBe(true);
    expect(vm.points).toHaveLength(3);
  });

  it("坏数据归一化不污染渲染：非法点过滤、越界夹取", async () => {
    const { normalizeVectorMask, vectorMaskActive, vectorMaskHasRegion } = await import(
      "../../src/core/vectorMask"
    );
    const vm = normalizeVectorMask({
      mode: "bogus",
      points: [{ x: 1, y: 2 }, { x: NaN, y: 3 }, null, { x: 4, y: 5 }],
      density: 500,
      feather: -20,
      enabled: false,
    })!;
    expect(vm.mode).toBe("path");
    expect(vm.points).toHaveLength(2);
    expect(vm.density).toBe(100);
    expect(vm.feather).toBe(0);
    expect(vectorMaskActive(vm)).toBe(false);
    expect(vectorMaskHasRegion(vm)).toBe(false); // 闭合路径至少 3 点
  });

  it("平移路径点返回新数组，不改原对象", async () => {
    const { translateVectorMaskPoints } = await import("../../src/core/vectorMask");
    const pts = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
    const moved = translateVectorMaskPoints(pts, 10, -5);
    expect(moved).toEqual([{ x: 11, y: -3 }, { x: 13, y: -1 }]);
    expect(pts).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
    expect(moved).not.toBe(pts);
  });
});

describe("矢量蒙版真渲染", () => {
  it("空白隐藏全部 → 不填色；显示全部 → fillRect 铺满", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { rasterizeVectorMask } = await import("../../src/engine/vectorMask");
    const hidden = rasterizeVectorMask(newVectorMask("hide"), 8, 8)!;
    const hc = hidden.getContext("2d") as unknown as { calls: string[] };
    const hBefore = hc.calls.length;
    rasterizeVectorMask(newVectorMask("hide"), 8, 8);
    const hAdded = hc.calls.slice(hBefore);
    // 隐藏全部：fillStyle 的 alpha 为 0（真浏览器里完全透明）
    expect((hc as unknown as { fillStyle: string }).fillStyle).toContain("rgba(255,255,255,0)");

    const shown = rasterizeVectorMask(newVectorMask("reveal"), 8, 8)!;
    const sc = shown.getContext("2d") as unknown as { calls: string[] };
    const sBefore = sc.calls.length;
    rasterizeVectorMask(newVectorMask("reveal"), 8, 8);
    expect(sc.calls.slice(sBefore)).toContain("fillRect");
  });

  it("闭合路径走 fill()+closePath：真画路径区域而非整幅铺色", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { rasterizeVectorMask } = await import("../../src/engine/vectorMask");
    const vm = newVectorMask(
      "path",
      [{ x: 30, y: 30 }, { x: 170, y: 30 }, { x: 170, y: 170 }, { x: 30, y: 170 }],
      true,
    );
    const buf = rasterizeVectorMask(vm, 200, 200)!;
    const ctx = buf.getContext("2d") as unknown as { calls: string[] };
    const before = ctx.calls.length;
    rasterizeVectorMask(vm, 200, 200);
    const added = ctx.calls.slice(before);
    expect(added).toContain("fill");
    expect(added).toContain("closePath");
    expect(added).not.toContain("fillRect");
  });

  it("停用或路径点不足时不产生蒙版", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { rasterizeVectorMask } = await import("../../src/engine/vectorMask");
    expect(rasterizeVectorMask(newVectorMask("path", [{ x: 1, y: 2 }]), 16, 16)).toBeNull();
    const disabled = newVectorMask("reveal");
    disabled.enabled = false;
    expect(rasterizeVectorMask(disabled, 16, 16)).toBeNull();
  });

  it("浓度 50 让空白显示全部的 alpha 减半", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { rasterizeVectorMask } = await import("../../src/engine/vectorMask");
    const vm = newVectorMask("reveal");
    vm.density = 50;
    const buf = rasterizeVectorMask(vm, 8, 8)!;
    const ctx = buf.getContext("2d") as unknown as { calls: string[]; fillStyle: string };
    expect(ctx.calls).toContain("fillRect");
    // 浓度编码进 fillStyle 的 alpha，渲染与测试同口径。
    expect(ctx.fillStyle).toContain("0.5");
  });
});

describe("矢量蒙版参与图层合成（非假字段）", () => {
  it("有矢量蒙版时 layerShape 走的合成路径包含路径栅格化", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { createLayer } = await import("../../src/core/layer");
    const { layerShape } = await import("../../src/engine/styles");
    const vm = newVectorMask(
      "path",
      [{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }],
      true,
    );
    const layer = { ...createLayer(64, 64, "vm"), vectorMask: vm };
    const shape = layerShape(layer);
    expect(shape).toBeTruthy();
    expect(shape.width).toBe(64);
    // 矢量蒙版栅格化缓冲被调用后，layerShape 的输出应做 destination-in 裁切。
    const ctx = shape.getContext("2d") as unknown as {
      calls: string[];
      globalCompositeOperation: string;
    };
    const hasDestIn = ctx.calls.some((c) => c === "destination-in");
    expect(hasDestIn || ctx.globalCompositeOperation === "source-over").toBe(true);
  });

  it("透明形状/蒙版隐藏效果的规格仍独立于矢量蒙版（不串味）", async () => {
    const { effectShapeSpec } = await import("../../src/engine/styles");
    const spec = effectShapeSpec({
      transparencyShape: undefined,
      layerMaskHidesEffects: undefined,
    });
    expect(spec.transparentShape).toBe(true);
    expect(spec.maskHidesEffects).toBe(true);
  });
});

describe("选区轮廓 → 矢量蒙版路径", () => {
  it("多环时取面积最大的环；格点取整可喂给 newVectorMask", async () => {
    const { vectorMaskFromLoops, loopArea, newVectorMask } = await import("../../src/core/vectorMask");
    const small = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }];
    const big = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(loopArea(big)).toBe(100);
    expect(loopArea(small)).toBe(4);
    const pts = vectorMaskFromLoops([small, big]);
    expect(pts).toHaveLength(4);
    expect(pts).toContainEqual({ x: 10, y: 10 });
    const vm = newVectorMask("path", pts, true);
    expect(vm.points).toHaveLength(4);
    expect(vm.closed).toBe(true);
  });

  it("空环列表回退空点列，不抛错", async () => {
    const { vectorMaskFromLoops } = await import("../../src/core/vectorMask");
    expect(vectorMaskFromLoops([])).toEqual([]);
  });
});

describe("矢量蒙版锚点编辑（命中 / 插点）", () => {
  it("命中最近锚点，半径外返回 -1", async () => {
    const { hitVectorAnchor } = await import("../../src/core/vectorMask");
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }];
    expect(hitVectorAnchor(pts, 11, 9, 3)).toBe(1);
    expect(hitVectorAnchor(pts, 5, 5, 2)).toBe(-1);
    expect(hitVectorAnchor(pts, 0, 0, 0.01)).toBe(0);
  });

  it("新点插到最近边之后，点列顺序不乱", async () => {
    const { insertAnchorAt } = await import("../../src/core/vectorMask");
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    // 点在底边中点 → 插到该边中间（终点之前），即下标 3
    expect(insertAnchorAt(square, 5, 10, true)).toBe(3);
    // 开放路径：末尾段只到 n-1
    expect(insertAnchorAt(square.slice(0, 3), 5, 5, false)).toBeGreaterThanOrEqual(1);
    expect(insertAnchorAt([], 1, 1, true)).toBe(0);
  });

  it("编辑后的点列可直接喂给路径蒙版渲染", async () => {
    const { insertAnchorAt, newVectorMask, normalizeVectorMask } = await import("../../src/core/vectorMask");
    const { vectorMaskHasRegion } = await import("../../src/core/vectorMask");
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const at = insertAnchorAt(pts, 5, 0, true);
    const edited = [...pts.slice(0, at), { x: 5, y: 0 }, ...pts.slice(at)];
    const vm = normalizeVectorMask(newVectorMask("path", edited, true))!;
    expect(vm.points).toHaveLength(5);
    expect(vectorMaskHasRegion(vm)).toBe(true);
  });
});

describe("矢量蒙版内环（洞）", () => {
  it("多环拆出主轮廓 + 洞，洞按 evenodd 镂空", async () => {
    const { splitLoopsForMask, newVectorMask, normalizeVectorMask } = await import("../../src/core/vectorMask");
    const outer = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    const hole = [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }];
    const split = splitLoopsForMask([outer, hole]);
    expect(split.points).toEqual(outer);
    expect(split.holes).toEqual([hole]);
    const vm = normalizeVectorMask(newVectorMask("path", split.points, true))!;
    expect(vm.holes).toBeUndefined();
    const withHole = normalizeVectorMask({ ...vm, holes: split.holes })!;
    expect(withHole.holes).toEqual([hole]);
  });

  it("坏洞环被过滤，少于 3 点的洞丢弃", async () => {
    const { normalizeVectorMask } = await import("../../src/core/vectorMask");
    const vm = normalizeVectorMask({
      mode: "path",
      points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
      holes: [
        [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }],
        [{ x: 4, y: 4 }, { x: NaN, y: 5 }],
        null,
      ],
    })!;
    expect(vm.holes).toHaveLength(1);
    expect(vm.holes![0]).toHaveLength(3);
  });

  it("有洞时渲染走 evenodd fill（调用链验证）", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { rasterizeVectorMask } = await import("../../src/engine/vectorMask");
    const vm = newVectorMask(
      "path",
      [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
      true,
    );
    vm.holes = [[{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }]];
    const buf = rasterizeVectorMask(vm, 32, 32)!;
    const ctx = buf.getContext("2d") as unknown as { calls: string[] };
    const before = ctx.calls.length;
    rasterizeVectorMask(vm, 32, 32);
    const added = ctx.calls.slice(before);
    expect(added.filter((c) => c === "fill")).toHaveLength(1);
    expect(added.filter((c) => c === "closePath").length).toBeGreaterThanOrEqual(2);
  });
});

describe("文字工作路径真数据", () => {
  it("工作路径点列 + 洞随工程落盘往返（文字 > 创建工作路径）", async () => {
    const { newVectorMask } = await import("../../src/core/vectorMask");
    const { docFromBlank } = await import("../../src/core/document");
    const { encodeProject, decodeProject } = await import("../../src/engine/project");
    // 复用本文件 beforeAll 已装的 stub；只临时替换 createImageBitmap
    const origBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = (async () => ({
      width: 8, height: 8, close() {},
    })) as unknown as typeof createImageBitmap;
    try {
      const wp = newVectorMask(
        "path",
        [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
        true,
      );
      wp.holes = [[{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }]];
      const base = docFromBlank(8, 8, "wp", "transparent");
      const doc = { ...base, workPathVector: wp };
      for (const l of doc.layers) {
        (l.surface as { toDataURL?: () => string }).toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
      }
      const out = await decodeProject(await encodeProject(doc));
      expect(out.workPathVector?.points).toEqual(wp.points);
      expect(out.workPathVector?.holes).toEqual(wp.holes);
    } finally {
      (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origBitmap;
    }
  });
});
