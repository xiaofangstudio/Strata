/**
 * 样式预设库 / 效果默认值 / 自定等高线 真值测试。
 * 对应 PS 图层样式对话框底部「设置为默认值 / 复位为默认值 / 新建样式…」
 * 与等高线编辑器的「新建 / 存储 / 载入」，全部要走真存储，不许假按钮。
 */
import { describe, expect, it } from "vitest";
import { newLayerStyle } from "../../src/core/layer";
import {
  contourMapEx,
  contourMapPoints,
  type ContourPoint,
} from "../../src/engine/contour";
import {
  deleteContourPreset,
  deleteStylePreset,
  loadContourPresets,
  loadStylePresets,
  saveContourPreset,
  saveStyleDefault,
  saveStylePreset,
  styleDefaultOf,
} from "../../src/core/stylePresets";

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: () => null,
    removeItem: (k: string) => map.delete(k),
    setItem: (k: string, v: string) => map.set(k, v),
  } as unknown as Storage;
}

describe("样式预设库", () => {
  it("存取一条命名预设，同名覆盖，坏数据不进库", () => {
    const st = memStorage();
    const styles = [newLayerStyle("dropshadow"), newLayerStyle("gradientoverlay")];
    expect(saveStylePreset("金属边框", styles, st)).toBe(true);
    expect(saveStylePreset("金属边框", [newLayerStyle("bevelemboss")], st)).toBe(true);
    const list = loadStylePresets(st);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("金属边框");
    expect(list[0].styles).toHaveLength(1);
    expect(list[0].styles[0].id).toBe("bevelemboss");
    expect(deleteStylePreset("金属边框", st)).toBe(true);
    expect(loadStylePresets(st)).toEqual([]);
    expect(saveStylePreset("  ", styles, st)).toBe(false);
    expect(saveStylePreset("空样式", [], st)).toBe(false);
  });
});

describe("效果默认值", () => {
  it("设置为默认值后 styleDefaultOf 返回存的那份，没有存过回到出厂默认", () => {
    const st = memStorage();
    const custom = { ...newLayerStyle("dropshadow"), size: 42, angle: 33 };
    expect(saveStyleDefault(custom, st)).toBe(true);
    const got = styleDefaultOf("dropshadow", st);
    expect(got.size).toBe(42);
    expect(got.angle).toBe(33);
    expect(styleDefaultOf("outerglow", st).size).not.toBe(42);
    // 存进去的不是原对象引用，改原对象不污染默认值
    custom.size = 100;
    expect(styleDefaultOf("dropshadow", st).size).toBe(42);
  });
});

describe("自定等高线", () => {
  const pts: ContourPoint[] = [
    { x: 0.25, y: 1 },
    { x: 0.75, y: 0 },
  ];

  it("折线插值按 x 升序重排并夹取到端点", () => {
    const n = [...pts].reverse();
    expect(contourMapPoints(0, n)).toBe(1);
    expect(contourMapPoints(1, n)).toBe(0);
    expect(contourMapPoints(0.5, n)).toBeCloseTo(0.5, 6);
    expect(contourMapPoints(0.5, pts)).toBeCloseTo(0.5, 6);
  });

  it("contourMapEx 只认 user + 点表，其余走预设", () => {
    expect(contourMapEx(0.2, "user", pts)).toBe(1);
    expect(contourMapEx(0.2, "cone", pts)).toBeLessThan(1);
    expect(contourMapEx(0.5, "user", undefined)).toBe(0.5);
    expect(contourMapEx(0.5, "linear", pts)).toBe(0.5);
  });

  it("自定等高线预设可以存 / 载 / 删", () => {
    const st = memStorage();
    expect(saveContourPreset("金属剖面", pts, st)).toBe(true);
    const list = loadContourPresets(st);
    expect(list).toHaveLength(1);
    expect(list[0].pts).toHaveLength(2);
    expect(saveContourPreset("坏的", [{ x: 0 } as never], st)).toBe(false);
    expect(deleteContourPreset("金属剖面", st)).toBe(true);
    expect(loadContourPresets(st)).toEqual([]);
  });
});
