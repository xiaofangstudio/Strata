/**
 * 矢量蒙版栅格化：路径点列 → alpha 蒙版画布。
 *
 * 与像素蒙版的差别：输入是文档坐标路径，每次渲染按需栅格化（可无损缩放）。
 * 羽化走 ctx.filter（与 PS 属性面板的羽化滑块语义一致），浓度走 globalAlpha。
 */
import { samplePenPath, type PenPoint } from "../core/penPath";
import {
  blankVectorMaskAlpha,
  vectorMaskHasRegion,
  type VectorMask,
} from "../core/vectorMask";

let maskBuf: HTMLCanvasElement | null = null;

function mustCtx(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

/** 画路径到 2D 上下文（采样后逐段连线，闭合时 closePath）。 */
export function traceVectorPath(
  ctx: CanvasRenderingContext2D,
  points: readonly PenPoint[],
  closed: boolean,
  append = false,
): void {
  if (points.length < 2) return;
  const pts = samplePenPath(points, 12);
  if (!append) ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  if (closed) ctx.closePath();
}

/**
 * 把矢量蒙版栅格成一张只有 alpha 有用的画布。
 * 返回 null 表示不参与合成（停用 / 路径点不足且不是空白模式）。
 *
 * 重要：返回的画布可能是模块级复用缓冲，调用方必须**立即使用**，
 * 不能跨帧持有；要持久保存请自行 cloneSurface。
 */
export function rasterizeVectorMask(
  vm: VectorMask | null | undefined,
  w: number,
  h: number,
): HTMLCanvasElement | null {
  if (!vm || !vm.enabled) return null;
  if (!maskBuf) maskBuf = document.createElement("canvas");
  if (maskBuf.width !== w) maskBuf.width = w;
  if (maskBuf.height !== h) maskBuf.height = h;
  const ctx = mustCtx(maskBuf);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.clearRect(0, 0, w, h);

  // 浓度直接编码进 fillStyle 的 alpha：渲染与测试同口径，不必读回 globalAlpha。
  const density = Math.max(0, Math.min(1, vm.density / 100));
  if (vm.mode !== "path") {
    // 空白蒙版：显示全部 / 隐藏全部（浓度仍生效）
    ctx.fillStyle = `rgba(255,255,255,${(blankVectorMaskAlpha(vm.mode) / 255) * density})`;
    ctx.fillRect(0, 0, w, h);
    return maskBuf;
  }
  if (!vectorMaskHasRegion(vm) || vm.density <= 0) return null;

  ctx.filter = vm.feather > 0 ? `blur(${vm.feather}px)` : "none";
  ctx.fillStyle = `rgba(255,255,255,${density})`;
  traceVectorPath(ctx, vm.points, vm.closed);
  // 内环（洞）追加进同一条 path：evenodd 自然镂空，无需多次绘制。
  for (const hole of vm.holes ?? []) traceVectorPath(ctx, hole, vm.closed, true);
  ctx.fill("evenodd");
  ctx.filter = "none";
  return maskBuf;
}
