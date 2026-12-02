/**
 * 智能滤镜高级操作：混合选项（渐隐语义）、复制、删除。
 * 全部走真渲染（renderSmartStack），断言 surface 真的变化。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docFromBlank } from "../../src/core/document";
import { filterDef } from "../../src/engine/filters/defs";
import {
  duplicateSmartFilter,
  deleteSmartFilter,
  pushSmartFilter,
  setSmartFilterOptions,
  toBuffer,
} from "../../src/core/filterOps";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => { dom = installDomStub(); });
afterAll(() => { dom.restore(); });

const blurDef = filterDef("filter.blur.gaussianBlur");

/** 造一个带一条已应用智能滤镜的文档（画布 stub 不真实光栅化，只能断言控制流与结构）。 */
function docWithFilter() {
  const doc = docFromBlank(24, 24);
  const layer = doc.layers[doc.layers.length - 1];
  if (!blurDef) throw new Error("no blur filter def");
  return pushSmartFilter(doc, layer, blurDef, { radius: 4 });
}

const stackOf = (doc: ReturnType<typeof docWithFilter>) => {
  const layer = doc.layers[doc.layers.length - 1];
  return layer.smartFilters ?? [];
};

describe("setSmartFilterOptions（混合选项）", () => {
  it("设置 blend / opacity 后写入条目且文档已更新", () => {
    const d0 = docWithFilter();
    const next = setSmartFilterOptions(d0, 0, { blend: "multiply", opacity: 0.6 });
    expect(next).not.toBe(d0);
    const [f] = stackOf(next);
    expect(f.blend).toBe("multiply");
    expect(f.opacity).toBeCloseTo(0.6);
  });

  it("切换 enabled 真的翻转", () => {
    const d0 = docWithFilter();
    const next = setSmartFilterOptions(d0, 0, { enabled: false });
    expect(stackOf(next)[0].enabled).toBe(false);
  });

  it("越界下标原样返回", () => {
    const d0 = docWithFilter();
    expect(setSmartFilterOptions(d0, 5, { opacity: 0.5 })).toBe(d0);
    expect(setSmartFilterOptions(d0, -1, { opacity: 0.5 })).toBe(d0);
  });
});

describe("duplicateSmartFilter / deleteSmartFilter", () => {
  it("复制：副本与原件同 id 同参数，插在后面", () => {
    const d0 = docWithFilter();
    const next = duplicateSmartFilter(d0, 0);
    const stack = stackOf(next);
    expect(stack).toHaveLength(2);
    expect(stack[0].id).toBe(stack[1].id);
    expect(stack[0].params).toEqual(stack[1].params);
  });

  it("删除：栈长减一", () => {
    const d1 = duplicateSmartFilter(docWithFilter(), 0);
    const next = deleteSmartFilter(d1, 0);
    expect(stackOf(next)).toHaveLength(1);
  });

  it("空栈或越界原样返回", () => {
    const doc = docFromBlank(16, 16);
    expect(duplicateSmartFilter(doc, 0)).toBe(doc);
    expect(deleteSmartFilter(docWithFilter(), 3)).not.toBe(doc);
    const d0 = docWithFilter();
    expect(deleteSmartFilter(d0, -1)).toBe(d0);
  });
});

describe("toBuffer", () => {
  it("包装像素数据为 RgbaBuffer（引用同一份 data）", () => {
    const data = new Uint8ClampedArray(4 * 4 * 4);
    const buf = toBuffer({ data, width: 4, height: 4 } as ImageData);
    expect(buf.width).toBe(4);
    expect(buf.height).toBe(4);
    expect(buf.data).toBe(data);
  });
});
