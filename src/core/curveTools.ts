/**
 * 曲线编辑器的纯函数内核：铅笔绘制、输入/输出数值夹紧、显示选项。
 *
 * PS 曲线的「铅笔工具」是沿着鼠标轨迹把曲线画成自由形状；底层 CurvePoint
 * 依旧是有序点集，画完按 X 采样成等距点列。这里把「笔画 → 点集」做成纯函数，
 * 既能被 UI 调用，也能在 node 下单测（不依赖 canvas 光栅化）。
 */

import type { CurvePoint } from "../engine/filters";

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 把一条连续的铅笔笔画（屏幕采样点，已是 0–1 数据坐标）抽成曲线点集。
 *
 * - 按 X 升序重采样：同一 X 只留最后一个 Y（后画覆盖先画）
 * - minGap 控制抽稀密度（默认 1/64，与 PS 曲线网格 64 列相称）
 * - 强制首尾锁定 (0,0)/(1,1) 之外的 x 端点：铅笔不改端点 X
 */
export function curveFromPencil(
  stroke: readonly CurvePoint[],
  minGap = 1 / 64,
): CurvePoint[] {
  if (stroke.length === 0) return [];
  // 先按 X 分箱：每格取最后一个样本（保留笔画末端的决定权）
  const bins = new Map<number, number>();
  for (const pt of stroke) {
    const x = clamp01(pt.x);
    const key = Math.round(x / minGap);
    bins.set(key, clamp01(pt.y));
  }
  const pts = [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([key, y]) => ({ x: clamp01(key * minGap), y }));
  // 端点 X 固定在 0 和 1，但 Y 允许铅笔改（PS 曲线端点可上下拖）
  if (pts.length && pts[0].x > 0) pts.unshift({ x: 0, y: pts[0].y });
  if (pts.length && pts[pts.length - 1].x < 1) pts.push({ x: 1, y: pts[pts.length - 1].y });
  return pts;
}

/**
 * 数值框编辑单个控制点：输入/输出都是 0–255（PS 曲线面板的显示单位），
 * x 的 clamping 不能越过相邻点（端点例外），y 只在 0–1。
 */
export function setPointFrom255(
  pts: readonly CurvePoint[],
  index: number,
  which: "x" | "y",
  value255: number,
): CurvePoint[] {
  if (index < 0 || index >= pts.length) return pts.map((p) => ({ ...p }));
  const v = clamp01(value255 / 255);
  const next = pts.map((p) => ({ ...p }));
  const first = index === 0;
  const last = index === pts.length - 1;
  if (which === "x") {
    if (first) next[index].x = 0;
    else if (last) next[index].x = 1;
    else {
      const lo = next[index - 1].x + 0.001;
      const hi = next[index + 1].x - 0.001;
      next[index].x = Math.max(lo, Math.min(hi, v));
    }
  } else {
    next[index].y = v;
  }
  return next;
}

/** 0–1 → 0–255 显示值。 */
export const to255 = (v: number) => Math.round(clamp01(v) * 255);

/** 曲线是否仍是恒等（对角线），用于「重置」与中性判定。 */
export function curveIsIdentity(pts: readonly CurvePoint[]): boolean {
  return pts.every((p) => Math.abs(p.x - p.y) < 1e-4);
}

/** 显示网格档位：0=无、1=1/4 四分、2=1/16 细网格。 */
export type CurveGrid = 0 | 1 | 2;

export function gridLines(grid: CurveGrid): number[] {
  if (grid === 0) return [];
  const n = grid === 1 ? 4 : 16;
  return Array.from({ length: n - 1 }, (_, i) => (i + 1) / n);
}
