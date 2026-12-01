/**
 * PS 人像精修教程的观察组 / 中性灰 / 双曲线工作层。
 * 验的是真实图层结构、曲线控制点和黑蒙版，不是菜单文案。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupRetouch } from "../../src/core/retouchSetup";
import { activeLayer, docFromBlank, type StrataDoc } from "../../src/core/document";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

const base = (): StrataDoc => docFromBlank(12, 12, "t", "#765432");

describe("人像精修工作层", () => {
  it("观察组：黑白 + S 曲线是组里两个真子层，组可以整体开关", () => {
    const doc = base();
    const next = setupRetouch(doc, "observationGroup");
    const [bw, contrast, group] = next.layers.slice(-3);

    expect(next.layers).toHaveLength(doc.layers.length + 3);
    expect(group.kind).toBe("group");
    expect(group.name).toBe("观察组");
    expect(group.visible).toBe(true);
    expect(bw.parent).toBe(group.id);
    expect(contrast.parent).toBe(group.id);
    expect(bw.kind).toBe("adjust");
    expect(bw.adjust?.id).toBe("bw");
    expect(contrast.adjust?.id).toBe("curves");
    const curve = contrast.adjust?.curve ?? [];
    expect(curve[1].y).toBeLessThan(curve[1].x);
    expect(curve[3].y).toBeGreaterThan(curve[3].x);
    expect(next.activeLayerId).toBe(group.id);
  });

  it("中性灰：50% 灰层走柔光，不是把颜色参数贴在画布上", () => {
    const next = setupRetouch(base(), "neutralGray");
    const layer = activeLayer(next)!;
    expect(layer.name).toBe("中性灰（柔光）");
    expect(layer.kind).toBe("pixel");
    expect(layer.blend).toBe("soft-light");
    expect(layer.opacity).toBe(100);
    expect(layer.surface.width).toBe(12);
    expect(layer.surface.height).toBe(12);
  });

  it("双曲线：提亮/压暗各带全黑蒙版，曲线中点真的偏离 0.5", () => {
    const next = setupRetouch(base(), "doubleCurve");
    const [lift, darken] = next.layers.slice(-2);
    for (const layer of [lift, darken]) {
      expect(layer.kind).toBe("adjust");
      expect(layer.adjust?.id).toBe("curves");
      expect(layer.mask).toBeTruthy();
      expect(layer.maskActive).toBe(true);
    }
    expect(lift.name).toBe("提亮（曲线）");
    expect(darken.name).toBe("压暗（曲线）");
    expect((lift.adjust?.curve ?? [])[1].y).toBeGreaterThan(0.5);
    expect((darken.adjust?.curve ?? [])[1].y).toBeLessThan(0.5);
    expect(next.activeLayerId).toBe(lift.id);
  });

  it("完整工作流：原层保留，工作层次序符合教程，直接选中灰层开刷", () => {
    const doc = base();
    const original = doc.layers[0].id;
    const next = setupRetouch(doc, "fullDodgeBurn");
    const names = next.layers.map((l) => l.name);
    expect(names.slice(0, 1)).toEqual(["背景"]);
    expect(names.slice(1)).toEqual([
      "中性灰（柔光）",
      "提亮（曲线）",
      "压暗（曲线）",
      "润色（颜色）",
      "黑白（观察）",
      "强反差（观察）",
      "观察组",
    ]);
    expect(next.layers.find((l) => l.id === original)).toBeTruthy();
    expect(activeLayer(next)?.name).toBe("中性灰（柔光）");
    expect(doc.layers).toHaveLength(1);
    expect(next.dirty).toBe(true);
  });
});
