/**
 * 「选择并遮住」的输出设置。
 *
 * PS 这一步不是只把选区留在文档里：可以输出到图层蒙版，或者连像素带蒙版
 * 新建一层。这里复用已有的 addMaskFromSelection / insertAboveActive，保证
 * 输出后的图层仍走同一套合成、蒙版笔与 Alpha Lock 管线。
 */
import type { StrataDoc } from "./document";
import { activeLayer } from "./document";
import { addMaskFromSelection, insertAboveActive, replaceLayerSurface } from "./layerOps";
import { createLayer } from "./layer";
import { cloneSurface, mustCtx } from "../engine/surface";
import type { SelectionMask } from "./selection";

export type RefineOutputMode =
  | "selection"
  | "layerMask"
  | "newLayer"
  | "newLayerWithMask";

/** 新建未裁像素的图层副本：真正的抠图蒙版交给下一步 addMaskFromSelection。 */
export function createLayerForRefine(doc: StrataDoc): HTMLCanvasElement | null {
  const cur = activeLayer(doc);
  if (!cur || cur.kind !== "pixel" || cur.locked) return null;
  const surface = createLayer(doc.width, doc.height, `${cur.name} 抠图`).surface;
  mustCtx(surface).drawImage(cur.surface, 0, 0);
  return surface;
}

/**
 * 净化颜色（PS「选择并遮住」输出设置里的勾选项，教程称之为去白边核心）。
 *
 * 抠图后边缘半透明像素往往带着背景色（色溢 / 白边）：把选区边缘
 * （alpha 处于开区间）的像素颜色向「纯选区内部」的邻域平均色靠拢，
 * alpha 保持不变 —— 颜色被拉回主体，过渡仍在。strength 是 0–100 的混合比例。
 *
 * 纯像素函数：返回新 surface（clone 后改写），绝不就地改输入。
 */
export function decontaminateEdges(
  surface: HTMLCanvasElement,
  selection: SelectionMask,
  strength: number,
): HTMLCanvasElement {
  const s = Math.max(0, Math.min(1, (Number.isFinite(strength) ? strength : 0) / 100));
  const w = surface.width;
  const h = surface.height;
  // 从输入读像素、处理后写进 clone：不依赖 drawImage 的拷贝语义
  // （替身画布的 drawImage 只记录调用不搬像素）。
  const srcData = mustCtx(surface).getImageData(0, 0, w, h);
  const out = cloneSurface(surface);
  if (s <= 0) {
    mustCtx(out).putImageData(srcData, 0, 0);
    return out;
  }
  const mctx = mustCtx(selection);
  const mimg = mctx.getImageData(0, 0, w, h);
  const sc = mustCtx(out);
  const d = srcData.data;
  const md = mimg.data;
  const R = 2; // 内部色采样窗口半径（像素）
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const ma = md[i + 3];
      if (ma === 0 || ma >= 255) continue; // 只处理边缘半透明像素
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let n = 0;
      for (let dy = -R; dy <= R; dy += 1) {
        const ty = y + dy;
        if (ty < 0 || ty >= h) continue;
        for (let dx = -R; dx <= R; dx += 1) {
          const tx = x + dx;
          if (tx < 0 || tx >= w) continue;
          const ti = (ty * w + tx) * 4;
          if (md[ti + 3] < 250) continue; // 只信「纯内部」像素的颜色
          rSum += d[ti];
          gSum += d[ti + 1];
          bSum += d[ti + 2];
          n += 1;
        }
      }
      if (n === 0) continue;
      d[i] = Math.round(d[i] * (1 - s) + (rSum / n) * s);
      d[i + 1] = Math.round(d[i + 1] * (1 - s) + (gSum / n) * s);
      d[i + 2] = Math.round(d[i + 2] * (1 - s) + (bSum / n) * s);
    }
  }
  sc.putImageData(srcData, 0, 0);
  return out;
}

export function applyRefineOutput(
  doc: StrataDoc,
  mode: RefineOutputMode,
  selection: SelectionMask | null,
  decontaminate = 0,
): StrataDoc {
  if (!selection) return doc;
  const withSelection: StrataDoc = { ...doc, selection, dirty: true };
  if (mode === "selection") return withSelection;
  if (mode === "layerMask") {
    // 净化颜色：当前层像素边缘向主体色靠拢（PS 勾选后输出即改像素）
    const cur = activeLayer(withSelection);
    if (decontaminate > 0 && cur?.kind === "pixel" && !cur.locked) {
      const cleaned = decontaminateEdges(cur.surface, selection, decontaminate);
      return addMaskFromSelection(
        replaceLayerSurface(withSelection, cur.id, cleaned),
      );
    }
    return addMaskFromSelection(withSelection);
  }

  const surface = createLayerForRefine(withSelection);
  if (!surface) return withSelection;
  const cleaned = decontaminate > 0 ? decontaminateEdges(surface, selection, decontaminate) : surface;
  const layer = createLayer(doc.width, doc.height, `${activeLayer(withSelection)?.name ?? "图层"} 抠图`);
  mustCtx(layer.surface).drawImage(cleaned, 0, 0);
  const inserted = insertAboveActive(withSelection, layer);
  if (mode === "newLayer") {
    // 纯像素副本：不带蒙版，直接把选区外抠掉（PS「新建图层」档）
    const layers = inserted.layers.map((l) => {
      if (l.id !== layer.id || l.kind !== "pixel") return l;
      const cut = cloneSurface(l.surface);
      const cc = mustCtx(cut);
      cc.globalCompositeOperation = "destination-in";
      cc.drawImage(selection, 0, 0);
      cc.globalCompositeOperation = "source-over";
      return { ...l, surface: cut };
    });
    return { ...inserted, layers, dirty: true };
  }
  return addMaskFromSelection(inserted);
}
