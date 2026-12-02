/**
 * Camera Raw 局部蒙版内核测试。
 *
 * 重点不是「按钮能点」，而是蒙版真的按几何 / 亮度 / 颜色算出了 alpha，
 * 并且 Add / Subtract / Invert 的组合语义正确 —— 这正是截图里那些控件
 * 背后必须成立的东西。
 */
import { describe, expect, it } from "vitest";
import {
  brushMaskAlpha,
  composeRawMaskAlpha,
  hexRgb,
  linearMaskAlpha,
  luminanceMaskAlpha,
  radialMaskAlpha,
  tintMaskAlpha,
  type RawMaskPart,
} from "../../src/core/rawMasks";

const alphaAt = (a: Uint8ClampedArray, w: number, x: number, y = 0): number =>
  a[(y * w + x) * 4 + 3];

function grayRow(values: number[]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(values.length * 4);
  values.forEach((v, i) => {
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  });
  return d;
}

describe("Camera Raw 几何蒙版", () => {
  it("线性渐变从起点选到终点不选", () => {
    const a = linearMaskAlpha(16, 1, 0, 0, 1, 0, 0.1);
    expect(alphaAt(a, 16, 0)).toBeGreaterThan(240);
    expect(alphaAt(a, 16, 8)).toBeGreaterThan(40);
    expect(alphaAt(a, 16, 15)).toBeLessThan(20);
  });

  it("径向渐变中心选中、角落未选", () => {
    const a = radialMaskAlpha(9, 9, 0.5, 0.5, 1, 0.5, 0.15);
    expect(alphaAt(a, 9, 4, 4)).toBeGreaterThan(250);
    expect(alphaAt(a, 9, 0, 0)).toBe(0);
  });

  it("明亮度范围只选中间那一段", () => {
    const d = grayRow([0, 64, 128, 255]);
    const a = luminanceMaskAlpha(d, 4, 1, 0.2, 0.45, 0);
    expect(alphaAt(a, 4, 0)).toBe(0);
    expect(alphaAt(a, 4, 1)).toBe(255);
    expect(alphaAt(a, 4, 2)).toBe(0);
    expect(alphaAt(a, 4, 3)).toBe(0);
  });

  it("画笔笔迹落中心不落远处，重复落笔不越涂越黑", () => {
    const p = { x: 0.5, y: 0.5, radius: 0.2, hardness: 0.5 };
    const a = brushMaskAlpha(20, 20, [p, p, p]);
    expect(alphaAt(a, 20, 10, 10)).toBe(255);
    expect(alphaAt(a, 20, 0, 0)).toBe(0);
  });
});

describe("Camera Raw 蒙版合成", () => {
  const data = grayRow([10, 20, 30, 40]);

  it("Add 取并集，Subtract 从已有 alpha 挖掉", () => {
    const white = (v: number): Uint8ClampedArray => {
      const a = new Uint8ClampedArray(4 * 4);
      for (let i = 0; i < 4; i += 1) {
        a[i * 4] = 255;
        a[i * 4 + 1] = 255;
        a[i * 4 + 2] = 255;
        a[i * 4 + 3] = v;
      }
      return a;
    };
    const add: RawMaskPart = { id: "a", kind: "alpha", op: "add", alpha: white(255) };
    const sub: RawMaskPart = { id: "s", kind: "alpha", op: "subtract", alpha: white(128) };
    const out = composeRawMaskAlpha({ parts: [add, sub], invert: false }, data, 4, 1);
    expect(alphaAt(out, 4, 0)).toBeGreaterThan(110);
    expect(alphaAt(out, 4, 0)).toBeLessThan(145);
  });

  it("Invert 把选区翻过来", () => {
    const white: Uint8ClampedArray = new Uint8ClampedArray(4 * 4);
    for (let i = 0; i < 4; i += 1) {
      white[i * 4] = 255;
      white[i * 4 + 1] = 255;
      white[i * 4 + 2] = 255;
      white[i * 4 + 3] = 255;
    }
    const part: RawMaskPart = { id: "a", kind: "alpha", op: "add", alpha: white };
    const out = composeRawMaskAlpha({ parts: [part], invert: true }, data, 4, 1);
    expect(alphaAt(out, 4, 0)).toBe(0);
  });

  it("颜色范围按 Shift 加样 / Alt 减样生成 alpha", () => {
    const rgba = new Uint8ClampedArray(4 * 4);
    const colors = [[200, 20, 20], [20, 200, 20], [200, 20, 20], [20, 20, 200]];
    colors.forEach((c, i) => {
      rgba[i * 4] = c[0];
      rgba[i * 4 + 1] = c[1];
      rgba[i * 4 + 2] = c[2];
      rgba[i * 4 + 3] = 255;
    });
    const part: RawMaskPart = {
      id: "c",
      kind: "colorRange",
      op: "add",
      samples: [
        { rgb: [200, 20, 20], op: "add" },
        { rgb: [20, 200, 20], op: "add" },
        { rgb: [20, 20, 200], op: "subtract" },
      ],
      tolerance: 5,
    };
    const out = composeRawMaskAlpha({ parts: [part], invert: false }, rgba, 4, 1);
    expect(alphaAt(out, 4, 0)).toBe(255);
    expect(alphaAt(out, 4, 1)).toBe(255);
    expect(alphaAt(out, 4, 2)).toBe(255);
    expect(alphaAt(out, 4, 3)).toBe(0);
  });
});

describe("叠加显示染色", () => {
  it("hexRgb 解析三位与六位颜色", () => {
    expect(hexRgb("#f00")).toEqual([255, 0, 0]);
    expect(hexRgb("#40c4ff")).toEqual([64, 196, 255]);
  });

  it("染色只改 RGB 和缩放 alpha，不越界", () => {
    const a = new Uint8ClampedArray([255, 255, 255, 200]);
    const out = tintMaskAlpha(a, [255, 0, 0], 0.5);
    expect(Array.from(out)).toEqual([255, 0, 0, 100]);
  });
});
