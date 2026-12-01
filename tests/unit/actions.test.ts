/**
 * 动作面板内核：录制下来的每一步必须是真的文档操作，播放必须按序重放。
 * 只测纯函数与 JSON 格式，不碰真实 canvas。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyAction,
  applyActionStep,
  parseActionJson,
  serializeAction,
  stepLabel,
  tutorialAction,
} from "../../src/core/actions";
import { addLayer } from "../../src/core/layerOps";
import { docFromBlank, type StrataDoc } from "../../src/core/document";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

const three = (): StrataDoc => addLayer(addLayer(docFromBlank(40, 40, "t", "transparent"), "L2"), "L3");

describe("动作录制/播放", () => {
  it("教程内置动作：复制 → 下移 → 右下轻移，真改变层数与层序", () => {
    const doc = three();
    const action = tutorialAction();
    expect(action.steps.map((s) => s.op)).toEqual([
      "duplicateLayer",
      "lowerLayer",
      "nudge",
    ]);
    const out = applyAction(doc, action);
    expect(out).not.toBe(doc);
    expect(out.layers.length).toBe(doc.layers.length + 1);
    // 下移一层后活动层不再是原 L3，层序真的变了
    expect(out.activeLayerId).not.toBe(doc.activeLayerId);
    expect(doc.layers.length).toBe(3); // 原文档不可变
  });

  it("每一步单独作用都有可观察结果；不认识的步骤原样返回", () => {
    const doc = three();
    expect(applyActionStep(doc, { op: "duplicateLayer" }).layers.length).toBe(4);
    expect(applyActionStep(doc, { op: "lowerLayer" }).layers.map((l) => l.id)).not.toEqual(
      doc.layers.map((l) => l.id),
    );
    expect(applyActionStep(doc, { op: "reverseLayers" }).layers[0].id).toBe(
      doc.layers[doc.layers.length - 1].id,
    );
    expect(applyActionStep(doc, { op: "setOpacity", value: 37 }).layers.find((l) => l.id === doc.activeLayerId)?.opacity).toBe(37);
    expect(applyActionStep(doc, { op: "nudge", dx: 5, dy: -3 })).not.toBe(doc);
    expect(applyActionStep(doc, { op: "unknown" as "nudge" })).toBe(doc);
  });

  it("动作 JSON 往返保真，坏数据一律拒绝", () => {
    const a = tutorialAction();
    const round = parseActionJson(serializeAction(a));
    // 往返保真：原有字段不变；新字段会被解析器补上合法默认值
    expect(round).toMatchObject(a);
    expect(round!.functionKey).toBe("none");
    expect(round!.color).toBe("none");
    expect(parseActionJson("not json")).toBeNull();
    expect(parseActionJson('{"name":"x","steps":[{"op":"fake"}]}')).toBeNull();
    expect(parseActionJson('{"name":"x","steps":[{"op":"nudge","dx":"4","dy":4}]}')).toBeNull();
    expect(parseActionJson('{"name":"x","steps":[{"op":"setOpacity","value":999}]}')?.steps[0]).toEqual({
      op: "setOpacity",
      value: 100,
    });
  });

  it("步骤朗读带参数，面板不会只显示「移动图层」", () => {
    expect(stepLabel({ op: "nudge", dx: 4, dy: 4 })).toContain("4");
    expect(stepLabel({ op: "setOpacity", value: 50 })).toContain("50%");
  });
});
