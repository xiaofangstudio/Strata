/**
 * 混合选项 > RGB 通道开关（故障艺术里的通道分离）真值测试。
 *
 * 这不是 UI 标签：未勾选的通道必须在像素数据里真的清零，
 * 且 alpha 保留；缺省/非法值必须退回三通道全开。
 */
import { describe, expect, it } from "vitest";
import {
  channelEnabled,
  filterChannelData,
  normalizeChannelMask,
} from "../../src/core/channelMask";

describe("normalizeChannelMask", () => {
  it("缺省和非法值都退回三通道全开（undefined）", () => {
    expect(normalizeChannelMask(undefined)).toBeUndefined();
    expect(normalizeChannelMask("")).toBeUndefined();
    expect(normalizeChannelMask(123)).toBeUndefined();
    expect(normalizeChannelMask("rgb")).toBeUndefined();
    expect(normalizeChannelMask("bgr")).toBeUndefined();
    expect(normalizeChannelMask("xyz")).toBeUndefined();
  });

  it("只保留合法通道字符、去重并按 R/G/B 顺序输出", () => {
    expect(normalizeChannelMask("r")).toBe("r");
    expect(normalizeChannelMask("gb")).toBe("gb");
    expect(normalizeChannelMask("br")).toBe("rb"); // 固定 R/G/B 顺序，不按输入顺序
    expect(normalizeChannelMask("RRggrr")).toBe("rg");
    expect(normalizeChannelMask("G-B")).toBe("gb"); // '-' 被过滤，G/B 都合法
  });
});

describe("channelEnabled", () => {
  it("未设置时三个通道都参与合成", () => {
    expect(channelEnabled(undefined, "r")).toBe(true);
    expect(channelEnabled(undefined, "g")).toBe(true);
    expect(channelEnabled(undefined, "b")).toBe(true);
  });

  it("按勾选的通道决定参与合成的通道", () => {
    expect(channelEnabled("r", "r")).toBe(true);
    expect(channelEnabled("r", "g")).toBe(false);
    expect(channelEnabled("gb", "g")).toBe(true);
    expect(channelEnabled("gb", "b")).toBe(true);
    expect(channelEnabled("gb", "r")).toBe(false);
  });
});

describe("filterChannelData", () => {
  it("只留 R 时 G/B 真的清零、alpha 不变", () => {
    const data = new Uint8ClampedArray([200, 150, 100, 255, 10, 20, 30, 128]);
    filterChannelData(data, "r");
    expect(Array.from(data)).toEqual([200, 0, 0, 255, 10, 0, 0, 128]);
  });

  it("只留 B 时 R/G 真的清零、alpha 不变", () => {
    const data = new Uint8ClampedArray([200, 150, 100, 255]);
    filterChannelData(data, "b");
    expect(Array.from(data)).toEqual([0, 0, 100, 255]);
  });

  it("三通道开关不会改动任何像素", () => {
    const data = new Uint8ClampedArray([200, 150, 100, 77]);
    filterChannelData(data, "rgb");
    expect(Array.from(data)).toEqual([200, 150, 100, 77]);
  });

  it("同一图层三层分离时，各层的非本通道像素互斥", () => {
    const src = [180, 90, 45, 255];
    const r = new Uint8ClampedArray(src);
    const g = new Uint8ClampedArray(src);
    const b = new Uint8ClampedArray(src);
    filterChannelData(r, "r");
    filterChannelData(g, "g");
    filterChannelData(b, "b");
    // 三层叠加（滤色）后各通道回到原值：每层只剩自己那一个通道
    expect(r[0] + g[0] + b[0]).toBe(180);
    expect(r[1] + g[1] + b[1]).toBe(90);
    expect(r[2] + g[2] + b[2]).toBe(45);
    expect(r[0] + r[1] + r[2]).toBe(180); // R 层只剩 R
    expect(g[0] + g[1] + g[2]).toBe(90); // G 层只剩 G
    expect(b[0] + b[1] + b[2]).toBe(45); // B 层只剩 B
    expect(b[3]).toBe(255); // alpha 每层都保留
  });
});
