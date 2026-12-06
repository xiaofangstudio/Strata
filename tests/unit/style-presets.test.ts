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

describe("浮雕纹理子项：缩放 / 深度 / 反相", () => {
  it("纹理 alpha 受深度与反相真控制，深度 0 = 完全关闭", async () => {
    const { textureAlpha } = await import("../../src/engine/styles");
    expect(textureAlpha(0.6, 100)).toBe(153);
    expect(textureAlpha(0.6, 50)).toBe(77);
    expect(textureAlpha(0.6, 0)).toBe(0);
    expect(textureAlpha(0.6, 100, true)).toBe(102);
    expect(textureAlpha(2, 100)).toBe(255);
    expect(textureAlpha(Number.NaN, 100)).toBe(0);
  });
});

describe("斜面浮雕样式 / 方法 / 深度", () => {
  it("四种样式、三种方法、深度都进渲染规格", async () => {
    const { bevelSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = newLayerStyle("bevelemboss");
    const inner = bevelSpec({ ...base, size: 10, softness: 0 });
    expect(inner.style).toBe(0);
    expect(inner.method).toBe(0);
    expect(inner.blur).toBe(10);
    expect(inner.strength).toBeCloseTo(0.8, 6);
    const hard = bevelSpec({ ...base, bevelStyle: 1, bevelMethod: 1, bevelDepth: 200, size: 10 });
    expect(hard.style).toBe(1);
    expect(hard.blur).toBeCloseTo(3.5, 6);
    expect(hard.strength).toBe(1);
    const soft = bevelSpec({ ...base, bevelStyle: 3, bevelMethod: 2, size: 10, softness: 4 });
    expect(soft.style).toBe(3);
    expect(soft.blur).toBeCloseTo(22, 6);
  });
});

describe("斜面浮雕高光 / 阴影独立模式·颜色·不透明度", () => {
  it("缺省高光=白/screen/100，阴影=样式色/multiply/100", async () => {
    const { bevelHiShSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const s = newLayerStyle("bevelemboss");
    const hs = bevelHiShSpec(s);
    expect(hs.hiColor).toBe("#ffffff");
    expect(hs.hiBlend).toBe("screen");
    expect(hs.hiAlpha).toBe(1);
    expect(hs.shColor).toBe(s.color);
    expect(hs.shBlend).toBe("multiply");
    expect(hs.shAlpha).toBe(1);
  });

  it("高光/阴影可独立改颜色·模式·不透明度并进规格", async () => {
    const { bevelHiShSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const s = {
      ...newLayerStyle("bevelemboss"),
      hiColor: "#fff2c0", hiBlend: "overlay" as const, hiOpacity: 40,
      shColor: "#3a1020", shBlend: "color-burn" as const, shOpacity: 65,
    };
    const hs = bevelHiShSpec(s);
    expect(hs.hiColor).toBe("#fff2c0");
    expect(hs.hiAlpha).toBeCloseTo(0.4, 6);
    expect(hs.shColor).toBe("#3a1020");
    expect(hs.shAlpha).toBeCloseTo(0.65, 6);
    // 混合模式经 blendOp 归一：overlay/color-burn 若走软件合成则保留 id
    expect(["overlay", "source-over"]).toContain(hs.hiBlend);
    expect(["color-burn", "source-over"]).toContain(hs.shBlend);
  });

  it("阴影颜色留空时跟随样式色；透明度越界被夹取", async () => {
    const { bevelHiShSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = { ...newLayerStyle("bevelemboss"), color: "#123456", shColor: "", hiOpacity: 200, shOpacity: -50 };
    const hs = bevelHiShSpec(base);
    expect(hs.shColor).toBe("#123456");
    expect(hs.hiAlpha).toBe(1);
    expect(hs.shAlpha).toBe(0);
  });
});

describe("投影 / 内阴影「扩展」（spread）真参数", () => {
  it("spread=0 不膨胀；spread 越大半径越大，且受 size 缩放", async () => {
    const { shadowSpreadSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = { ...newLayerStyle("dropshadow"), size: 20 };
    const no = shadowSpreadSpec({ ...base, spread: 0 });
    expect(no.dilate).toBe(false);
    expect(no.radius).toBe(0);
    const half = shadowSpreadSpec({ ...base, spread: 50 });
    const full = shadowSpreadSpec({ ...base, spread: 100 });
    expect(half.dilate).toBe(true);
    expect(half.radius).toBeCloseTo(10, 6);
    expect(full.radius).toBeCloseTo(20, 6);
    expect(full.radius).toBeGreaterThan(half.radius);
  });

  it("无模糊尺寸（size=0）时 spread 不生效；越界 spread 被夹取", async () => {
    const { shadowSpreadSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = newLayerStyle("dropshadow");
    expect(shadowSpreadSpec({ ...base, size: 0, spread: 100 }).dilate).toBe(false);
    expect(shadowSpreadSpec({ ...base, size: 10, spread: 200 }).radius).toBeCloseTo(10, 6);
    expect(shadowSpreadSpec({ ...base, size: 10, spread: -50 }).radius).toBe(0);
  });
});

describe("斜面浮雕「高度」光源角", () => {
  it("缺省高度 30，钳制到 [0,90]，高度越低水平偏移越大（cos 语义）", async () => {
    const { bevelSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = { ...newLayerStyle("bevelemboss"), size: 10 };
    const def = bevelSpec(base);
    expect(def.altitude).toBe(30);
    const low = bevelSpec({ ...base, altitude: 0 });
    const mid = bevelSpec({ ...base, altitude: 45 });
    const high = bevelSpec({ ...base, altitude: 90 });
    expect(low.offsetScale).toBeCloseTo(1, 6);
    expect(high.offsetScale).toBeCloseTo(0.15, 6);
    expect(low.offsetScale).toBeGreaterThan(mid.offsetScale);
    expect(mid.offsetScale).toBeGreaterThan(high.offsetScale);
  });

  it("越界高度被夹取，非数字回退 30", async () => {
    const { bevelSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = newLayerStyle("bevelemboss");
    expect(bevelSpec({ ...base, altitude: 200 }).altitude).toBe(90);
    expect(bevelSpec({ ...base, altitude: -30 }).altitude).toBe(0);
    expect(bevelSpec({ ...base, altitude: Number.NaN }).altitude).toBe(30);
  });
});

describe("混合选项·高级混合（透明形状 / 蒙版隐藏效果）", () => {
  it("缺省两项都开，关闭后如实反映到规格", async () => {
    const { effectShapeSpec } = await import("../../src/engine/styles");
    
    const base = { transparencyShape: undefined, layerMaskHidesEffects: undefined } as never;
    const def = effectShapeSpec(base);
    expect(def.transparentShape).toBe(true);
    expect(def.maskHidesEffects).toBe(true);
    const off = effectShapeSpec({ ...base, transparencyShape: false, layerMaskHidesEffects: false });
    expect(off.transparentShape).toBe(false);
    expect(off.maskHidesEffects).toBe(false);
  });

  it("只有一项关闭时另一项仍保持缺省开", async () => {
    const { effectShapeSpec } = await import("../../src/engine/styles");
    
    const base = { transparencyShape: undefined, layerMaskHidesEffects: undefined } as never;
    const onlyTrans = effectShapeSpec({ ...base, transparencyShape: false });
    expect(onlyTrans.transparentShape).toBe(false);
    expect(onlyTrans.maskHidesEffects).toBe(true);
    const onlyMask = effectShapeSpec({ ...base, layerMaskHidesEffects: false });
    expect(onlyMask.transparentShape).toBe(true);
    expect(onlyMask.maskHidesEffects).toBe(false);
  });
});

describe("混合选项·内部效果混合成组", () => {
  it("关闭时各样式用自己的 blend；开启后仅内部效果跟随图层混合模式", async () => {
    const { styleBlendOf, INTERIOR_STYLE_IDS } = await import("../../src/engine/styles");
    const layer = { blend: "overlay" as const, blendInterior: false };
    const overlay = { id: "gradientoverlay", blend: "screen" as const };
    expect(styleBlendOf(layer, overlay)).toBe("screen");
    expect(styleBlendOf({ ...layer, blendInterior: true }, overlay)).toBe("overlay");
    // 投影是外部效果，不受影响
    expect(styleBlendOf({ ...layer, blendInterior: true }, { id: "dropshadow", blend: "multiply" as const })).toBe("multiply");
    expect(INTERIOR_STYLE_IDS).toContain("innershadow");
    expect(INTERIOR_STYLE_IDS).toContain("satin");
    expect(INTERIOR_STYLE_IDS).not.toContain("dropshadow");
    expect(INTERIOR_STYLE_IDS).not.toContain("outerglow");
  });
});

describe("斜面浮雕第 5 种：描边浮雕", () => {
  it("bevelStyle=4 被规格接受（不再 clamp 到 3），其它样式不受影响", async () => {
    const { bevelSpec } = await import("../../src/engine/styles");
    const { newLayerStyle } = await import("../../src/core/layer");
    const base = { ...newLayerStyle("bevelemboss"), size: 12 };
    expect(bevelSpec({ ...base, bevelStyle: 4 }).style).toBe(4);
    expect(bevelSpec({ ...base, bevelStyle: 0 }).style).toBe(0);
    expect(bevelSpec({ ...base, bevelStyle: 3 }).style).toBe(3);
    // 越界仍夹取
    expect(bevelSpec({ ...base, bevelStyle: 99 }).style).toBe(4);
    expect(bevelSpec({ ...base, bevelStyle: -5 }).style).toBe(0);
  });
});
