/**
 * Content-Aware Fill 工作区的计划 → 预览 → 落库薄壳。
 *
 * 工作区里的三张平面在这里收口：选区是洞，用户笔刷 + 自动窗口是取样区，两者取交后
 * 作为 `sample` 传给 `completeInpaint`。预览走代理分辨率（最长边默认 640，与
 * PhotoCraft 的 PROXY_SIDE 思路一致），确定时用同一份取样平面在全分辨率重算一次，
 * 所以「窗口里看到什么、落库就是什么」，不存在只改预览不改像素的假按钮。
 */
import {
  downsampleMasks,
  maskBounds,
  samplingWindow,
  windowSamplingMask,
  restrictSampling,
  type PixelRect,
} from "../core/contentAwareSampling";
import { activeLayer, type StrataDoc } from "../core/document";
import { createLayer } from "../core/layer";
import { selectionBounds } from "../core/selection";
import { completeInpaint } from "./algos/inpaintComplete";
import { createRaster, type Raster } from "./raster";
import { cloneSurface, createSurface, mustCtx } from "./surface";

/** PS「内容识别填充」右侧面板的四组参数口径。 */
export type CafColorAdapt = "none" | "default" | "high" | "veryHigh";
export type CafRotationAdapt = "none" | "low" | "medium" | "high" | "full";
export type CafSampleMode = "auto" | "rect" | "custom";
export type CafOutput = "newLayer" | "currentLayer" | "duplicateLayer";

export interface CafParams {
  seed: number;
  patch: number;
  iterations: number;
  search: number;
  /** 自动取样窗口在洞外扩的像素数。 */
  padding: number;
  /** 填充设置：颜色 / 旋转 / 缩放 / 镜像适应 —— 全部真进 PatchMatch 内核。 */
  colorAdapt: CafColorAdapt;
  rotationAdapt: CafRotationAdapt;
  scaleAdapt: boolean;
  mirrorAdapt: boolean;
  /** 取样区域选项与「对所有图层取样」。 */
  sampleMode: CafSampleMode;
  sampleAllLayers: boolean;
  /** 输出设置。 */
  outputTo: CafOutput;
  /** 取样区域叠加：显示 / 不透明度 / 表示哪一类区域。 */
  overlayShow: boolean;
  overlayOpacity: number;
  overlayIndicates: "sampling" | "excluded";
}

export const DEFAULT_CAF_PARAMS: CafParams = {
  seed: 7,
  patch: 3,
  iterations: 4,
  search: 64,
  padding: 24,
  colorAdapt: "default",
  rotationAdapt: "none",
  scaleAdapt: false,
  mirrorAdapt: false,
  sampleMode: "auto",
  sampleAllLayers: false,
  outputTo: "newLayer",
  overlayShow: true,
  overlayOpacity: 59,
  overlayIndicates: "sampling",
};

/** 颜色适应档 → gain/bias 允许幅度（1 = PS「默认值」的旧行为）。 */
const ADAPT_STRENGTH: Record<CafColorAdapt, number> = {
  none: 0,
  default: 1,
  high: 1.7,
  veryHigh: 2.5,
};

/**
 * 旋转/缩放/镜像档 → PatchMatch 的候选变换 id 列表。
 * 1/2/3 = 90/180/270 度，4 = 水平镜像，5/6 = 放大/缩小取样。
 * 高档重复同一变换即多轮尝试，和 PS 的「低/中/高/完全」强度语义一致。
 */
export function cafTransforms(p: CafParams): number[] {
  const out: number[] = [];
  const rounds = p.rotationAdapt === "low" ? 1
    : p.rotationAdapt === "medium" ? 2
    : p.rotationAdapt === "high" ? 3
    : p.rotationAdapt === "full" ? 4 : 0;
  for (let r = 0; r < rounds; r += 1) {
    if (r === 0 && p.rotationAdapt === "low") out.push(2);
    else out.push(1, 2, 3);
  }
  if (p.mirrorAdapt) out.push(4);
  if (p.scaleAdapt) out.push(5, 6);
  return out;
}

export interface CafPlan {
  layerId: string;
  x0: number;
  y0: number;
  rw: number;
  rh: number;
  /** rw / 文档宽；1 表示全分辨率。 */
  scale: number;
  src: Raster;
  hole: Uint8Array;
  sample: Uint8Array;
}

/** 从选区 alpha 生成全分辨率洞掩码（半透明按 128 等值线判定，和蚂蚁线一致）。 */
export function selectionToHole(doc: StrataDoc): { hole: Uint8Array; box: PixelRect } | null {
  if (!doc.selection) return null;
  const box = selectionBounds(doc.selection);
  if (!box) return null;
  const data = mustCtx(doc.selection).getImageData(0, 0, doc.width, doc.height).data;
  const hole = new Uint8Array(doc.width * doc.height);
  for (let i = 0; i < hole.length; i += 1) if (data[i * 4 + 3] >= 128) hole[i] = 1;
  return { hole, box };
}

/**
 * 自动取样区：洞外接框外扩 padding 形成窗口，扣掉洞本身。
 * 工作区的笔刷在这个基础上 Add / Subtract。
 */
export function autoSamplingMask(
  doc: StrataDoc,
  hole: Uint8Array,
  padding: number,
  mode: CafSampleMode = "auto",
): Uint8Array {
  const empty = () => new Uint8Array(doc.width * doc.height);
  // 自定：完全交给取样笔刷，自动区留空（PS「自定」的真实行为）。
  if (mode === "custom") return empty();
  // 矩形：比自动窗口更大一圈的矩形区域；自动：紧邻洞外 padding。
  const rect = samplingWindow(hole, doc.width, doc.height, mode === "rect" ? padding * 3 : padding);
  if (!rect) return empty();
  return restrictSampling(windowSamplingMask(doc.width, doc.height, rect), hole);
}

function unionRect(a: PixelRect | null, b: PixelRect | null): PixelRect | null {
  if (!a) return b;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function downsampleRaster(src: Raster, nw: number, nh: number): Raster {
  const out = createRaster(nw, nh);
  for (let y = 0; y < nh; y += 1) {
    const sy0 = Math.floor((y * src.height) / nh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * src.height) / nh));
    for (let x = 0; x < nw; x += 1) {
      const sx0 = Math.floor((x * src.width) / nw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * src.width) / nw));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const i = (Math.min(src.height - 1, sy) * src.width + Math.min(src.width - 1, sx)) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          a += src.data[i + 3];
          n += 1;
        }
      }
      const o = (y * nw + x) * 4;
      out.data[o] = r / n;
      out.data[o + 1] = g / n;
      out.data[o + 2] = b / n;
      out.data[o + 3] = a / n;
    }
  }
  return out;
}

/**
 * 建立填充计划。`sample` 是全分辨率取样掩码；maxSide > 0 时生成代理分辨率预览计划。
 * 裁剪窗口取「洞 ∪ 取样区」再留 8px 给补丁边界，不做整图 PatchMatch。
 */
export function planCaf(
  doc: StrataDoc,
  sample: Uint8Array,
  maxSide = 0,
  source?: HTMLCanvasElement | null,
): CafPlan | null {
  const layer = activeLayer(doc);
  if (!layer || layer.kind !== "pixel" || layer.locked) return null;
  const picked = selectionToHole(doc);
  if (!picked) return null;
  const { hole: holeFull } = picked;

  const pad = 8;
  const holeBox = maskBounds(holeFull, doc.width, doc.height);
  const sampleBox = maskBounds(sample, doc.width, doc.height);
  const area = unionRect(holeBox, sampleBox);
  if (!area) return null;
  const x0 = Math.max(0, area.x - pad);
  const y0 = Math.max(0, area.y - pad);
  const x1 = Math.min(doc.width, area.x + area.width + pad);
  const y1 = Math.min(doc.height, area.y + area.height + pad);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw < 4 || rh < 4) return null;

  // 「对所有图层取样」时调用方传入合成画布；否则读活动层本身。
  const full = readRegion(source ?? layer.surface, x0, y0, rw, rh);
  let src: Raster = full;
  let hole: Uint8Array = new Uint8Array(rw * rh);
  let usable: Uint8Array = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y += 1) {
    for (let x = 0; x < rw; x += 1) {
      const srcI = (y + y0) * doc.width + (x + x0);
      const dstI = y * rw + x;
      hole[dstI] = holeFull[srcI];
      usable[dstI] = sample[srcI] && !holeFull[srcI] ? 1 : 0;
    }
  }

  let scale = 1;
  if (maxSide > 0 && Math.max(rw, rh) > maxSide) {
    const k = maxSide / Math.max(rw, rh);
    const nw = Math.max(4, Math.floor(rw * k));
    const nh = Math.max(4, Math.floor(rh * k));
    src = downsampleRaster(full, nw, nh);
    const small = downsampleMasks(hole, usable, rw, rh, nw, nh);
    hole = small.hole;
    usable = small.sample;
    scale = nw / rw;
  }

  return { layerId: layer.id, x0, y0, rw, rh, scale, src, hole, sample: usable };
}

function readRegion(canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number): Raster {
  const data = mustCtx(canvas).getImageData(x, y, w, h).data;
  const out = createRaster(w, h);
  out.data.set(data);
  return out;
}

/** 预览与确定共用同一个内核和同一份取样平面。 */
export function computeCaf(plan: CafPlan, params: CafParams): Raster {
  return completeInpaint(plan.src, plan.hole, {
    seed: params.seed,
    patch: params.patch,
    iterations: params.iterations,
    search: params.search,
    meld: true,
    // 四个填充设置都进内核：颜色适应调 gain/bias，旋转/缩放/镜像进候选匹配。
    adapt: ADAPT_STRENGTH[params.colorAdapt ?? "default"],
    transforms: cafTransforms(params),
    sample: plan.sample,
  });
}

/**
 * 把结果贴回图层。只写洞内像素，洞外逐位不动；整步只进一次历史。
 * outputTo 三档：当前图层原样改、新建图层只放填充结果、复制图层保留原像素再填。
 */
export function applyCaf(
  doc: StrataDoc,
  plan: CafPlan,
  filled: Raster,
  outputTo: CafOutput = "currentLayer",
): StrataDoc {
  const layer = doc.layers.find((l) => l.id === plan.layerId);
  if (!layer || layer.kind !== "pixel" || layer.locked) return doc;
  // 绝不把代理预览写回像素：掩码和结果都是降采样尺寸，写回会错位。
  // 调用方确定时必须用 planCaf(doc, sample) 的全分辨率计划重算一次。
  if (plan.scale !== 1 || filled.width !== plan.rw || filled.height !== plan.rh) return doc;
  const patch = filled;
  /**
   * 只覆盖洞内像素。洞外必须逐位保持原样 —— 若用 createImageData 整块 put 回去，
   * 洞外会被写成透明，等于把选区外的画面擦掉（复制图层档尤其明显）。
   */
  const writeHoles = (target: HTMLCanvasElement, keepOutside: boolean): void => {
    const c = mustCtx(target);
    const img = keepOutside
      ? c.getImageData(plan.x0, plan.y0, plan.rw, plan.rh)
      : c.createImageData(plan.rw, plan.rh);
    for (let i = 0; i < plan.hole.length; i += 1) {
      if (!plan.hole[i]) continue;
      const o = i * 4;
      img.data[o] = patch.data[o];
      img.data[o + 1] = patch.data[o + 1];
      img.data[o + 2] = patch.data[o + 2];
      img.data[o + 3] = patch.data[o + 3];
    }
    c.putImageData(img, plan.x0, plan.y0);
  };

  const next = cloneSurface(layer.surface);
  if (outputTo === "currentLayer") {
    writeHoles(next, true);
    return {
      ...doc,
      layers: doc.layers.map((l) => (l.id === layer.id ? { ...l, surface: next } : l)),
      dirty: true,
    };
  }

  // 输出为新层：原层一寸不动，填充结果落到它上方的新像素层。
  const outSurface = createSurface(doc.width, doc.height);
  const keepOutside = outputTo === "duplicateLayer";
  if (keepOutside) mustCtx(outSurface).drawImage(layer.surface, 0, 0);
  writeHoles(outSurface, keepOutside);
  const created = createLayer(doc.width, doc.height, `${layer.name} · 内容识别填充`);
  const newLayer = { ...created, surface: outSurface };
  const layers = [...doc.layers];
  const index = layers.findIndex((l) => l.id === layer.id);
  layers.splice(index + 1, 0, newLayer);
  return { ...doc, layers, activeLayerId: newLayer.id, dirty: true };
}

/** 把 Raster 画成画布，供窗口内的结果预览使用。 */
export function cafPreviewCanvas(filled: Raster): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = filled.width;
  canvas.height = filled.height;
  mustCtx(canvas).putImageData(new ImageData(new Uint8ClampedArray(filled.data), filled.width, filled.height), 0, 0);
  return canvas;
}
