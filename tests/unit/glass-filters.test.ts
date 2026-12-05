/**
 * 玻璃 / 长虹玻璃 / 外部置换图真值测试。
 * 教程截图里这些滤镜有真实参数（扭曲度、平滑度、纹理、缩放、置换图），
 * 这里逐个断言参数真的改变像素，杜绝「有入口没算法」。
 */
import { describe, expect, it } from "vitest";
import {
  FILTER_DEFS,
  filterDef,
  filterParams,
} from "../../src/engine/filters/defs";
import { makeBuffer, type RgbaBuffer } from "../../src/engine/filters/kernels";
import {
  displaceWithMap,
  getTextureMap,
  glass,
  registerTextureMap,
  reedGlass,
  textureMapName,
} from "../../src/engine/filters/glass";
import { RAW } from "../../src/ui/components/menuCatalog.data";

/** 64×64 棋盘 + 竖向彩条：位移类算法在这里一定看得出差别。 */
function sample(): RgbaBuffer {
  const buf = makeBuffer(64, 64);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const o = (y * 64 + x) * 4;
      buf.data[o] = x < 32 ? 240 : 20;
      buf.data[o + 1] = y < 32 ? 210 : 40;
      buf.data[o + 2] = (x * 4) % 256;
      buf.data[o + 3] = 255;
    }
  }
  return buf;
}

function diff(a: RgbaBuffer, b: RgbaBuffer): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2]) >=
      3
    ) {
      n += 1;
    }
  }
  return n;
}

describe("外部纹理图登记", () => {
  it("载入后拿到稳定 id，能按 id 取回名称与像素", () => {
    const d = new Uint8ClampedArray([255, 128, 0, 255, 0, 255, 0, 255]);
    const id = registerTextureMap(d, 2, 2, "test-map.png");
    const map = getTextureMap(id);
    expect(map?.name).toBe("test-map.png");
    expect(map?.width).toBe(2);
    expect(textureMapName(id)).toBe("test-map.png");
    // 入参再改不能污染已登记纹理
    d[0] = 0;
    expect(map?.data[0]).toBe(255);
  });
});

describe("玻璃滤镜", () => {
  it("默认参数真的折射像素，扭曲度为 0 时保持原图", () => {
    const src = sample();
    const out = glass(src, 50, 5, 2, 100, 0, 0);
    expect(diff(src, out)).toBeGreaterThan(200);
    const zero = glass(src, 0, 5, 2, 100, 0, 0);
    expect(diff(src, zero)).toBe(0);
  });

  it("四种内置纹理彼此不同，反相改变位移方向", () => {
    const src = sample();
    const block = glass(src, 70, 3, 0, 100, 0, 0);
    const canvas = glass(src, 70, 3, 1, 100, 0, 0);
    const frost = glass(src, 70, 3, 2, 100, 0, 0);
    const lens = glass(src, 70, 3, 3, 100, 0, 0);
    expect(diff(block, canvas)).toBeGreaterThan(50);
    expect(diff(canvas, frost)).toBeGreaterThan(50);
    expect(diff(frost, lens)).toBeGreaterThan(50);
    expect(diff(frost, glass(src, 70, 3, 2, 100, 1, 0))).toBeGreaterThan(50);
  });

  it("缩放与平滑度都是真参数", () => {
    const src = sample();
    const a = glass(src, 70, 1, 2, 50, 0, 0);
    const b = glass(src, 70, 18, 2, 50, 0, 0);
    const c = glass(src, 70, 1, 2, 190, 0, 0);
    expect(diff(a, b)).toBeGreaterThan(50);
    expect(diff(a, c)).toBeGreaterThan(50);
  });

  it("载入的纹理图真的驱动玻璃折射", () => {
    const src = sample();
    const w = 16;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i += 1) {
      data[i * 4] = i % 2 === 0 ? 255 : 0;
      data[i * 4 + 1] = 128;
      data[i * 4 + 3] = 255;
    }
    const id = registerTextureMap(data, w, w, "glass-map.png");
    const out = glass(src, 80, 2, 4, 100, 0, id);
    expect(diff(src, out)).toBeGreaterThan(200);
    expect(diff(out, glass(src, 80, 2, 4, 100, 0, 0))).toBeGreaterThan(50);
  });
});

describe("长虹玻璃滤镜", () => {
  it("竖条纹产生横向折射，间距与强度都改变结果", () => {
    const src = sample();
    const a = reedGlass(src, 18, 65, 4, 0, 20);
    expect(diff(src, a)).toBeGreaterThan(200);
    expect(diff(a, reedGlass(src, 40, 65, 4, 0, 20))).toBeGreaterThan(50);
    expect(diff(a, reedGlass(src, 18, 100, 4, 0, 20))).toBeGreaterThan(50);
    expect(diff(a, reedGlass(src, 18, 0, 4, 0, 20))).toBeGreaterThan(50);
  });

  it("三种方向与磨砂颗粒都真的生效", () => {
    const src = sample();
    const vert = reedGlass(src, 18, 70, 3, 0, 20);
    const horiz = reedGlass(src, 18, 70, 3, 1, 20);
    const diag = reedGlass(src, 18, 70, 3, 2, 20);
    expect(diff(vert, horiz)).toBeGreaterThan(50);
    expect(diff(vert, diag)).toBeGreaterThan(50);
    expect(diff(vert, reedGlass(src, 18, 70, 3, 0, 90))).toBeGreaterThan(20);
  });
});

describe("置换滤镜官方语义", () => {
  it("外部图红通道推 x、绿通道推 y，128 灰不位移", () => {
    const src = sample();
    const w = 32;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i += 1) {
      data[i * 4] = 255; // +127/255 * h
      data[i * 4 + 1] = 0; // -128/255 * v
      data[i * 4 + 3] = 255;
    }
    const id = registerTextureMap(data, w, w, "displace-map.png");
    const out = displaceWithMap(src, 40, 40, 0, 0, id, 0);
    expect(diff(src, out)).toBeGreaterThan(500);
    // 同一张全 128 灰图不应搬动任何像素
    data.fill(128);
    const neutralId = registerTextureMap(data, w, w, "neutral.png");
    const neutral = displaceWithMap(src, 40, 40, 0, 0, neutralId, 0);
    expect(diff(src, neutral)).toBe(0);
  });

  it("伸展以适合 / 拼贴与折回 / 重复边缘像素都改变输出", () => {
    const src = sample();
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
    const id = registerTextureMap(data, 2, 2, "tile.png");
    const stretch = displaceWithMap(src, 30, 30, 0, 0, id, 0);
    const tile = displaceWithMap(src, 30, 30, 0, 0, id, 1);
    expect(diff(stretch, tile)).toBeGreaterThan(50);
    expect(diff(stretch, displaceWithMap(src, 30, 30, 0, 1, id, 0))).toBeGreaterThan(20);
  });
});

describe("注册表与菜单接线", () => {
  it("三个滤镜都在注册表和菜单里", () => {
    for (const id of [
      "filter.distort.glass",
      "filter.distort.reededGlass",
      "filter.distort.displace",
    ]) {
      const def = filterDef(id);
      expect(def, id).toBeDefined();
      expect(RAW.some((row) => row[3] === id), `菜单缺 ${id}`).toBe(true);
      expect(Object.keys(filterParams(def!)).length).toBe(def!.params.length);
    }
    expect(FILTER_DEFS.some((d) => d.id === "filter.distort.glass")).toBe(true);
  });
});
