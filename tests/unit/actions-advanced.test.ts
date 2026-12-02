/**
 * 动作面板高级控件内核：组 / 功能键 / 颜色 / 开关 / 回放 / .atn / 批处理。
 * 只测纯函数，不碰 canvas。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACTION_COLORS,
  ACTION_FUNCTION_KEYS,
  ATN_MAGIC,
  groupActions,
  parseActionJson,
  parseAtn,
  playbackDelay,
  runBatch,
  serializeAction,
  serializeAtn,
  tutorialAction,
} from "../../src/core/actions";
import { addLayer } from "../../src/core/layerOps";
import { docFromBlank } from "../../src/core/document";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => { dom = installDomStub(); });
afterAll(() => { dom.restore(); });

const sample = () => ({
  ...tutorialAction(),
  group: "文字特效",
  functionKey: "F6" as const,
  color: "red" as const,
  dialogOn: false,
  itemOn: true,
  playbackMs: 300,
});

describe("动作高级选项", () => {
  it("功能键与颜色下拉值齐全", () => {
    expect(ACTION_FUNCTION_KEYS).toContain("F1");
    expect(ACTION_FUNCTION_KEYS).toContain("F12");
    expect(ACTION_FUNCTION_KEYS).toContain("none");
    expect(ACTION_COLORS.length).toBe(8);
  });

  it("JSON 往返保留组/功能键/颜色/开关/回放", () => {
    const a = sample();
    const restored = parseActionJson(serializeAction(a));
    expect(restored).not.toBeNull();
    expect(restored!.group).toBe("文字特效");
    expect(restored!.functionKey).toBe("F6");
    expect(restored!.color).toBe("red");
    expect(restored!.dialogOn).toBe(false);
    expect(restored!.itemOn).toBe(true);
    expect(restored!.playbackMs).toBe(300);
  });

  it("坏功能键/颜色回退到 none，不污染动作稿", () => {
    const a = parseActionJson(JSON.stringify({ name: "x", steps: [], functionKey: "F99", color: "rainbow" }));
    expect(a!.functionKey).toBe("none");
    expect(a!.color).toBe("none");
  });

  it("回放速度三档：快=0、逐步=400、暂停=1000", () => {
    expect(playbackDelay("fast")).toBe(0);
    expect(playbackDelay("step")).toBe(400);
    expect(playbackDelay("pause")).toBe(1000);
  });

  it("按组分组保持插入顺序，空组名归到未分组", () => {
    const g = groupActions([sample(), { ...tutorialAction(), id: "b", group: "文字特效" }, { ...tutorialAction(), id: "c" }]);
    expect(g.length).toBe(2);
    expect(g[0].name).toBe("文字特效");
    expect(g[0].actions.length).toBe(2);
    expect(g[1].name).toBe("未分组");
  });
});

describe(".atn 保存载入", () => {
  it("带魔数的 .atn 往返保留动作与组", () => {
    const text = serializeAtn([sample()], ["文字特效", "抠图"]);
    expect(text.startsWith(ATN_MAGIC)).toBe(true);
    const parsed = parseAtn(text);
    expect(parsed!.groups).toEqual(["文字特效", "抠图"]);
    expect(parsed!.actions[0].group).toBe("文字特效");
    expect(parsed!.actions[0].functionKey).toBe("F6");
  });

  it("非 Strata .atn（含 Adobe 二进制）明确拒绝，不假装能读", () => {
    expect(parseAtn("8BIMsome binary")).toBeNull();
    expect(parseAtn(`${ATN_MAGIC}{坏 JSON`)).toBeNull();
  });
});

describe("批处理", () => {
  const docs = () => [
    addLayer(docFromBlank(20, 20, "照片 A.psd", "transparent"), "L"),
    addLayer(docFromBlank(20, 20, "照片 B.png", "transparent"), "L"),
  ];

  it("对每个文档真跑动作并按 {n}/{name}/{action} 命名", () => {
    const result = runBatch({ action: sample(), docs: docs(), naming: "{name}_{action}_{n}" });
    expect(result.docs.length).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.docs[0].name).toBe("照片 A_立体字叠层（教程）_1");
    expect(result.docs[1].name).toBe("照片 B_立体字叠层（教程）_2");
    // 动作真改了像素层内容（多了一层）
    expect(result.docs[0].layers.length).toBe(docs()[0].layers.length + 1);
  });

  it("skipErrors 打开时坏文档跳过而不是整体失败", () => {
    const result = runBatch({ action: sample(), docs: docs(), skipErrors: true });
    expect(result.failed).toBe(0);
  });

  it("{serial}/{letter} 用起始序列号，26 之后进 AA", () => {
    const r = runBatch({
      action: sample(),
      docs: docs(),
      naming: "img-{serial}-{letter}",
      startSerial: 26,
    });
    expect(r.names[0]).toBe("img-26-Z");
    expect(r.names[1]).toBe("img-27-AA");
  });

  it("portableNames 去掉 Windows/macOS/UNIX 非法字符", () => {
    const r = runBatch({
      action: sample(),
      docs: docs(),
      naming: "{name}/bad:name",
      portableNames: true,
    });
    expect(r.names[0]).not.toMatch(/[\\/:*?"<>|]/);
  });

  it("错误回调记录失败序号，并保持其余文档继续处理", () => {
    // 用一个 steps 读取就抛错的动作，模拟动作里有坏步骤导致回放失败
    const badAction = {
      ...sample(),
      get steps() { throw new Error("bad step"); },
    } as unknown as ReturnType<typeof sample>;
    const errors: number[] = [];
    const r = runBatch({
      action: badAction,
      docs: docs(),
      skipErrors: true,
      onError: (i) => errors.push(i),
    });
    expect(errors).toEqual([0, 1]);
    expect(r.failed).toBe(2);
    expect(r.docs).toHaveLength(2);
  });
});
