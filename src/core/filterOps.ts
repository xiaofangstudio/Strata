/**
 * 滤镜落盘 / 预览的文档层操作。
 *
 * 与 applyAdjustToLayer 同一条路径：只改当前像素图层的像素，调整层与锁定
 * 图层原样退回。选区感知 —— 有选区时按选区 alpha 把滤镜结果与原图逐像素
 * 混合，与 PS「滤镜只作用于选区内」一致；蒙版不参与（合成时自然被遮）。
 */
import type { StrataLayer } from "./layer";
import type { StrataDoc } from "./document";
import { cloneSurface, createSurface, mustCtx } from "../engine/surface";
import { filterDef, type FilterDef } from "../engine/filters/defs";
import type { RgbaBuffer } from "../engine/filters/kernels";
import { blendInto, isSoft } from "../engine/blend";
import { blendOp, type BlendId } from "./layer";

/** ImageData → RgbaBuffer（画廊等外部管线复用）。 */
export function toBuffer(img: ImageData): RgbaBuffer {
  return { data: img.data, width: img.width, height: img.height };
}

/** 选区 alpha 与滤镜结果混合（sel 可为 null = 全图）。画廊管线复用。 */
export function blendWithSelection(
  orig: RgbaBuffer,
  filtered: RgbaBuffer,
  sel: ImageData | null,
): RgbaBuffer {
  if (!sel) return filtered;
  const { data, width, height } = orig;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const a = sel.data[i + 3] / 255;
      if (a >= 1) {
        out[i] = filtered.data[i];
        out[i + 1] = filtered.data[i + 1];
        out[i + 2] = filtered.data[i + 2];
      } else if (a > 0) {
        for (let c = 0; c < 3; c += 1) {
          out[i + c] = data[i + c] * (1 - a) + filtered.data[i + c] * a;
        }
      }
    }
  }
  return { data: out, width, height };
}

/**
 * 把滤镜烙进当前像素图层。图层不可改（非像素层 / 锁定）时原样返回，
 * 弹窗据此判定「这一下没得改」并禁用确定按钮。
 */
export function applyFilterToLayer(
  doc: StrataDoc,
  def: FilterDef,
  params: Record<string, number>,
): StrataDoc {
  const at = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
  if (at < 0) return doc;
  const layer = doc.layers[at];
  if (layer.kind !== "pixel" || layer.locked) return doc;

  // 智能对象上的滤镜走「智能滤镜栈」：非破坏，随时能关掉或清掉。
  // 有选区时把选区存成滤镜蒙版 —— 与 PS 的行为一致。
  if (layer.smart) {
    return pushSmartFilter(doc, layer, def, params);
  }

  const src = mustCtx(layer.surface).getImageData(0, 0, layer.surface.width, layer.surface.height);
  const sel = doc.selection
    ? mustCtx(doc.selection).getImageData(0, 0, doc.selection.width, doc.selection.height)
    : null;

  const orig = toBuffer(src);
  const filtered = def.apply(orig, params);
  const merged = blendWithSelection(orig, filtered, sel);

  const next = createSurface(layer.surface.width, layer.surface.height);
  const img = new ImageData(layer.surface.width, layer.surface.height);
  img.data.set(merged.data);
  mustCtx(next).putImageData(img, 0, 0);

  const layers = doc.layers.slice();
  layers[at] = { ...layer, surface: next };
  return { ...doc, layers, dirty: true };
}

/* ------------------------------------------------------------ 异步落盘 */

interface WorkerReply {
  id: number;
  ok: boolean;
  data?: ArrayBuffer;
  width?: number;
  height?: number;
  error?: string;
}

/** 在 Worker 里跑一次滤镜；拿不到 Worker / 超时就返回 null，让调用方回退同步。 */
function runFilterWorker(
  filter: string,
  params: Record<string, number>,
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<RgbaBuffer | null> {
  return new Promise((resolve) => {
    if (typeof Worker === "undefined") {
      resolve(null);
      return;
    }
    let worker: Worker | null = null;
    let settled = false;
    let timer = 0;
    const finish = (out: RgbaBuffer | null): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker?.terminate();
      worker = null;
      resolve(out);
    };
    try {
      worker = new Worker(new URL("../engine/filters/filterWorker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      resolve(null);
      return;
    }
    timer = window.setTimeout(() => finish(null), 20_000);
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const r = e.data;
      if (!r?.ok || !r.data) {
        finish(null);
        return;
      }
      finish({
        data: new Uint8ClampedArray(r.data),
        width: r.width ?? width,
        height: r.height ?? height,
      });
    };
    worker.onerror = () => finish(null);
    // 传的是 getImageData 的副本，transfer 不会动到图层本身。
    worker.postMessage({ id: 1, filter, params, data: data.buffer, width, height }, [
      data.buffer,
    ]);
  });
}

/**
 * 异步版 `applyFilterToLayer`：确认滤镜时在 Worker 里算全分辨率，主线程只做
 * 选区混合与 putImageData。低配机不会因为一次 4K 滤镜把界面钉死，鼠标仍能
 * 动、取消/切窗口也不至于像卡死。
 *
 * Worker 不可用（单测 / 老 WebView）或 20 秒没回音时，自动回退同步版，
 * 行为与以前完全一致。
 */
export async function applyFilterToLayerAsync(
  doc: StrataDoc,
  def: FilterDef,
  params: Record<string, number>,
): Promise<StrataDoc> {
  const at = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
  if (at < 0) return doc;
  const layer = doc.layers[at];
  if (layer.kind !== "pixel" || layer.locked) return doc;
  // 智能滤镜要重放整条栈，逻辑复杂且通常图层不大，仍走同步路径。
  if (layer.smart) return applyFilterToLayer(doc, def, params);

  const src = mustCtx(layer.surface).getImageData(0, 0, layer.surface.width, layer.surface.height);
  const sel = doc.selection
    ? mustCtx(doc.selection).getImageData(0, 0, doc.selection.width, doc.selection.height)
    : null;

  // 有选区时原图还要用于按 alpha 混合，必须留一份；没选区就直接把这份
  // getImageData 的 buffer 转给 Worker，省一次 4K 拷贝。
  const work = sel ? new Uint8ClampedArray(src.data) : src.data;
  const filtered = await runFilterWorker(
    def.id,
    params,
    work,
    layer.surface.width,
    layer.surface.height,
  );
  if (!filtered) return applyFilterToLayer(doc, def, params);

  const orig = sel ? toBuffer(src) : null;
  const merged = orig ? blendWithSelection(orig, filtered, sel) : filtered;

  const next = createSurface(layer.surface.width, layer.surface.height);
  const img = new ImageData(layer.surface.width, layer.surface.height);
  img.data.set(merged.data);
  mustCtx(next).putImageData(img, 0, 0);

  const layers = doc.layers.slice();
  layers[at] = { ...layer, surface: next };
  return { ...doc, layers, dirty: true };
}

/* ------------------------------------------------------------ 智能滤镜 */

/**
 * 往智能对象的滤镜栈里推一个滤镜，并按「原始像素 + 全部启用滤镜」重新渲染。
 *
 * 之所以能非破坏：原始像素存在 layer.smartBase（内存）里，每次重渲染都从它出发，
 * 而不是在上一次的结果上继续叠 —— 所以关掉中间某个滤镜也能干净地回到中间态。
 */
export function pushSmartFilter(
  doc: StrataDoc,
  layer: StrataLayer,
  def: FilterDef,
  params: Record<string, number>,
): StrataDoc {
  const base = layer.smartBase ?? cloneSurface(layer.surface);
  const mask = doc.selection ? cloneSurface(doc.selection) : layer.smartFilterMask ?? null;
  const stack = [...(layer.smartFilters ?? []), { id: def.id, params, enabled: true }];
  const rendered = renderSmartStack(base, stack, mask, layer.smartFilterMaskActive !== false);
  const layers = doc.layers.map((l) =>
    l.id === layer.id
      ? { ...l, smartBase: base, smartFilters: stack, smartFilterMask: mask, surface: rendered }
      : l,
  );
  return { ...doc, layers, dirty: true };
}

/** 按滤镜栈重新渲染一块基准像素（导出给撤销/菜单操作用）。
 *  每个滤镜先画到临时画布，再按它的混合选项（blend/opacity）合成回来 ——
 *  等价 PS 的「渐隐」；缺省 normal/100 时直写，避免无谓的中间画布。 */
function renderSmartStack(
  base: HTMLCanvasElement,
  stack: { id: string; params: Record<string, number>; enabled: boolean; blend?: BlendId; opacity?: number }[],
  mask: HTMLCanvasElement | null,
  maskActive: boolean,
): HTMLCanvasElement {
  const out = cloneSurface(base);
  for (const item of stack) {
    if (!item.enabled) continue;
    const def = filterDef(item.id);
    if (!def) continue;
    const img = mustCtx(out).getImageData(0, 0, out.width, out.height);
    const filtered = def.apply(toBuffer(img), item.params);
    const mc = mustCtx(out);
    const applyTo = (buf: RgbaBuffer) => {
      const blend = (item.blend ?? "normal") as BlendId;
      const opacity = item.opacity ?? 1;
      if (blend === "normal" && opacity >= 1) {
        mc.putImageData(new ImageData(new Uint8ClampedArray(buf.data), out.width, out.height), 0, 0);
        return;
      }
      // 渐隐式合成：滤镜结果画在临时画布上，再按混合模式/不透明度合回
      const tmp = createSurface(out.width, out.height);
      mustCtx(tmp).putImageData(new ImageData(new Uint8ClampedArray(buf.data), out.width, out.height), 0, 0);
      if (isSoft(blend)) {
        blendInto(mc, tmp, opacity, blend);
      } else {
        mc.save();
        mc.globalAlpha = opacity;
        mc.globalCompositeOperation = blendOp(blend);
        mc.drawImage(tmp, 0, 0);
        mc.restore();
      }
    };
    if (mask && maskActive && mask.width === out.width && mask.height === out.height) {
      const m = mustCtx(mask).getImageData(0, 0, mask.width, mask.height);
      applyTo(blendWithSelection(toBuffer(img), filtered, m));
    } else {
      applyTo(filtered);
    }
  }
  return out;
}

/** 清空智能滤镜：回到原始像素。 */
export function clearSmartFilters(doc: StrataDoc): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  if (!cur?.smartFilters?.length) return doc;
  const surface = cur.smartBase ? cloneSurface(cur.smartBase) : cur.surface;
  const layers = doc.layers.map((l) =>
    l.id === cur.id
      ? { ...l, smartFilters: undefined, smartFilterMask: null, surface }
      : l,
  );
  return { ...doc, layers, dirty: true };
}

/** 停用/启用所有智能滤镜。 */
export function toggleSmartFilters(doc: StrataDoc): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  if (!cur?.smartFilters?.length) return doc;
  const anyOn = cur.smartFilters.some((f) => f.enabled);
  const stack = cur.smartFilters.map((f) => ({ ...f, enabled: !anyOn }));
  const base = cur.smartBase ?? cloneSurface(cur.surface);
  const rendered = renderSmartStack(base, stack, cur.smartFilterMask ?? null, cur.smartFilterMaskActive !== false);
  const layers = doc.layers.map((l) =>
    l.id === cur.id ? { ...l, smartFilters: stack, smartBase: base, surface: rendered } : l,
  );
  return { ...doc, layers, dirty: true };
}

/** 删除智能滤镜蒙版。 */
export function deleteFilterMask(doc: StrataDoc): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  if (!cur?.smartFilterMask) return doc;
  const base = cur.smartBase ?? cloneSurface(cur.surface);
  const rendered = renderSmartStack(base, cur.smartFilters ?? [], null, false);
  const layers = doc.layers.map((l) =>
    l.id === cur.id ? { ...l, smartFilterMask: null, surface: rendered } : l,
  );
  return { ...doc, layers, dirty: true };
}

/** 停用/启用智能滤镜蒙版。 */
export function toggleFilterMask(doc: StrataDoc): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  if (!cur?.smartFilterMask) return doc;
  const on = !(cur.smartFilterMaskActive !== false);
  const base = cur.smartBase ?? cloneSurface(cur.surface);
  const rendered = renderSmartStack(base, cur.smartFilters ?? [], cur.smartFilterMask, on);
  const layers = doc.layers.map((l) =>
    l.id === cur.id ? { ...l, smartFilterMaskActive: on, surface: rendered } : l,
  );
  return { ...doc, layers, dirty: true };
}

/* ------------------------------------------------- 滤镜的混合选项 / 重排 / 复制 */

const rerenderLayer = (doc: StrataDoc, id: string, patch: Partial<StrataLayer>): StrataDoc => {
  const cur = doc.layers.find((l) => l.id === id);
  if (!cur) return doc;
  const base = cur.smartBase ?? cloneSurface(cur.surface);
  const rendered = renderSmartStack(base, cur.smartFilters ?? [], cur.smartFilterMask ?? null, cur.smartFilterMaskActive !== false);
  const layers = doc.layers.map((l) => (l.id === id ? { ...l, ...patch, smartBase: base, surface: rendered } : l));
  return { ...doc, layers, dirty: true };
};

/** 编辑单个智能滤镜的混合选项（双击「编辑混合选项」图标）：模式 / 不透明度 / 开关。 */
export function setSmartFilterOptions(
  doc: StrataDoc,
  index: number,
  opts: { blend?: BlendId; opacity?: number; enabled?: boolean },
): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  const stack = cur?.smartFilters;
  if (!cur || !stack || index < 0 || index >= stack.length) return doc;
  const next = stack.map((f, i) => (i === index ? { ...f, ...opts } : f));
  return rerenderLayer(doc, cur.id, { smartFilters: next });
}

/** 重排智能滤镜（PS 按从下到上的顺序施加：数组尾部最先作用在 base 上，
 *  面板里把滤镜往下拖 = 数组往前挪）。from/to 都是栈内下标。 */
export function reorderSmartFilter(doc: StrataDoc, from: number, to: number): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  const stack = cur?.smartFilters;
  if (!cur || !stack || from === to) return doc;
  if (from < 0 || from >= stack.length || to < 0 || to >= stack.length) return doc;
  const next = stack.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return rerenderLayer(doc, cur.id, { smartFilters: next });
}

/** 复制单个智能滤镜（Alt 拖的菜单等价物），副本插在原滤镜后面。 */
export function duplicateSmartFilter(doc: StrataDoc, index: number): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  const stack = cur?.smartFilters;
  if (!cur || !stack || index < 0 || index >= stack.length) return doc;
  const next = stack.slice();
  next.splice(index + 1, 0, { ...next[index] });
  return rerenderLayer(doc, cur.id, { smartFilters: next });
}

/** 删除单个智能滤镜（拖到删除图标的菜单等价物）。 */
export function deleteSmartFilter(doc: StrataDoc, index: number): StrataDoc {
  const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
  const stack = cur?.smartFilters;
  if (!cur || !stack || index < 0 || index >= stack.length) return doc;
  const next = stack.filter((_, i) => i !== index);
  return rerenderLayer(doc, cur.id, { smartFilters: next });
}
