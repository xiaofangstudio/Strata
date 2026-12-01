/**
 * 图层「混合选项 > 通道」：勾选哪些 RGB 通道参与本层合成。
 *
 * 这是故障艺术教程（Adobe「為影像加入異常效果」）里分离 RGB 通道的入口：
 * 三层同图，一层只留 R、一层只留 G、一层只留 B，再错位 + 滤色，就得到真实的
 * 色彩错位。没勾选的通道在像素上直接清零，合成、GPU 判定与存盘都按这份口径。
 */

export type ChannelChar = "r" | "g" | "b";

/** 缺省 / 非法值都当作三通道全开；只保留合法字符并去重排序。 */
export function normalizeChannelMask(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const set = new Set<string>();
  for (const ch of value.toLowerCase()) {
    if (ch === "r" || ch === "g" || ch === "b") set.add(ch);
  }
  if (set.size === 0 || set.size === 3) return undefined;
  return (["r", "g", "b"] as const).filter((ch) => set.has(ch)).join("");
}

export function channelEnabled(mask: string | undefined, ch: ChannelChar): boolean {
  const norm = normalizeChannelMask(mask);
  return !norm || norm.includes(ch);
}

/** 原地清零未启用通道；alpha 永远保留。 */
export function filterChannelData(data: Uint8ClampedArray, mask: string | undefined): Uint8ClampedArray {
  const norm = normalizeChannelMask(mask);
  if (!norm) return data;
  const keep: Record<ChannelChar, boolean> = {
    r: norm.includes("r"),
    g: norm.includes("g"),
    b: norm.includes("b"),
  };
  for (let i = 0; i < data.length; i += 4) {
    if (!keep.r) data[i] = 0;
    if (!keep.g) data[i + 1] = 0;
    if (!keep.b) data[i + 2] = 0;
  }
  return data;
}
