/**
 * 钢笔路径的纯几何部分。
 *
 * 只做点列 → 平滑采样，不碰 canvas，这样曲线插值和「模拟压力」包络都能在
 * node 里单测。真正的描边落在 engine/penStroke.ts。
 */
export interface PenPoint {
  x: number;
  y: number;
}

/** Catmull-Rom 单段插值。端点用自身复制补齐，保证曲线过所有落点。 */
function catmullRom(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * 拐角权重：1 = 当直线/圆滑处理，0 = 必须保角。
 *
 * 为什么要它：钢笔手画的落点本来就该被 Catmull-Rom 抹圆，可「由选区生成路径」
 * 和字形轮廓给出的是**多边形**（大量直角），一律抹圆会把矩形选区画成一个鼓包，
 * 填充出去还溢出画布。按转折角收紧插值，两种来源就都对了。
 */
function cornerWeight(a: PenPoint, b: PenPoint, c: PenPoint): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu < 1e-6 || lv < 1e-6) return 1;
  const cos = (ux * vx + uy * vy) / (lu * lv); // 1 = 完全共线
  // 约 25° 以内仍按圆滑处理；到约 53° 转折就彻底走直线
  return Math.max(0, Math.min(1, (cos - 0.6) / 0.3));
}

/** 把用户落点插成平滑曲线；steps 是每个线段的采样数。 */
export function samplePenPath(
  points: readonly PenPoint[],
  steps = 12,
): PenPoint[] {
  if (points.length === 0) return [];
  if (points.length === 1 || steps < 1) return [{ ...points[0] }];
  const count = Math.max(1, Math.floor(steps));
  const out: PenPoint[] = [{ ...points[0] }];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    // 两端任一处在拐角上，这一段就整体往直线靠 —— 段内不再出现鼓包
    const w = Math.min(cornerWeight(p0, p1, p2), cornerWeight(p1, p2, p3));
    for (let s = 1; s <= count; s += 1) {
      const t = s / count;
      const sx = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const sy = catmullRom(p0.y, p1.y, p2.y, p3.y, t);
      const lx = p1.x + (p2.x - p1.x) * t;
      const ly = p1.y + (p2.y - p1.y) * t;
      out.push({ x: sx * w + lx * (1 - w), y: sy * w + ly * (1 - w) });
    }
  }
  return out;
}

/**
 * PS「模拟压力」的笔宽包络：两端收尖，中段饱满。
 * 0.22 的下限保证端点仍看得见，不会变成断线。
 */
export function penPressureWidth(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.22 + 0.78 * Math.sin(Math.PI * clamped);
}
