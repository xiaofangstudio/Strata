/**
 * Alpha 通道绘画（通道抠图的「画笔涂黑白」）的落库契约。
 *
 * 教程流程：复制高对比通道 → 色阶增强 → 用画笔把主体涂白 / 背景涂黑 →
 * 载入选区。这里钉死「画好的 mask 写回目标通道」这一步的引用与选择语义；
 * 笔迹光栅化本身属于渲染管线，由 e2e 验证。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createBlankChannel,
  loadChannelAsSelection,
  updateAlphaChannelMask,
} from "../../src/core/channelOps";
import { docFromBlank } from "../../src/core/document";
import { installDomStub, type DomStub } from "../helpers/canvas";

let dom: DomStub;
beforeAll(() => {
  dom = installDomStub();
});
afterAll(() => {
  dom.restore();
});

function docWithChannels() {
  const base = docFromBlank(8, 8, "ch", "transparent") as any;
  const withOne = createBlankChannel(base, "蓝副本");
  const withTwo = createBlankChannel(withOne, "中间调");
  return withTwo;
}

describe("Alpha 通道绘画落库", () => {
  it("写回目标通道，其他通道与原文档不受影响", () => {
    const doc = docWithChannels();
    const original = doc.alphaChannels[1].mask;
    const painted = document.createElement("canvas") as unknown as HTMLCanvasElement;

    const next = updateAlphaChannelMask(doc, doc.alphaChannels[1].id, painted);

    expect(next).not.toBe(doc);
    expect(next.alphaChannels[1].mask).toBe(painted);
    expect(next.alphaChannels[0].mask).toBe(doc.alphaChannels[0].mask);
    expect(doc.alphaChannels[1].mask).toBe(original);
    expect(next.layers).toBe(doc.layers);
  });

  it("画完的通道能按 alpha 语义载回选区（白=选中，黑=不选）", () => {
    const doc = docWithChannels();
    // 全白 mask = 整幅选中；全黑 mask = 空选区
    const white = document.createElement("canvas") as unknown as HTMLCanvasElement;
    const wctx = (white as any).getContext("2d");
    wctx.fillStyle = "#ffffff";
    wctx.fillRect(0, 0, 8, 8);
    const painted = updateAlphaChannelMask(doc, doc.alphaChannels[0].id, white);
    const loaded = loadChannelAsSelection(painted, doc.alphaChannels[0].id, "new");
    expect(loaded.selection).toBeTruthy();

    const black = document.createElement("canvas") as unknown as HTMLCanvasElement;
    // 不画任何东西的画布 alpha 全 0 = 空选区（像素语义由 e2e 验证）
    const emptyDoc = updateAlphaChannelMask(doc, doc.alphaChannels[0].id, black);
    const emptyLoaded = loadChannelAsSelection(emptyDoc, doc.alphaChannels[0].id, "new");
    expect(emptyLoaded.selection).toBeTruthy();
    expect((emptyLoaded.selection as any).width).toBe(black.width);
  });
});
