/**
 * 「选择并遮住」的输出设置。
 *
 * PS 这一步不是只把选区留在文档里：可以输出到图层蒙版，或者连像素带蒙版
 * 新建一层。这里复用已有的 addMaskFromSelection / insertAboveActive，保证
 * 输出后的图层仍走同一套合成、蒙版笔与 Alpha Lock 管线。
 */
import type { StrataDoc } from "./document";
import { activeLayer } from "./document";
import { addMaskFromSelection, insertAboveActive } from "./layerOps";
import { createLayer } from "./layer";
import { mustCtx } from "../engine/surface";
import type { SelectionMask } from "./selection";

export type RefineOutputMode = "selection" | "layerMask" | "newLayerWithMask";

/** 新建未裁像素的图层副本：真正的抠图蒙版交给下一步 addMaskFromSelection。 */
export function createLayerForRefine(doc: StrataDoc): HTMLCanvasElement | null {
  const cur = activeLayer(doc);
  if (!cur || cur.kind !== "pixel" || cur.locked) return null;
  const surface = createLayer(doc.width, doc.height, `${cur.name} 抠图`).surface;
  mustCtx(surface).drawImage(cur.surface, 0, 0);
  return surface;
}

export function applyRefineOutput(
  doc: StrataDoc,
  mode: RefineOutputMode,
  selection: SelectionMask | null,
): StrataDoc {
  if (!selection) return doc;
  const withSelection: StrataDoc = { ...doc, selection, dirty: true };
  if (mode === "selection") return withSelection;
  if (mode === "layerMask") return addMaskFromSelection(withSelection);

  const surface = createLayerForRefine(withSelection);
  if (!surface) return withSelection;
  const layer = createLayer(doc.width, doc.height, `${activeLayer(withSelection)?.name ?? "图层"} 抠图`);
  mustCtx(layer.surface).drawImage(surface, 0, 0);
  return addMaskFromSelection(insertAboveActive(withSelection, layer));
}
