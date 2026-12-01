/**
 * 智能对象实例同步：只测纯函数与 id 关系，不依赖 canvas 真实光栅化。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureSmartInstance,
  instancesOf,
  newSmartInstanceId,
  renderSmartInto,
  sameSmartSource,
  updateSmartSource,
} from "../../src/core/smartObjects";
import { docFromBlank } from "../../src/core/document";
import { addLayer } from "../../src/core/layerOps";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => { dom = installDomStub(); });
afterAll(() => { dom.restore(); });

describe("智能对象实例同步", () => {
  it("实例 id 唯一", () => {
    expect(newSmartInstanceId()).not.toBe(newSmartInstanceId());
  });

  it("ensureSmartInstance 生成 id 并标记 smart，重复调用不覆盖", () => {
    const doc = addLayer(docFromBlank(20, 20, "d", "transparent"), "L");
    const id = doc.layers[1].id;
    const once = ensureSmartInstance(doc, id);
    expect(once.layers[1].smartInstanceId).toBeTruthy();
    expect(once.layers[1].smart).toContain("data:");
    const inst = once.layers[1].smartInstanceId!;
    const twice = ensureSmartInstance(once, id);
    expect(twice.layers[1].smartInstanceId).toBe(inst);
  });

  it("同 id 多实例：instancesOf 找出全部，sameSmartSource 判定同源", () => {
    const doc = addLayer(addLayer(docFromBlank(20, 20, "d", "transparent"), "A"), "B");
    const instId = "so-test";
    const withIds = {
      ...doc,
      layers: doc.layers.map((l, i) => (i > 0 ? { ...l, smartInstanceId: instId, smart: "data:," } : l)),
    };
    expect(instancesOf(withIds, instId).length).toBe(2);
    expect(sameSmartSource(withIds.layers[1], withIds.layers[2])).toBe(true);
    expect(sameSmartSource(withIds.layers[0], withIds.layers[1])).toBe(false);
  });

  it("改源内容广播到全部实例：smart 与 surface 都换引用", () => {
    const doc = addLayer(addLayer(docFromBlank(20, 20, "d", "transparent"), "A"), "B");
    const instId = "so-test";
    const withIds = {
      ...doc,
      layers: doc.layers.map((l, i) => (i > 0 ? { ...l, smartInstanceId: instId, smart: "data:old" } : l)),
    };
    const src = renderSmartInto(withIds.layers[1].surface, 20, 20);
    const next = updateSmartSource(withIds, instId, src, "data:new");
    expect(next.layers[1].smart).toBe("data:new");
    expect(next.layers[2].smart).toBe("data:new");
    expect(next.layers[1].surface).not.toBe(withIds.layers[1].surface);
    expect(next.layers[2].surface).not.toBe(withIds.layers[2].surface);
    // 不相干的层没被碰
    expect(next.layers[0]).toBe(withIds.layers[0]);
  });

  it("renderSmartInto 等比居中，输出尺寸等于目标画布", () => {
    const doc = docFromBlank(40, 30, "d", "transparent");
    const out = renderSmartInto(doc.layers[0].surface, 40, 30);
    expect(out.width).toBe(40);
    expect(out.height).toBe(30);
  });
});
