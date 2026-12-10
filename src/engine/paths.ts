/**
 * 路径（Path）的几何与落像素。
 *
 * PS 的「路径」是一等公民：它与选区互转、能与图层像素互转、还能不落像素地
 * 只当作可编辑的轮廓存着。这里把这类操作收在一处：
 *
 *  · `selectionToPath` —— 选区轮廓 → 矢量路径（marching squares + 主环/洞环）
 *  · `pathToSelection` —— 路径 → 选区（栅格化 alpha 直接当遮罩）
 *  · `fillPathSurface` / `strokePathSurface` —— 填充 / 描边到某层的像素
 *
 * 路径本身复用 `VectorMask` 的结构（文档坐标点列 + 洞环 + 闭合），因为它已经
 * 承载了「与分辨率无关、可再编辑」的全部语义，再造一套只会两处走样。
 */
import { traceAlphaLoops, type Loop } from "../core/tracePath";
import type { DocPath } from "../core/document";
import type { SelectionMask } from "../core/selection";
import type { PenPoint } from "../core/penPath";
import { newVectorMask, normalizeVectorMask, type VectorMask } from "../core/vectorMask";
import { rasterizeVectorMask, traceVectorPath } from "./vectorMask";
import { cloneSurface, createSurface, mustCtx } from "./surface";

export type { DocPath };

let pathSeq = 0;
function newPathId(): string {
  pathSeq += 1;
  return `path-${Date.now().toString(36)}-${pathSeq}`;
}

/** 存盘 / 反序列化后必走这里：坏数据不该把面板撑裂。 */
export function normalizeDocPaths(src: unknown): DocPath[] {
  if (!Array.isArray(src)) return [];
  const out: DocPath[] = [];
  for (const raw of src) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Partial<DocPath>;
    const vm = normalizeVectorMask(r.path);
    if (!vm) continue;
    out.push({
      id: typeof r.id === "string" && r.id ? r.id : newPathId(),
      name: typeof r.name === "string" && r.name ? r.name : `路径 ${out.length + 1}`,
      path: vm,
    });
  }
  return out;
}

export function makeDocPath(path: VectorMask, name: string): DocPath {
  return { id: newPathId(), name, path };
}

/** PS 的默认命名：路径 1、路径 2…（跳过已占用的名字）。 */
export function nextPathName(taken: readonly string[]): string {
  let n = 1;
  const set = new Set(taken);
  while (set.has(`路径 ${n}`)) n += 1;
  return `路径 ${n}`;
}

/** 把路径描进 2D 上下文（主轮廓 + 洞环，一次 path、evenodd 填充）。 */
export function buildPath(
  ctx: CanvasRenderingContext2D,
  vm: VectorMask | null | undefined,
): boolean {
  if (!vm || vm.mode !== "path" || vm.points.length < 2) return false;
  traceVectorPath(ctx, vm.points, vm.closed);
  for (const hole of vm.holes ?? []) traceVectorPath(ctx, hole, vm.closed, true);
  return true;
}

/**
 * 路径的 alpha 副本。
 *
 * `rasterizeVectorMask` 返回的是模块级复用缓冲，跨帧拿会互相踩；
 * 这里立刻 clone 一份，调用方可以放心持有。
 */
export function rasterizePathAlpha(
  vm: VectorMask | null | undefined,
  w: number,
  h: number,
): HTMLCanvasElement | null {
  if (!vm) return null;
  const buf = rasterizeVectorMask({ ...vm, enabled: true }, w, h);
  return buf ? cloneSurface(buf) : null;
}

/** 路径 → 选区。没有可栅格化的区域时返回 null（PS 会提示「路径为空」）。 */
export function pathToSelection(
  vm: VectorMask | null | undefined,
  w: number,
  h: number,
): SelectionMask | null {
  return rasterizePathAlpha(vm, w, h);
}

/** 环的面积（鞋带公式的绝对值），用来挑主轮廓。 */
function loopArea(loop: Loop): number {
  let a = 0;
  for (let i = 0, n = loop.length; i < n; i += 1) {
    const p = loop[i];
    const q = loop[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/**
 * Ramer–Douglas–Peucker：把像素级锯齿环压成几百个拐点。
 *
 * 为什么必须有它：选区描边出来的环是「每个像素一个点」，一条 1920×1080 的圆
 * 能有三千多个点。这些点一旦存进路径，屏幕浮层的 `d` 会到十几万字符——
 * Chromium 直接画不出来（用户看到的就是"路径列表有，画布上没有"），
 * 栅格化一次也要几万段线。压到 half-pixel 精度后，形状肉眼看不出差别。
 */
function rdp(pts: PenPoint[], tol: number): PenPoint[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    const pa = pts[a];
    const pb = pts[b];
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy) || 1e-6;
    let best = -1;
    let bestD = tol;
    for (let i = a + 1; i < b; i += 1) {
      // 点到弦的垂距；首尾重合时退化成点距
      const d = Math.abs((pts[i].x - pa.x) * dy - (pts[i].y - pa.y) * dx) / len;
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

/** 闭合环的简化：从离起点最远的点切成两段跑 RDP，免得首尾连线把环压扁。 */
export function simplifyLoop(loop: PenPoint[], tol = 0.6): PenPoint[] {
  if (loop.length < 8) return loop;
  let far = 0;
  let farD = -1;
  for (let i = 1; i < loop.length; i += 1) {
    const d = (loop[i].x - loop[0].x) ** 2 + (loop[i].y - loop[0].y) ** 2;
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  if (far < 1) return loop;
  const a = rdp(loop.slice(0, far + 1), tol);
  const b = rdp([...loop.slice(far), loop[0]], tol).slice(0, -1);
  const out = [...a.slice(0, -1), ...b];
  return out.length >= 3 ? out : loop;
}

/**
 * 选区 → 路径。
 *
 * 取面积最大的环当主轮廓，其余环一律当洞（evenodd 镂空）—— 与「由选区建立
 * 矢量蒙版」同一套判定，两处观感才不会互相打架。
 */
export function selectionToPath(sel: SelectionMask | null | undefined): VectorMask | null {
  if (!sel) return null;
  const w = sel.width;
  const h = sel.height;
  if (w < 2 || h < 2) return null;
  const img = mustCtx(sel).getImageData(0, 0, w, h);
  let loops: Loop[] = [];
  try {
    loops = traceAlphaLoops(img.data, img.width, img.height);
  } catch {
    return null;
  }
  if (loops.length === 0) return null;
  const sorted = [...loops].sort((a, b) => loopArea(b) - loopArea(a));
  const main = sorted[0];
  if (main.length < 3) return null;
  const vm = newVectorMask("path", simplifyLoop(main as PenPoint[]), true);
  const holes = sorted.slice(1).filter((l) => l.length >= 3);
  if (holes.length > 0) {
    vm.holes = holes.map((l) => simplifyLoop(l as PenPoint[]));
  }
  return vm;
}

/**
 * 把路径填充落到像素上。
 *
 * `src` 传当前层表面（可为 null = 空层）。返回的是**新画布**，调用方拿它去
 * `replaceLayerSurface`，这样撤销栈拿到的是完整快照而不是原地改动。
 */
export function fillPathSurface(
  src: HTMLCanvasElement | null,
  vm: VectorMask | null | undefined,
  w: number,
  h: number,
  color: string,
  opacity = 1,
): HTMLCanvasElement | null {
  if (!vm || vm.mode !== "path" || vm.points.length < 3) return null;
  const out = src ? cloneSurface(src) : createSurface(w, h);
  const ctx = mustCtx(out);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.filter = "none";
  if (!buildPath(ctx, vm)) {
    ctx.restore();
    return null;
  }
  ctx.fillStyle = color;
  ctx.fill("evenodd");
  ctx.restore();
  return out;
}

/**
 * 路径布尔运算（PS 路径面板的合并 / 减去 / 交叉 / 排除重叠形状）。
 *
 * 真做「曲线求交」需要一套完整的贝塞尔裁剪，工程量和风险都不小；这里的做法是
 * **栅格化 → 合成 → 重新描迹**：两条路径各栅格成 alpha，按布尔语义用 Canvas
 * 合成算子合成，再 marching squares 描回一条可编辑的路径。
 *
 * 为什么这样够用：路径最后总是要落成像素或选区，误差本来就以像素为单位；
 * 合成用的是设备级算子（destination-in / out / xor），边界不会出现自研求交常见的
 * 毛刺和丢环。代价是结果点列是描迹点（每个拐点一个），不能靠拖手柄改曲率 ——
 * 与「由选区生成路径」同一档，符合这里的定位。
 */
export type PathBoolOp = "union" | "subtract" | "intersect" | "exclude";

export function combinePaths(
  a: VectorMask,
  b: VectorMask,
  op: PathBoolOp,
  w: number,
  h: number,
): VectorMask | null {
  const ca = rasterizePathAlpha(a, w, h);
  const cb = rasterizePathAlpha(b, w, h);
  if (!ca || !cb) return null;
  const out = createSurface(w, h);
  const ctx = mustCtx(out);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(ca, 0, 0);
  switch (op) {
    case "union":
      ctx.globalCompositeOperation = "source-over";
      break;
    case "subtract":
      // 用下面那条挖掉上面那条 —— 与 PS「减去顶层形状」同向
      ctx.globalCompositeOperation = "destination-out";
      break;
    case "intersect":
      ctx.globalCompositeOperation = "destination-in";
      break;
    case "exclude":
      ctx.globalCompositeOperation = "xor";
      break;
  }
  ctx.drawImage(cb, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  return selectionToPath(out);
}

/** 路径描边：用画笔的「粗细 + 颜色」沿轮廓走一圈，圆角圆头。 */export function strokePathSurface(
  src: HTMLCanvasElement | null,
  vm: VectorMask | null | undefined,
  w: number,
  h: number,
  color: string,
  lineWidth: number,
  opacity = 1,
): HTMLCanvasElement | null {
  if (!vm || vm.mode !== "path" || vm.points.length < 2) return null;
  const out = src ? cloneSurface(src) : createSurface(w, h);
  const ctx = mustCtx(out);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.filter = "none";
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (!buildPath(ctx, vm)) {
    ctx.restore();
    return null;
  }
  ctx.stroke();
  ctx.restore();
  return out;
}
