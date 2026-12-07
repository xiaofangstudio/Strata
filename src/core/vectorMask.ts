/**
 * 矢量蒙版（PS「图层 > 矢量蒙版 > 当前路径 / 显示全部 / 隐藏全部」）。
 *
 * 与像素蒙版（layer.mask）的本质差别：这里存的是**文档坐标下的路径点列**，
 * 与分辨率无关；渲染时按需栅格化成 alpha 蒙版。笔刷碰不到它，只能用钢笔 /
 * 形状 / 直接选择工具改路径 —— 这正是 PS 的语义。
 *
 * 纯几何层：不碰 canvas，栅格化落在 engine/vectorMask.ts。
 */
import type { PenPoint } from "./penPath";
import type { Loop } from "./tracePath";

/** 蒙版路径的构造方式：当前钢笔路径 / 空白全显示 / 空白全隐藏 */
export type VectorMaskMode = "path" | "reveal" | "hide";

export interface VectorMask {
  /** 路径构造方式；path 时 points 生效 */
  mode: VectorMaskMode;
  /** 文档坐标下的路径落点（未采样的原始锚点，保证可编辑） */
  points: PenPoint[];
  /**
   * 内环（洞）：用 evenodd 规则从主轮廓镂空。
   * 从选区创建时 marching-squares 会给出外轮廓 + 若干洞环。
   */
  holes?: PenPoint[][];
  /** 路径是否闭合；矢量蒙版通常需要闭合区域 */
  closed: boolean;
  /** 是否参与合成（Shift+点击缩略图切换；停用时完全不遮） */
  enabled: boolean;
  /** 是否与图层内容链接（取消链接后移动内容时路径不动） */
  linked: boolean;
  /** 浓度 0–100：100 全不透明，0 全透明；缺省 100 */
  density: number;
  /** 羽化半径（像素，文档坐标）；缺省 0 */
  feather: number;
}

const clamp = (v: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

/** 新建一份矢量蒙版；缺省：启用、链接、浓度 100、无羽化。 */
export function newVectorMask(
  mode: VectorMaskMode,
  points: readonly PenPoint[] = [],
  closed = true,
): VectorMask {
  return {
    mode,
    points: points.map((p) => ({ x: p.x, y: p.y })),
    closed,
    enabled: true,
    linked: true,
    density: 100,
    feather: 0,
  };
}

/** 从任意来源归一化，坏数据不会污染渲染（落盘/反序列化后必走这里）。 */
export function normalizeVectorMask(src: unknown): VectorMask | null {
  if (!src || typeof src !== "object") return null;
  const s = src as Partial<VectorMask> & { points?: unknown };
  const mode: VectorMaskMode =
    s.mode === "hide" || s.mode === "reveal" || s.mode === "path" ? s.mode : "path";
  const raw = Array.isArray(s.points) ? s.points : [];
  const points: PenPoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const q = p as Partial<PenPoint>;
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
    points.push({ x: q.x as number, y: q.y as number });
  }
  // 内环逐个净化，坏点直接丢弃，避免半截洞污染渲染。
  const holes: PenPoint[][] = [];
  if (Array.isArray((s as { holes?: unknown }).holes)) {
    for (const rawLoop of (s as { holes: unknown[] }).holes) {
      if (!Array.isArray(rawLoop)) continue;
      const loop: PenPoint[] = [];
      for (const p of rawLoop) {
        if (!p || typeof p !== "object") continue;
        const q = p as Partial<PenPoint>;
        if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
        loop.push({ x: q.x as number, y: q.y as number });
      }
      if (loop.length >= 3) holes.push(loop);
    }
  }
  return {
    mode,
    points,
    holes: holes.length > 0 ? holes : undefined,
    closed: s.closed !== false,
    enabled: s.enabled !== false,
    linked: s.linked !== false,
    density: clamp(Number(s.density), 0, 100, 100),
    feather: clamp(Number(s.feather), 0, 500, 0),
  };
}

/** 矢量蒙版是否真的参与合成。 */
export function vectorMaskActive(vm: VectorMask | null | undefined): boolean {
  return Boolean(vm && vm.enabled);
}

/** 空白蒙版（显示全部 / 隐藏全部）在画布上的常量浓度。 */
export function blankVectorMaskAlpha(mode: VectorMaskMode): number {
  return mode === "hide" ? 0 : 255;
}

/** 路径点不足时无法形成区域；返回 false 表示应回退为全隐藏。 */
export function vectorMaskHasRegion(vm: VectorMask): boolean {
  return vm.mode !== "path" || vm.points.length >= (vm.closed ? 3 : 2);
}

/**
 * 命中测试：返回距点击点最近的锚点下标；超出 radius 返回 -1。
 * 拖锚点 / Alt+删点都用它，渲染与交互同口径。
 */
export function hitVectorAnchor(
  points: readonly PenPoint[],
  x: number,
  y: number,
  radius: number,
): number {
  let hit = -1;
  let best = radius * radius;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const d2 = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d2 <= best) { best = d2; hit = i; }
  }
  return hit;
}

/**
 * 新锚点插入位置：找点击点最近的路径边，插到该边中间（终点之前）。
 * 保证点列仍然沿轮廓顺序排列，渲染不会打结。
 */
export function insertAnchorAt(
  points: readonly PenPoint[],
  x: number,
  y: number,
  closed: boolean,
): number {
  if (points.length === 0) return 0;
  const segmentCount = closed ? points.length : points.length - 1;
  let insertAt = points.length;
  let minD = Infinity;
  for (let i = 0; i < segmentCount; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
    const d = (a.x + dx * t - x) ** 2 + (a.y + dy * t - y) ** 2;
    if (d < minD) { minD = d; insertAt = i + 1; }
  }
  return insertAt;
}

/** 多边形面积（鞋带公式）；选区多环时取最大环作主轮廓。 */
export function loopArea(loop: readonly PenPoint[]): number {
  if (loop.length < 3) return 0;
  let acc = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const p = loop[i];
    const q = loop[(i + 1) % loop.length];
    acc += p.x * q.y - q.x * p.y;
  }
  return Math.abs(acc) / 2;
}

/** 从 marching-squares 的多个环里选最大的，转成矢量蒙版所需的整数网格点。 */
export function vectorMaskFromLoops(loops: readonly Loop[]): PenPoint[] {
  if (loops.length === 0) return [];
  const main = loops.reduce((a, b) => (loopArea(b) > loopArea(a) ? b : a), loops[0]);
  return main.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

/** 把选区描迹出的多环拆成主轮廓 + 洞（evenodd 镂空）。 */
export function splitLoopsForMask(
  loops: readonly Loop[],
): { points: PenPoint[]; holes: PenPoint[][] } {
  if (loops.length === 0) return { points: [], holes: [] };
  let mainIdx = 0;
  for (let i = 1; i < loops.length; i += 1) {
    if (loopArea(loops[i]) > loopArea(loops[mainIdx])) mainIdx = i;
  }
  const toPts = (lp: Loop) => lp.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  return {
    points: toPts(loops[mainIdx]),
    holes: loops.filter((_, i) => i !== mainIdx).map(toPts).filter((lp) => lp.length >= 3),
  };
}

/**
 * 平移路径点（移动蒙版本体用；取消链接时图层移动不调用这里）。
 * 返回新数组，绝不就地改 —— 与画布缓存铁律一致。
 */
export function translateVectorMaskPoints(
  points: readonly PenPoint[],
  dx: number,
  dy: number,
): PenPoint[] {
  return points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}
