/**
 * 压感曲线：把数位板报上来的原始压力（0..1）映射成笔刷实际使用的压力。
 *
 * 为什么必须有这个：
 * 不同板子报的压感曲线差别很大 —— 便宜的板子前 30% 行程几乎不出墨，贵的板子
 * 又太灵敏，一碰就是满压。PS / Krita / CSP 都允许用户改这条曲线，Strata 之前
 * 是硬走原始值，所以「用着不舒服」的第一大原因就在这：手感不可调。
 *
 * 这里用分段单调插值（Monotone cubic / Fritsch–Carlson），保证曲线不会
 * 在控制点之间非单调抖动 —— 那会让笔压忽大忽小，比线性还难用。
 */

export interface CurvePoint {
  /** 输入压力 0..1 */
  x: number;
  /** 输出压力 0..1 */
  y: number;
}

export interface CurvePreset {
  id: string;
  label: string;
  desc: string;
  points: CurvePoint[];
}

export const CURVE_KEY = "strata.pen.curve";

export const CURVE_PRESETS: CurvePreset[] = [
  {
    id: "linear",
    label: "线性",
    desc: "原样透传，板子自带曲线说了算",
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "soft",
    label: "轻柔",
    desc: "轻压更出墨，适合薄涂、素描",
    points: [
      { x: 0, y: 0 },
      { x: 0.28, y: 0.5 },
      { x: 0.62, y: 0.78 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "hard",
    label: "硬朗",
    desc: "前段压住，重压才出满墨，适合勾线",
    points: [
      { x: 0, y: 0 },
      { x: 0.34, y: 0.16 },
      { x: 0.72, y: 0.55 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "smooth",
    label: "S 形",
    desc: "两头缓、中间陡，过渡最自然",
    points: [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.12 },
      { x: 0.6, y: 0.62 },
      { x: 0.85, y: 0.93 },
      { x: 1, y: 1 },
    ],
  },
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 规范化控制点：按 x 升序、去重、夹到 0..1，并保证首尾各有一个点。 */
export function normalizePoints(points: CurvePoint[]): CurvePoint[] {
  const sorted = points
    .map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }))
    .sort((a, b) => a.x - b.x)
    .filter((p, i, arr) => i === 0 || p.x - arr[i - 1].x > 1e-4);
  if (sorted.length === 0) {
    return [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ];
  }
  if (sorted[0].x > 1e-4) sorted.unshift({ x: 0, y: 0 });
  if (sorted[sorted.length - 1].x < 1 - 1e-4) sorted.push({ x: 1, y: 1 });
  return sorted;
}

/**
 * 分段单调三次插值求值。控制点少时等价于线性，点多时也不会打结。
 * 参考 Fritsch–Carlson：先算斜率，再用 (m_i, m_{i+1}) 的调和平均限制。
 */
export function evalCurve(points: CurvePoint[], input: number): number {
  const p = clamp01(input);
  const pts = normalizePoints(points);
  if (pts.length === 1) return pts[0].y;
  const n = pts.length;
  if (p <= pts[0].x) return pts[0].y;
  if (p >= pts[n - 1].x) return pts[n - 1].y;

  // 段斜率
  const deltas: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = pts[i + 1].x - pts[i].x;
    deltas.push(dx <= 1e-9 ? 0 : (pts[i + 1].y - pts[i].y) / dx);
  }
  // 节点切线（单调约束）
  const m: number[] = new Array(n).fill(0);
  m[0] = deltas[0];
  m[n - 1] = deltas[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    const a = deltas[i - 1];
    const b = deltas[i];
    m[i] = a * b <= 0 ? 0 : (a + b) / 2;
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (Math.abs(deltas[i]) < 1e-9) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const alpha = m[i] / deltas[i];
    const beta = m[i + 1] / deltas[i];
    const s = alpha * alpha + beta * beta;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * alpha * deltas[i];
      m[i + 1] = t * beta * deltas[i];
    }
  }

  let seg = 0;
  while (seg < n - 2 && p > pts[seg + 1].x) seg += 1;
  const x0 = pts[seg].x;
  const x1 = pts[seg + 1].x;
  const y0 = pts[seg].y;
  const y1 = pts[seg + 1].y;
  const h = x1 - x0;
  if (h <= 1e-9) return y1;
  const t = (p - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return clamp01(h00 * y0 + h10 * h * m[seg] + h01 * y1 + h11 * h * m[seg + 1]);
}

/* ------------------------------------------------------------------ *
 * 全局曲线缓存：笔触每秒要取几十次压力，不能每次都去 localStorage。
 * ------------------------------------------------------------------ */

let cachedPoints: CurvePoint[] | null = null;
const listeners = new Set<(points: CurvePoint[]) => void>();

export function readCurvePoints(): CurvePoint[] {
  if (cachedPoints) return cachedPoints;
  try {
    const raw = localStorage.getItem(CURVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((p) => typeof p?.x === "number" && typeof p?.y === "number")) {
        cachedPoints = normalizePoints(parsed as CurvePoint[]);
        return cachedPoints;
      }
    }
  } catch {
    /* 坏数据 → 回落到线性 */
  }
  cachedPoints = CURVE_PRESETS[0].points.map((p) => ({ ...p }));
  return cachedPoints;
}

export function writeCurvePoints(points: CurvePoint[]): CurvePoint[] {
  const normalized = normalizePoints(points);
  cachedPoints = normalized;
  try {
    localStorage.setItem(CURVE_KEY, JSON.stringify(normalized));
  } catch {
    /* 存储不可用也不影响当前会话 */
  }
  listeners.forEach((fn) => fn(normalized));
  return normalized;
}

export function resetCurve(): CurvePoint[] {
  return writeCurvePoints(CURVE_PRESETS[0].points.map((p) => ({ ...p })));
}

export function isDefaultCurve(points: CurvePoint[]): boolean {
  const normalized = normalizePoints(points);
  return normalized.length === 2 && normalized[0].x === 0 && normalized[0].y === 0
    && normalized[1].x === 1 && normalized[1].y === 1;
}

export function subscribeCurve(fn: (points: CurvePoint[]) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 笔触里最热的调用：读缓存 + 求值，只有一次数组遍历，无分配。 */
export function curvePressure(input: number): number {
  const pts = cachedPoints ?? readCurvePoints();
  if (pts.length === 2 && pts[0].y === 0 && pts[1].y === 1) return clamp01(input);
  return evalCurve(pts, input);
}
