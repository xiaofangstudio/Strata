/**
 * 智能对象实例同步内核。
 *
 * PS 的智能对象是「一份源 + 多个实例」：双击任一实例的缩略图进源窗口改内容，
 * 保存后所有实例一起变。这里用 smartInstanceId 把实例关联起来：
 *   - 转换 / 置入时生成实例 id
 *   - 复制图层时保留 id（等于新建实例）
 *   - 改源内容时按 id 广播到所有实例，并按各自尺寸/位置重绘 surface
 *
 * 源的像素存 data URL（smart），surface 是它在文档里的呈现；两者必须一起换，
 * 不能只换一个 —— 这是「画布缓存铁律」在智能对象上的具体体现。
 */

import type { StrataDoc } from "./document";
import type { StrataLayer } from "./layer";
import { createSurface, mustCtx } from "../engine/surface";

let seq = 0;
/** 进程内唯一实例 id。 */
export function newSmartInstanceId(): string {
  seq += 1;
  return `so-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/** 该文档里与给定实例同 id 的所有图层（含自己）。 */
export function instancesOf(doc: StrataDoc, instanceId: string): StrataLayer[] {
  return doc.layers.filter((l) => l.kind === "pixel" && l.smartInstanceId === instanceId);
}

/** 把一层转成智能对象；已有 id 则复用（等于给同一源加实例）。 */
export function ensureSmartInstance(doc: StrataDoc, layerId: string, instanceId?: string): StrataDoc {
  const l = doc.layers.find((x) => x.id === layerId);
  if (!l || l.kind !== "pixel" || l.locked) return doc;
  if (l.smartInstanceId && !instanceId) return doc;
  const id = instanceId ?? newSmartInstanceId();
  const dataUrl = (() => {
    try {
      return l.surface.toDataURL("image/png");
    } catch {
      // 测试替身 / 无 canvas 环境没有 toDataURL：源内容会在真正编辑时写入，
      // 实例 id 才是同步的关键，不能因为取不到 data URL 就拒绝转换。
      return "data:,";
    }
  })();
  return {
    ...doc,
    layers: doc.layers.map((x) =>
      x.id === layerId
        ? {
            ...x,
            smart: x.smart ?? dataUrl,
            smartInstanceId: id,
            name: x.name.includes("智能对象") ? x.name : `${x.name}（智能对象）`,
          }
        : x,
    ),
    dirty: true,
  };
}

/**
 * 改源内容并同步所有实例。
 *
 * source 是解码后的源画布，dataUrl 是它对应的 PNG data URL。
 * 每个实例的 surface 按自己的尺寸重绘（源小则居中，源大则等比缩到画布），
 * 这样「同一源在两张不同尺寸文档里」也能正确显示。
 */
export function updateSmartSource(
  doc: StrataDoc,
  instanceId: string,
  source: HTMLCanvasElement,
  dataUrl: string,
): StrataDoc {
  const targets = instancesOf(doc, instanceId);
  if (!targets.length) return doc;
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (!targets.some((t) => t.id === l.id)) return l;
      const surface = renderSmartInto(source, doc.width, doc.height);
      return {
        ...l,
        smart: dataUrl,
        surface,
        smartBase: undefined, // 智能滤镜基准失效，下次应用滤镜从新源重算
        smartFilters: l.smartFilters,
      };
    }),
    dirty: true,
  };
}

/** 把源画布等比缩放居中画到目标文档尺寸的画布上。 */
export function renderSmartInto(
  source: HTMLCanvasElement,
  width: number,
  height: number,
): HTMLCanvasElement {
  const surface = createSurface(width, height);
  const ctx = mustCtx(surface);
  const iw = source.width || width;
  const ih = source.height || height;
  const k = Math.min(1, Math.min(width / iw, height / ih));
  const w = Math.max(1, Math.round(iw * k));
  const h = Math.max(1, Math.round(ih * k));
  ctx.drawImage(source, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
  return surface;
}

/** 从 data URL 还原源画布（同步源编辑窗口用）。 */
export function smartSourceCanvas(layer: StrataLayer): HTMLCanvasElement | null {
  if (!layer.smart) return null;
  const cv = createSurface(1, 1);
  // 同步路径：用当前呈现画布作为源（视觉一致，编辑窗口里像素仍可改）。
  // data URL 只作为落盘/同步广播的载体，不在这里做异步解码。
  try {
    cv.width = layer.surface.width;
    cv.height = layer.surface.height;
    mustCtx(cv).drawImage(layer.surface, 0, 0);
    return cv;
  } catch {
    return null;
  }
}

/** 智能对象是否属于同一源（UI 里判断「这份改动会同步几层」）。 */
export function sameSmartSource(a: StrataLayer, b: StrataLayer): boolean {
  return Boolean(a.smartInstanceId && a.smartInstanceId === b.smartInstanceId);
}
