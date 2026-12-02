/**
 * 图层复合三快照：可见性 / 图层顺序 / 外观（混合模式 / 不透明度 / 样式）。
 * PS 教程验收：复合保存什么就还原什么，快照之后新建的图层保持在最上面。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docFromBlank } from "../../src/core/document";
import { newLayerStyle } from "../../src/core/layer";
import { applyLayerComp } from "../../src/core/layerOps";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => { dom = installDomStub(); });
afterAll(() => { dom.restore(); });

const makeDoc = () => {
  const doc = docFromBlank(16, 16);
  // docFromBlank 默认给一层背景；这里用 updateLayer 之外的方式再造两层
  // （直接拼 layers 数组，测试里无需过 UI）。
  const layers = [
    { ...doc.layers[0], id: "l-bg" },
    { ...doc.layers[0], id: "l-mid", visible: false, blend: "multiply" as const, opacity: 60 },
    { ...doc.layers[0], id: "l-top", visible: true, blend: "screen" as const, opacity: 90 },
  ];
  return { ...doc, layers, activeLayerId: "l-top" };
};

describe("applyLayerComp", () => {
  it("只记录可见性时：恢复显隐，顺序不动（旧工程兼容）", () => {
    const doc = makeDoc();
    const comp = { name: "v1", visible: { "l-mid": true, "l-top": false } };
    const next = applyLayerComp(doc, comp);
    const mid = next.layers.find((l) => l.id === "l-mid");
    const top = next.layers.find((l) => l.id === "l-top");
    expect(mid?.visible).toBe(true);
    expect(top?.visible).toBe(false);
    // 混合模式不受影响
    expect(top?.blend).toBe("screen");
  });

  it("记录顺序时：整段按快照排回，快照后新建的图层排最上", () => {
    const doc = makeDoc();
    // 快照时的顺序：mid 在最上（数组末尾 = 面板最上）
    const comp = { name: "order1", visible: {}, order: ["l-mid", "l-bg", "l-top"] };
    const next = applyLayerComp(doc, comp);
    expect(next.layers.map((l) => l.id)).toEqual(["l-mid", "l-bg", "l-top"]);
    // 之后新建的层排最上
    const withNew = { ...next, layers: [...next.layers, { ...next.layers[0], id: "l-new" }] };
    const again = applyLayerComp(withNew, comp);
    expect(again.layers.map((l) => l.id)).toEqual(["l-mid", "l-bg", "l-top", "l-new"]);
  });

  it("记录外观时：混合模式 / 不透明度 / 样式整段还原", () => {
    const doc = makeDoc();
    const style = newLayerStyle("dropShadow") ?? newLayerStyle("stroke");
    const comp = {
      name: "look1",
      visible: {},
      appearance: {
        "l-top": { blend: "multiply", opacity: 40, styles: style ? [style] : undefined },
      },
    };
    const next = applyLayerComp(doc, comp);
    const top = next.layers.find((l) => l.id === "l-top");
    expect(top?.blend).toBe("multiply");
    expect(top?.opacity).toBe(40);
    if (style) {
      expect(top?.styles?.length).toBe(1);
      // 深拷贝：改快照不影响图层、改图层不影响快照
      expect(top?.styles?.[0]).not.toBe(style);
    }
  });

  it("文档不可变：原 doc 不被改写", () => {
    const doc = makeDoc();
    const comp = {
      name: "x",
      visible: { "l-top": false },
      appearance: { "l-top": { blend: "normal", opacity: 100 } },
    };
    applyLayerComp(doc, comp);
    const top = doc.layers.find((l) => l.id === "l-top");
    expect(top?.visible).toBe(true);
    expect(top?.blend).toBe("screen");
  });
});
