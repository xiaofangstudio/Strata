/**
 * 沿路径排版文字的纯几何部分。
 *
 * PS「文字工具点在路径上」的本质：每个字沿着路径的弧长依次落位，并且字形
 * 按该点的切线方向旋转。这里只算「第 n 个字落在哪、转多少度」，不碰 canvas，
 * 因此可以在 node 里把弧长、顺序、翻转、切线全部钉死。
 */
export interface PathPoint {
  x: number;
  y: number;
}

export interface PathGlyph {
  index: number;
  ch: string;
  x: number;
  y: number;
  /** 切线方向角（弧度）；翻转到路径另一侧时再加 PI */
  angle: number;
}

/** 逐段累计弧长；返回值比点列多一个元素，末项是整条路径长度。 */
export function cumulativeLengths(points: readonly PathPoint[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    out.push(out[i - 1] + Math.hypot(dx, dy));
  }
  return out;
}

/** 按弧长反查路径上的点与切线角。超出末端就钳在最后一个点上。 */
export function pointAtLength(
  points: readonly PathPoint[],
  cum: readonly number[],
  distance: number,
): { x: number; y: number; angle: number } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { x: points[0].x, y: points[0].y, angle: 0 };
  const total = cum[cum.length - 1];
  const d = Math.max(0, Math.min(total, distance));
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 1e-9 ? (d - cum[lo]) / seg : 0;
  const a = points[lo];
  const b = points[hi];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

/**
 * 逐字排版。
 *
 * `widths[i]` 是第 i 个字的栅格化宽度，`gap` 是额外字距；每个字的中心沿着
 * 路径推进「自身宽度 + 字距」，起点由 startFrac（0–1 的路径比例）决定。
 * upsideDown 把字翻到路径另一侧并旋转 180°，与 PS 的路径选项一致。
 */
export function layoutOnPath(
  chars: readonly string[],
  widths: readonly number[],
  points: readonly PathPoint[],
  startFrac = 0,
  gap = 0,
  upsideDown = false,
): PathGlyph[] {
  if (points.length < 2 || chars.length === 0) return [];
  const cum = cumulativeLengths(points);
  const total = cum[cum.length - 1];
  if (total <= 0) return [];
  let cursor = Math.max(0, Math.min(1, startFrac)) * total;
  const out: PathGlyph[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const w = widths[i] || 0;
    const at = pointAtLength(points, cum, cursor + w / 2);
    if (!at) break;
    out.push({
      index: i,
      ch: chars[i],
      x: at.x,
      y: at.y,
      angle: at.angle + (upsideDown ? Math.PI : 0),
    });
    cursor += w + gap;
  }
  return out;
}
