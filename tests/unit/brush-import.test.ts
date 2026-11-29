import { describe, expect, it } from "vitest";
import {
  TIP_MASK_SIZE,
  alphaBounds,
  decodeTipMask,
  encodeTipMask,
  pixelsToTipMask,
  tipAlphaAt,
  validateTipFile,
} from "../../src/core/brushImport";

const fullMask = () => new Uint8Array(TIP_MASK_SIZE * TIP_MASK_SIZE).fill(180);

describe("笔尖图片导入", () => {
  it("只接受真实图像文件，坏文件给出原因", () => {
    expect(validateTipFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(validateTipFile({ type: "text/plain", size: 1024 })).toContain("只支持");
    expect(validateTipFile({ type: "image/png", size: 0 })).toContain("空");
    expect(validateTipFile({ type: "image/png", size: 9 * 1024 * 1024 })).toContain("8 MB");
  });

  it("遮罩编码往返无损，边界值保留", () => {
    const bytes = fullMask();
    bytes[0] = 0;
    bytes[bytes.length - 1] = 255;
    const encoded = encodeTipMask(bytes);
    const decoded = decodeTipMask(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded).toEqual(bytes);
  });

  it("遮罩真的改变笔尖形状，硬度改变边界对比", () => {
    const mask = new Uint8Array(TIP_MASK_SIZE * TIP_MASK_SIZE);
    for (let y = 0; y < TIP_MASK_SIZE; y += 1) {
      for (let x = 0; x < TIP_MASK_SIZE; x += 1) {
        mask[y * TIP_MASK_SIZE + x] = x < TIP_MASK_SIZE / 2 ? 255 : 0;
      }
    }
    expect(tipAlphaAt(mask, 4, 32, 64, 100)).toBe(255);
    expect(tipAlphaAt(mask, 60, 32, 64, 100)).toBe(0);
    const softMask = fullMask().fill(128);
    expect(tipAlphaAt(softMask, 32, 32, 64, 100)).toBeGreaterThan(
      tipAlphaAt(softMask, 32, 32, 64, 0),
    );
  });

  it("定义画笔预设：从选区像素裁包围盒生成真实笔尖，而不是参数快照", () => {
    const w = 40;
    const h = 30;
    const data = new Uint8ClampedArray(w * h * 4);
    // 在 (10,10) 起画一条 12×3 的白色横线，其余全透明。
    for (let y = 10; y < 13; y += 1) {
      for (let x = 10; x < 22; x += 1) {
        const p = (y * w + x) * 4;
        data[p] = 255;
        data[p + 1] = 255;
        data[p + 2] = 255;
        data[p + 3] = 255;
      }
    }
    const box = alphaBounds(data, w, h);
    expect(box).toEqual({ x: 10, y: 10, width: 12, height: 3 });
    const mask = pixelsToTipMask(data, w, h, box);
    expect(mask).toHaveLength(TIP_MASK_SIZE * TIP_MASK_SIZE);
    // 横线被等比放大到 64 宽，长边铺满，因此中心有像素、四角全空。
    expect(mask[32 * TIP_MASK_SIZE + 32]).toBeGreaterThan(0);
    expect(mask[0]).toBe(0);
    expect(mask[TIP_MASK_SIZE * TIP_MASK_SIZE - 1]).toBe(0);
    // 编码后能被笔刷内核解码，落笔时形状真的会变。
    const decoded = decodeTipMask(encodeTipMask(mask));
    expect(decoded).not.toBeNull();
    expect(tipAlphaAt(decoded!, 32, 32, 64, 100)).toBeGreaterThan(0);
    expect(tipAlphaAt(decoded!, 2, 2, 64, 100)).toBe(0);
  });

  it("空白选区不生成笔尖；选区 alpha 能裁掉图层外的像素", () => {
    const w = 20;
    const h = 20;
    const blank = new Uint8ClampedArray(w * h * 4);
    expect(alphaBounds(blank, w, h)).toBeNull();
    expect(pixelsToTipMask(blank, w, h)).toEqual(new Uint8Array(TIP_MASK_SIZE ** 2));

    const layer = new Uint8ClampedArray(w * h * 4);
    layer.fill(255);
    const sel = new Uint8ClampedArray(w * h * 4);
    for (let i = 3; i < sel.length; i += 4) sel[i] = i < 4 * 10 ? 255 : 0;
    const merged = new Uint8ClampedArray(layer);
    for (let i = 3; i < merged.length; i += 4) merged[i] = Math.round((merged[i] * sel[i]) / 255);
    const box = alphaBounds(merged, w, h);
    expect(box?.width).toBe(10);
    expect(box?.height).toBe(1);
  });

  it("坏 base64 / 长度不对 / 尺寸不对一律退回 null", () => {
    expect(decodeTipMask(null)).toBeNull();
    expect(decodeTipMask("")).toBeNull();
    expect(decodeTipMask("!!!not-base64!!!")).toBeNull();
    expect(decodeTipMask(btoa("short"))).toBeNull();
    expect(decodeTipMask("A".repeat(100000))).toBeNull();
    expect(() => encodeTipMask(new Uint8Array(4))).toThrow("尺寸不对");
  });
});
