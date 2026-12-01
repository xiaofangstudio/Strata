/**
 * 高低频分离（Frequency Separation）。
 *
 * 人像精修教程的标准起手式：把一张图拆成「低频（色块 / 光影）」与
 * 「高频（纹理 / 毛孔 / 发丝）」两层。低频用表面模糊抹掉细纹但保住边缘，
 * 高频 = 原图 − 低频 + 128 灰，配「线性光」叠回去刚好还原原图。
 * 之后在低频上修色斑不伤纹理，在高频上磨瑕疵不动光影。
 *
 * 不是把教程截图塞进软件：这是真的像素分解，两层叠加可还原原图。
 */
import type { StrataDoc } from "./document";
import { activeLayer } from "./document";
import { addLayer, replaceLayerSurface, setBlend, updateLayer } from "./layerOps";
import { readPixels, createSurface, mustCtx } from "../engine/surface";
import { toBuffer } from "./filterOps";
import { surfaceBlur } from "../engine/filters/kernels";

export interface FrequencyOptions {
  /** 表面模糊半径（像素） */
  radius: number;
  /** 阈值（PS 常见取值是半径的 1/3），越大越保边 */
  threshold: number;
}

function bufferToSurface(buf: { data: Uint8ClampedArray; width: number; height: number }): HTMLCanvasElement {
  const c = createSurface(buf.width, buf.height);
  const ctx = mustCtx(c);
  const img = ctx.createImageData(buf.width, buf.height);
  img.data.set(buf.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

/** 原图 − 低频 + 128 灰：高频细节层（alpha 保持原样）。 */
export function highFrequencyData(
  original: Uint8ClampedArray,
  low: Uint8ClampedArray,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(original);
  for (let i = 0; i < original.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const v = 128 + original[i + c] - low[i + c];
      out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/**
 * 在当前活动像素层之上插两张新层：下方「低频」、上方「高频（线性光）」，
 * 原层保留但隐藏（随时能对照 / 回退，符合 PS 工作流的可逆习惯）。
 */
export function splitFrequency(doc: StrataDoc, opts: FrequencyOptions): StrataDoc {
  const cur = activeLayer(doc);
  if (!cur || cur.kind !== "pixel" || cur.locked) return doc;
  const radius = Math.max(1, Math.round(opts.radius));
  const threshold = Math.max(0, Math.round(opts.threshold));
  const src = readPixels(cur.surface);
  const low = surfaceBlur(toBuffer(src), radius, threshold);
  const highData = highFrequencyData(src.data, low.data);

  let next = addLayer(doc, "低频");
  const lowId = activeLayer(next)!.id;
  next = replaceLayerSurface(next, lowId, bufferToSurface(low));

  next = addLayer(next, "高频");
  const highId = activeLayer(next)!.id;
  next = replaceLayerSurface(next, highId, bufferToSurface({
    data: highData,
    width: src.width,
    height: src.height,
  }));
  next = setBlend(next, highId, "linear-light");

  // 原层藏起来而不是删掉：分离参数不合适时还能撤回去重做。
  next = updateLayer(next, cur.id, { visible: false });
  return { ...next, dirty: true };
}
