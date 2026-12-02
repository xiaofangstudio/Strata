/**
 * Camera Raw 局部蒙版内核。
 *
 * 截图验收口径：Adobe Camera Raw 的蒙版面板不是「一个滑块」，它有
 * 选择主体 / 天空 / 画笔 / 线性渐变 / 径向渐变 / 颜色范围 / 明亮度范围，
 * 每个蒙版还能添加、减去、反转、叠加显示。这里把这些能力做成纯函数：
 *
 * - 只吃 RGBA 字节和归一化几何参数，吐 0–255 的 alpha 蒙版；
 * - 合成口径复用 `composeMaskAlpha`，Add 是并集、Subtract 是从已有 alpha 挖掉；
 * - canvas 落版只是薄薄一层，不参与像素决策，node 单测可直接断言。
 *
 * 局部参数本身不在这里重造：`adjustPixels.ts::applyCameraRaw` 仍是唯一真源，
 * 每个蒙版在文档里落成一个带蒙版的 cameraraw 调整层，由合成器现算。
 */
import { colorRangeMultiHit, type ColorRangeSample } from "./smartSelect";
import { skyRobustHit } from "../engine/algos/sky";
import { subjectSaliencyHit } from "../engine/algos/subject";
import { composeMaskAlpha } from "./adjustmentBrush";
import { createSurface, mustCtx } from "../engine/surface";

export type RawMaskKind =
  | "brush"
  | "linear"
  | "radial"
  | "colorRange"
  | "luminance"
  | "subject"
  | "sky"
  /** 蒙版交叉等外部生成好的 alpha 面，保存后可继续参与 Add/Subtract 合成 */
  | "alpha";

export interface BrushPoint {
  /** 归一化坐标 0–1 */
  x: number;
  y: number;
  /** 归一化半径（相对图宽） */
  radius: number;
  /** 0–1，越大边缘越硬 */
  hardness: number;
}

export interface RawMaskPart {
  id: string;
  kind: RawMaskKind;
  op: "add" | "subtract";
  /** 线性 / 径向渐变端点，归一化坐标 */
  x0?: number;
  y0?: number;
  x1?: number;
  y1?: number;
  /** 0–0.45，羽化占整段过渡的比例 */
  feather?: number;
  /** 明亮度范围，0–1 */
  low?: number;
  high?: number;
  /** 颜色范围吸管 */
  samples?: ColorRangeSample[];
  tolerance?: number;
  /** 画笔轨迹 */
  points?: BrushPoint[];
  /** kind === "alpha" 时直接使用的 RGBA 面 */
  alpha?: Uint8ClampedArray;
}

export interface RawMaskState {
  id: string;
  name: string;
  visible: boolean;
  invert: boolean;
  overlayVisible: boolean;
  overlayColor: string;
  /** 局部参数；缺省项走 cameraraw 默认值 */
  params: Record<string, number>;
  parts: RawMaskPart[];
  /** 对话框工作文档里对应的调整层 id，只在一次会话内有效 */
  layerId?: string;
  /** 最近一次算出的 alpha 面，供预览叠加染色复用（不落盘） */
  alpha?: Uint8ClampedArray;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

function smoothstep(a: number, b: number, x: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** 生成一张全白 RGB + 给定 alpha 的蒙版字节。 */
function alphaPlane(w: number, h: number, alphaAt: (x: number, y: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = Math.round(clamp01(alphaAt(x, y)) * 255);
    }
  }
  return out;
}

/** 线性渐变蒙版：起点方向为选中（alpha 1），终点方向为未选（alpha 0）。 */
export function linearMaskAlpha(
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  feather = 0.2,
): Uint8ClampedArray {
  const vx = x1 * w - x0 * w;
  const vy = y1 * h - y0 * h;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1) return new Uint8ClampedArray(w * h * 4);
  const f = Math.max(0, Math.min(0.45, feather));
  return alphaPlane(w, h, (x, y) => {
    const t = clamp01(((x - x0 * w) * vx + (y - y0 * h) * vy) / len2);
    return 1 - smoothstep(f, 1 - f, t);
  });
}

/** 径向渐变蒙版：椭圆内部选中，羽化决定边缘过渡宽度。 */
export function radialMaskAlpha(
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  feather = 0.25,
): Uint8ClampedArray {
  // 端点若只沿一个轴拉开（常见：从中心水平拖到边缘），另一轴退化为同一半径，
  // 否则 1e-6 半径会把整张图算成「远在外面」，径向蒙版全空。
  const rawRx = Math.abs(x1 - x0) * w;
  const rawRy = Math.abs(y1 - y0) * h;
  const rx = Math.max(1e-6, rawRx || rawRy || w * 0.25);
  const ry = Math.max(1e-6, rawRy || rawRx || h * 0.25);
  const f = Math.max(0, Math.min(0.45, feather));
  return alphaPlane(w, h, (x, y) => {
    const dx = (x - x0 * w) / rx;
    const dy = (y - y0 * h) / ry;
    const d = Math.sqrt(dx * dx + dy * dy);
    return 1 - smoothstep(1 - f, 1, d);
  });
}

/** 明亮度范围蒙版：只选中亮度落在 [low, high] 的像素，两端可羽化。 */
export function luminanceMaskAlpha(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  low: number,
  high: number,
  feather = 0.08,
): Uint8ClampedArray {
  const lo = clamp01(low);
  const hi = Math.max(lo, clamp01(high));
  const f = Math.max(0, Math.min(0.45, feather));
  return alphaPlane(w, h, (x, y) => {
    const i = (y * w + x) * 4;
    const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    return smoothstep(Math.max(0, lo - f), lo, l) * (1 - smoothstep(hi, Math.min(1, hi + f), l));
  });
}

/** 画笔蒙版：把一串圆形笔迹盖到 alpha 面上，hardness 决定软硬边。 */
export function brushMaskAlpha(w: number, h: number, points: readonly BrushPoint[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < out.length; p += 4) {
    out[p] = 255;
    out[p + 1] = 255;
    out[p + 2] = 255;
  }
  for (const pt of points) {
    const r = Math.max(1, Math.abs(pt.radius) * w);
    const cx = pt.x * w;
    const cy = pt.y * h;
    const hard = Math.max(0, Math.min(0.98, pt.hardness));
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const d = Math.hypot(x - cx, y - cy) / r;
        if (d > 1) continue;
        const a = 1 - smoothstep(hard, 1, d);
        const i = (y * w + x) * 4 + 3;
        // 同一笔多次覆盖取较大 alpha，边缘不会被重复落笔越涂越黑。
        out[i] = Math.max(out[i], Math.round(a * 255));
      }
    }
  }
  return out;
}

/** 把 0/1 命中表转成白 RGB + 255 alpha 的 RGBA 面。 */
function hitToAlpha(hit: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(hit.length * 4);
  for (let p = 0; p < hit.length; p += 1) {
    const i = p * 4;
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = hit[p] ? 255 : 0;
  }
  return out;
}

/** 单个蒙版组件生成 alpha 面。算法只在这里分派，不重复实现。 */
export function rawPartAlpha(
  part: RawMaskPart,
  data: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray {
  switch (part.kind) {
    case "alpha":
      return part.alpha ?? new Uint8ClampedArray(w * h * 4);
    case "linear":
      return linearMaskAlpha(w, h, part.x0 ?? 0, part.y0 ?? 0, part.x1 ?? 1, part.y1 ?? 0, part.feather ?? 0.2);
    case "radial":
      return radialMaskAlpha(w, h, part.x0 ?? 0.5, part.y0 ?? 0.5, part.x1 ?? 1, part.y1 ?? 0.5, part.feather ?? 0.25);
    case "luminance":
      return luminanceMaskAlpha(data, w, h, part.low ?? 0.2, part.high ?? 0.8, part.feather ?? 0.08);
    case "brush":
      return brushMaskAlpha(w, h, part.points ?? []);
    case "colorRange":
      return hitToAlpha(colorRangeMultiHit(data, w, h, part.samples ?? [], part.tolerance ?? 40));
    case "subject": {
      const hit = subjectSaliencyHit(data, w, h);
      return hit ? hitToAlpha(hit) : new Uint8ClampedArray(w * h * 4);
    }
    case "sky": {
      const hit = skyRobustHit(data, w, h);
      return hit ? hitToAlpha(hit) : new Uint8ClampedArray(w * h * 4);
    }
    default:
      return new Uint8ClampedArray(w * h * 4);
  }
}

/** 一个蒙版的全部组件合成：Add 并集、Subtract 挖掉，最后按 invert 反相。 */
export function composeRawMaskAlpha(
  mask: Pick<RawMaskState, "parts" | "invert">,
  data: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray {
  let out: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  for (const part of mask.parts) {
    const stroke = rawPartAlpha(part, data, w, h);
    out = composeMaskAlpha(out, stroke, part.op === "subtract") as Uint8ClampedArray<ArrayBuffer>;
  }
  if (mask.invert) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255 - out[i];
  }
  return out;
}

/** alpha 面落到独立画布；换引用交给合成器，绝不就地改旧画布。 */
export function rawMaskCanvas(alpha: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const cv = createSurface(w, h);
  const ctx = mustCtx(cv);
  const img = ctx.createImageData(w, h);
  img.data.set(alpha);
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** 给蒙版染成叠加色（只改 RGB，alpha 按强度缩放），用于预览层。 */
export function tintMaskAlpha(
  alpha: Uint8ClampedArray,
  color: readonly [number, number, number],
  opacity = 0.35,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(alpha.length);
  for (let i = 0; i < alpha.length; i += 4) {
    out[i] = color[0];
    out[i + 1] = color[1];
    out[i + 2] = color[2];
    out[i + 3] = Math.round(alpha[i + 3] * opacity);
  }
  return out;
}

/** CSS 十六进制色 → RGB 三元组，供 canvas 叠加染色。 */
export function hexRgb(hex: string): [number, number, number] {
  const s = hex.replace("#", "");
  const n = parseInt(s.length === 3 ? s.split("").map((c) => c + c).join("") : s.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [255, 60, 60];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
