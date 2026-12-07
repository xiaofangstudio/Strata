/**
 * 图层样式与剪贴蒙版的渲染。
 *
 * 与调整图层一样，这里也走 Canvas2D 的真实能力，不画假效果：
 *   投影 / 外发光 —— 用图层轮廓填色、模糊、偏移后压在图层像素之下；
 *   内阴影 / 内发光 —— 用「轮廓之外」反向填色、模糊、偏移后裁进轮廓内；
 *   颜色叠加 —— 直接用轮廓填一块纯色；
 *   描边 —— 交给一条 SVG 滤镜（高斯模糊 + alpha 阈值 = 膨胀/腐蚀），
 *            这样一次绘制就能得到干净的硬边描边，不必把整幅画布刷几十遍。
 *
 * 渲染顺序对齐 PS：投影、外发光在下；图层像素居中；内阴影、内发光、
 * 颜色叠加、描边在上。
 */
import { blendOp, isSoftBlend, type BlendId, type LayerStyle, type StrataLayer } from "../core/layer";
import { filterChannelData, normalizeChannelMask } from "../core/channelMask";
import { applyContour, applyNoise } from "./contour";
import { blendIfActive, blendIfWeight, luma01 } from "./blendIf";
import { createSurface, mustCtx } from "./surface";
import { svgFilter } from "./filters";
import { blendInto } from "./blend";
import { patternTileFor } from "./patternTiles";
import {
  DEFAULT_STYLE_GRADIENT,
  gradientNoiseAt,
  gradientShapeT,
  normalizeStyleStops,
  sampleStyleGradient,
  styleStopCss,
  styleGradientEnds,
} from "../core/styleGradient";
import { normalizeVectorMask, vectorMaskActive } from "../core/vectorMask";
import { rasterizeVectorMask } from "./vectorMask";

/**
 * 图案亮度 → alpha 蒙版：图案越亮 alpha 越高。
 * 浮雕纹理子项用它调制高光/阴影剖面，得到随图案起伏的浮雕感。
 */
/** 纹理亮度 → 浮雕剖面 alpha（深度 / 反相的真值口径，可单测）。 */
export function textureAlpha(luma: number, depth = 100, invert = false): number {
  const l = Math.max(0, Math.min(1, Number.isFinite(luma) ? luma : 0));
  const v = invert ? 1 - l : l;
  const strength = Math.max(0, Math.min(10, Number.isFinite(depth) ? depth / 100 : 1));
  return Math.round(Math.min(1, v * strength) * 255);
}

function textureLumaMask(
  tile: HTMLCanvasElement,
  w: number,
  h: number,
  scale = 100,
  invert = false,
  depth = 100,
): HTMLCanvasElement {
  const mask = createSurface(Math.max(1, w), Math.max(1, h));
  const mc = mustCtx(mask);
  // 纹理缩放：先按百分比把图案块放大/缩小，再平铺（真改纹理密度）
  const k = Math.max(0.1, Math.min(10, scale / 100));
  const scaled = createSurface(
    Math.max(1, Math.round(tile.width * k)),
    Math.max(1, Math.round(tile.height * k)),
  );
  mustCtx(scaled).drawImage(tile, 0, 0, scaled.width, scaled.height);
  const pat = mc.createPattern(scaled, "repeat");
  mc.fillStyle = pat ?? "#808080";
  mc.fillRect(0, 0, w, h);
  const img = mc.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    // Rec.601 亮度，只留灰度当 alpha；反相把亮暗对调
    const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    d[i] = 255;
    d[i + 1] = 255;
    d[i + 2] = 255;
    d[i + 3] = textureAlpha(l, depth, invert);
  }
  mc.putImageData(img, 0, 0);
  return mask;
}

/* ---------------------------------------------------------------- 暂存画布 */

/**
 * 全局复用的暂存画布池。
 *
 * 索引固定分配、互不重叠：合成期间同一时刻只会用到这几张，避免每帧
 * new 出好几张 24MP 的画布。
 */
const pool: (HTMLCanvasElement | null)[] = [];

function slot(index: number, w: number, h: number): HTMLCanvasElement {
  let c = pool[index];
  if (!c) {
    c = document.createElement("canvas");
    pool[index] = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = mustCtx(c);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, c.width, c.height);
  return c;
}

/** 剪贴基底：需要跨多层存活，因此单独留一张，不进池。 */
let clipBuf: HTMLCanvasElement | null = null;
/** RGB 通道开关的临时画布：与池里的槽互不重叠，避免样式绘制时把源图覆盖掉。 */
let channelBuf: HTMLCanvasElement | null = null;

/* ---------------------------------------------------------------- 轮廓 */

/** 按混合选项的通道开关过滤本层像素；未勾选的 R/G/B 直接清零。 */
function channelSurface(layer: StrataLayer): HTMLCanvasElement {
  if (!normalizeChannelMask(layer.channelMask)) return layer.surface;
  let c = channelBuf;
  if (!c) {
    c = document.createElement("canvas");
    channelBuf = c;
  }
  if (c.width !== layer.surface.width) c.width = layer.surface.width;
  if (c.height !== layer.surface.height) c.height = layer.surface.height;
  const ctx = mustCtx(c);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(layer.surface, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  filterChannelData(img.data, layer.channelMask);
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * 把蒙版按 alpha 扣到图层像素上，得到「这一层实际要画的东西」。
 *
 * 蒙版按 alpha 存储，因此一次 destination-in 即可，不必逐像素换算。
 *
 * 像素蒙版与矢量蒙版可同时存在（PS 允许一层两个蒙版），二者取交集。
 */
export function maskedSurface(layer: StrataLayer): HTMLCanvasElement {
  const src = channelSurface(layer);
  const buf = slot(3, src.width, src.height);
  const ctx = mustCtx(buf);
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  if (layer.maskActive && layer.mask) ctx.drawImage(layer.mask, 0, 0);
  const vmMask = rasterizeVectorMask(normalizeVectorMask(layer.vectorMask), buf.width, buf.height);
  if (vmMask) ctx.drawImage(vmMask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  return buf;
}

/** 图层自身的轮廓（含通道开关与两种蒙版，不含样式）。 */
export function layerShape(layer: StrataLayer): HTMLCanvasElement {
  const hasPixel = Boolean(layer.maskActive && layer.mask);
  const hasVector = vectorMaskActive(layer.vectorMask);
  return hasPixel || hasVector ? maskedSurface(layer) : channelSurface(layer);
}

/**
 * 剪贴基底：下方「非剪贴」图层的轮廓。之后的剪贴层都按它的 alpha 裁切。
 */
function baseShape(layer: StrataLayer, w: number, h: number): HTMLCanvasElement {
  let c = clipBuf;
  if (!c) {
    c = document.createElement("canvas");
    clipBuf = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = mustCtx(c);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(channelSurface(layer), 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  if (layer.maskActive && layer.mask) ctx.drawImage(layer.mask, 0, 0);
  const vmMask = rasterizeVectorMask(normalizeVectorMask(layer.vectorMask), w, h);
  if (vmMask) ctx.drawImage(vmMask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  return c;
}

/* ---------------------------------------------------------------- 工具 */

/** 样式角度（PS 习惯：逆时针、y 轴朝上）→ 屏幕位移。 */
function offsetOf(angleDeg: number, distance: number): [number, number] {
  const a = (angleDeg * Math.PI) / 180;
  return [-Math.cos(a) * distance, Math.sin(a) * distance];
}

/** 把 src 的轮廓整体染成 color（保留 alpha）。目标画布会被覆盖。 */
function tint(dst: HTMLCanvasElement, src: HTMLCanvasElement, color: string): void {
  const ctx = mustCtx(dst);
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, dst.width, dst.height);
  ctx.globalCompositeOperation = "source-over";
}

/** 启用中的样式，顺序即渲染顺序。 */
function activeStyles(layer: StrataLayer): LayerStyle[] {
  return (layer.styles ?? []).filter((s) => s.enabled);
}

/* ---------------------------------------------------------------- 描边滤镜 */

/**
 * 描边用的 SVG 滤镜。
 *
 * feGaussianBlur 把轮廓的 alpha 抹成一条斜坡，再用 feComponentTransfer 的
 * 离散型按阈值切一刀：阈值取 0.2 相当于向外膨胀、取 0.8 相当于向内腐蚀，
 * 两者相减就是一圈干净的描边。整条链只在 GPU 上跑一次，比在画布上刷
 * 几十次轮廓便宜得多。
 */
function strokeMarkup(radius: number, color: string, position: number): string {
  const sigma = Math.max(0.5, radius * 1.19).toFixed(2);
  const blur = `<feGaussianBlur in="SourceAlpha" stdDeviation="${sigma}" result="bl"/>`;
  const dilate =
    '<feComponentTransfer in="bl" result="dil">' +
    '<feFuncA type="discrete" tableValues="0 1 1 1 1"/></feComponentTransfer>';
  const erode =
    '<feComponentTransfer in="bl" result="ero">' +
    '<feFuncA type="discrete" tableValues="0 0 0 0 1"/></feComponentTransfer>';
  let ring: string;
  if (position === 0) {
    ring = `${blur}${dilate}<feComposite in="dil" in2="SourceAlpha" operator="out" result="ring"/>`;
  } else if (position === 1) {
    ring = `${blur}${erode}<feComposite in="SourceAlpha" in2="ero" operator="out" result="ring"/>`;
  } else {
    ring = `${blur}${dilate}${erode}<feComposite in="dil" in2="ero" operator="out" result="ring"/>`;
  }
  return (
    ring +
    `<feFlood flood-color="${color}" result="fc"/>` +
    '<feComposite in="fc" in2="ring" operator="in"/>' +
    '<feGaussianBlur stdDeviation="0.6"/>'
  );
}

/* ---------------------------------------------------------------- 阴影扩展 */

/**
 * 投影 / 内阴影的「扩展」（spread）规格。
 * PS 语义：在模糊之前把阴影蒙版按 spread% 向外膨胀，让阴影更实心。
 * 半径按模糊尺寸（size）缩放：spread=0 不膨胀，spread=100 膨胀到接近模糊半径。
 * 渲染与测试共用同一口径。
 */
export function shadowSpreadSpec(s: LayerStyle): { radius: number; dilate: boolean } {
  const spread = Math.max(0, Math.min(100, Number.isFinite(s.spread) ? s.spread : 0));
  return {
    radius: Math.max(0, (s.size || 0) * (spread / 100)),
    dilate: spread > 0 && (s.size || 0) > 0,
  };
}

/** 阴影蒙版膨胀滤镜：feMorphology 对彩色图逐通道取最大值，向外撑开 radius 像素并保留原色。 */
function shadowSpreadMarkup(radius: number): string {
  const r = Math.max(1, Math.round(radius));
  return `<feMorphology in="SourceGraphic" operator="dilate" radius="${r}"/>`;
}

/* ---------------------------------------------------------------- 单样式 */

/**
 * 把一种样式画到目标画布上。
 *
 * @param eff 图层轮廓（已含蒙版与剪贴）
 * @param above true 表示画在图层像素之上，false 表示画在其下
 */
/** 图层实际不透明范围：用于「与图层对齐」的渐变边界。 */
function alphaBounds(src: HTMLCanvasElement, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const data = mustCtx(src).getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  let found = false;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (data[(y * w + x) * 4 + 3] <= 0) continue;
      found = true;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (!found) return null;
  return { x: x0, y: y0, w: Math.max(1, x1 - x0 + 1), h: Math.max(1, y1 - y0 + 1) };
}

/** 渐变叠加的完整规格（角度 / 缩放 / 反向 / 色标 / 对齐边界），供渲染与测试共用。 */
export function gradientOverlaySpec(
  s: LayerStyle,
  eff: HTMLCanvasElement,
  w: number,
  h: number,
): {
  ends: { x0: number; y0: number; x1: number; y1: number };
  stops: { at: number; css: string }[];
  box: { x: number; y: number; w: number; h: number };
  shape: string;
  angle: number;
  scale: number;
} {
  const stops = normalizeStyleStops(s.gradientStops ?? DEFAULT_STYLE_GRADIENT);
  const ordered = s.gradientReverse ? [...stops].reverse() : stops;
  let box = { x: 0, y: 0, w, h };
  if (s.gradientAlign !== false) {
    const ab = alphaBounds(eff, w, h);
    if (ab) box = ab;
  }
  const ends = styleGradientEnds(s.angle, box.x, box.y, box.w, box.h, s.gradientScale ?? 100);
  return {
    ends,
    stops: ordered.map((st, i) => ({
      at: ordered.length === 1 ? 0 : i / (ordered.length - 1),
      css: styleStopCss(st),
    })),
    box,
    shape: s.gradientShape ?? "linear",
    angle: Number.isFinite(s.angle) ? s.angle : 0,
    scale: Number.isFinite(s.gradientScale) ? s.gradientScale ?? 100 : 100,
  };
}

/**
 * 按渐变样式把多色标画进画布（逐像素采样）。
 * 线性仍走 CanvasGradient 更快，这里处理径向 / 角度 / 对称 / 菱形四种解析形状。
 */
function fillGradientShape(
  dst: HTMLCanvasElement,
  s: LayerStyle,
  eff: HTMLCanvasElement,
  w: number,
  h: number,
): void {
  const c = mustCtx(dst);
  const spec = gradientOverlaySpec(s, eff, w, h);
  const stops = normalizeStyleStops(s.gradientStops ?? DEFAULT_STYLE_GRADIENT);
  const ordered = s.gradientReverse ? [...stops].reverse() : stops;
  const img = c.createImageData(w, h);
  const data = img.data;
  const { x, y, w: bw, h: bh } = spec.box;
  const noisy = (s.gradientType ?? 0) === 1;
  const smooth = s.gradientSmooth ?? 100;
  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      const u = bw > 0 ? (px - x) / bw : 0;
      const v = bh > 0 ? (py - y) / bh : 0;
      let t = gradientShapeT(spec.shape, spec.angle, u, v, spec.scale);
      if (noisy) t = gradientNoiseAt(px, py, t, smooth);
      const [r, g, b, a] = sampleStyleGradient(ordered, t);
      const o = (py * w + px) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
  c.putImageData(img, 0, 0);
  c.globalCompositeOperation = "destination-in";
  c.drawImage(eff, 0, 0);
  c.globalCompositeOperation = "source-over";
}

/** 把多色标渐变填进画布并按轮廓裁切；radial 用于「发光源：边缘/中心」。 */
function fillGradientClipped(
  dst: HTMLCanvasElement,
  s: LayerStyle,
  eff: HTMLCanvasElement,
  w: number,
  h: number,
): void {
  const c = mustCtx(dst);
  const spec = gradientOverlaySpec(s, eff, w, h);
  const stops = s.glowSource === 1 ? [...spec.stops].reverse() : spec.stops;
  const r = Math.max(1, (Math.hypot(w, h) / 2) * Math.max(0.1, (s.gradientScale ?? 100) / 100));
  const grad = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r);
  for (const st of stops) grad.addColorStop(Math.max(0, Math.min(1, st.at)), st.css);
  c.fillStyle = grad;
  c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = "destination-in";
  c.drawImage(eff, 0, 0);
  c.globalCompositeOperation = "source-over";
}

/** 斜面浮雕的完整规格（样式 / 方法 / 深度 / 模糊），渲染与测试共用。 */
export function bevelSpec(s: LayerStyle): {
  style: number;
  method: number;
  depth: number;
  blur: number;
  strength: number;
  /** 光源高度角 0–90（PS「高度」，缺省 30） */
  altitude: number;
  /** 水平偏移系数：cos(高度)，高度越低（光越贴地）偏移越大；带 0.15 下限 */
  offsetScale: number;
} {
  const style = Math.max(0, Math.min(4, Math.round(s.bevelStyle ?? 0)));
  const method = Math.max(0, Math.min(2, Math.round(s.bevelMethod ?? 0)));
  const depth = Math.max(0.5, Math.min(10, (s.bevelDepth ?? 100) / 100));
  const size = Math.max(0, s.size);
  const blur = size * (method === 1 ? 0.35 : method === 2 ? 1.8 : 1) + Math.max(0, s.softness ?? 0);
  const altitude = Math.max(0, Math.min(90, Number.isFinite(s.altitude) ? s.altitude ?? 30 : 30));
  const offsetScale = 0.15 + 0.85 * Math.cos((altitude * Math.PI) / 180);
  return { style, method, depth, blur, strength: Math.min(1, 0.8 * depth), altitude, offsetScale };
}

/**
 * 斜面浮雕的高光 / 阴影独立规格（颜色 + 混合模式 + 不透明度）。
 * 对齐 PS 截图里的两组控件；缺省高光白色 / screen / 100，阴影跟随样式色 / multiply / 100。
 * 渲染与测试共用同一口径。
 */
export function bevelHiShSpec(s: LayerStyle): {
  hiColor: string;
  hiBlend: ReturnType<typeof blendOp>;
  hiAlpha: number;
  shColor: string;
  shBlend: ReturnType<typeof blendOp>;
  shAlpha: number;
} {
  const clamp = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v / 100 : 1));
  return {
    hiColor: s.hiColor || "#ffffff",
    hiBlend: blendOp(s.hiBlend ?? "screen"),
    hiAlpha: clamp(s.hiOpacity ?? 100),
    shColor: s.shColor || s.color,
    shBlend: blendOp(s.shBlend ?? "multiply"),
    shAlpha: clamp(s.shOpacity ?? 100),
  };
}

/** 按浮雕样式决定明暗剖面裁在轮廓内 / 外 / 不裁。ringMask 仅「描边浮雕」(style=4) 传入。 */
function bevelSurface(
  dst: HTMLCanvasElement,
  eff: HTMLCanvasElement,
  color: string,
  style: number,
  w: number,
  h: number,
  ringMask?: HTMLCanvasElement,
): void {
  const c = mustCtx(dst);
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  if (style === 0 || style === 3) {
    c.save();
    c.globalCompositeOperation = "destination-in";
    c.drawImage(eff, 0, 0);
    c.restore();
  } else if (style === 1) {
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.drawImage(eff, 0, 0);
    c.restore();
  } else if (style === 4 && ringMask) {
    // 描边浮雕：明暗剖面只沿描边宽度那圈环带出现
    c.save();
    c.globalCompositeOperation = "destination-in";
    c.drawImage(ringMask, 0, 0);
    c.restore();
  }
  // style === 2 浮雕效果：明暗剖面横跨整幅画布，不裁切
}

/** 描边浮雕的环带蒙版：轮廓膨胀 minus 轮廓腐蚀 = 宽度 s 的一圈环。 */
function bevelRingMask(
  eff: HTMLCanvasElement,
  layerId: string,
  size: number,
  w: number,
  h: number,
): HTMLCanvasElement {
  const mask = slot(6, w, h);
  const mc = mustCtx(mask);
  const radius = Math.max(1, Math.round(size / 2));
  const sig = `bevel-ring|${radius}`;
  // 膨胀环 - 腐蚀环：借 strokeMarkup 的离散阈值，颜色用白
  const markup = strokeMarkup(radius, "#ffffff", 2);
  const url = svgFilter(`bevel-ring-${layerId}`, sig, markup, 0.5);
  mc.clearRect(0, 0, w, h);
  mc.filter = url;
  mc.drawImage(eff, 0, 0);
  mc.filter = "none";
  return mask;
}

function drawStyle(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
  eff: HTMLCanvasElement,
  s: LayerStyle,
  w: number,
  h: number,
): void {
  const alpha = Math.max(0, Math.min(1, s.opacity / 100));
  if (alpha <= 0) return;
  const blend = blendOp(styleBlendOf(layer, s));

  const commit = (src: CanvasRenderingContext2D | HTMLCanvasElement) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = blend;
    ctx.drawImage(src as CanvasImageSource, 0, 0);
    ctx.restore();
  };

  switch (s.id) {
    /* ---- 图层像素之下 ---- */
    case "dropshadow": {
      const buf = slot(1, w, h);
      tint(buf, eff, s.color);
      applyContour(buf, s.contour, s.contourRange ?? 100, s.contourInvert ?? false, s.contour === "user" ? s.contourPts : undefined);
      applyNoise(buf, s.noise);
      if (s.knockout !== false) {
        // 图层挖空投影：本层像素（含半透明）下方不再透出阴影
        const bc = mustCtx(buf);
        bc.save();
        bc.globalCompositeOperation = "destination-out";
        bc.drawImage(eff, 0, 0);
        bc.restore();
      }
      // 扩展（spread）：模糊前先把彩色阴影蒙版向外膨胀
      let drawn: CanvasImageSource = buf;
      const spr = shadowSpreadSpec(s);
      if (spr.dilate) {
        const wide = slot(3, w, h);
        const wc = mustCtx(wide);
        const url = svgFilter(`spr-${layer.id}`, `spread|${spr.radius}`, shadowSpreadMarkup(spr.radius), 0.5);
        wc.filter = url;
        wc.drawImage(buf, 0, 0);
        wc.filter = "none";
        drawn = wide;
      }
      const [dx, dy] = offsetOf(s.angle, s.distance);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blend;
      ctx.filter = s.size > 0 ? `blur(${s.size}px)` : "none";
      ctx.drawImage(drawn, dx, dy);
      ctx.restore();
      break;
    }
    case "outerglow": {
      const buf = slot(1, w, h);
      if (s.gradientSource === 1) fillGradientClipped(buf, s, eff, w, h);
      else tint(buf, eff, s.color);
      applyContour(buf, s.contour, s.contourRange ?? 100, s.contourInvert ?? false, s.contour === "user" ? s.contourPts : undefined);
      applyNoise(buf, s.contourJitter ?? s.noise);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blend;
      const blur = s.size * (s.glowMethod === 1 ? 0.6 : 1);
      ctx.filter = blur > 0 ? `blur(${blur}px)` : "none";
      ctx.drawImage(buf, 0, 0);
      ctx.restore();
      break;
    }

    /* ---- 图层像素之上 ---- */
    case "coloroverlay": {
      const buf = slot(1, w, h);
      tint(buf, eff, s.color);
      commit(buf);
      break;
    }
    case "innershadow":
    case "innerglow": {
      // 轮廓之外的整体填色 → 模糊（内阴影再偏移）→ 裁回轮廓内
      const outside = slot(1, w, h);
      const oc = mustCtx(outside);
      if (s.id === "innerglow" && s.gradientSource === 1) {
        // 渐变内发光：先铺满径向渐变，再挖掉图层内部；「边缘」时色标反向。
        const spec = gradientOverlaySpec(s, eff, w, h);
        const stops = s.glowSource === 1 ? [...spec.stops].reverse() : spec.stops;
        const r = Math.max(1, (Math.hypot(w, h) / 2) * Math.max(0.1, (s.gradientScale ?? 100) / 100));
        const grad = oc.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r);
        for (const st of stops) grad.addColorStop(Math.max(0, Math.min(1, st.at)), st.css);
        oc.fillStyle = grad;
      } else {
        oc.fillStyle = s.color;
      }
      oc.fillRect(0, 0, w, h);
      oc.globalCompositeOperation = "destination-out";
      oc.drawImage(eff, 0, 0);
      oc.globalCompositeOperation = "source-over";

      const out = slot(2, w, h);
      const ouc = mustCtx(out);
      const [dx, dy] = s.id === "innershadow" ? offsetOf(s.angle, s.distance) : [0, 0];
      // 内阴影的「扩展 / 阻塞」：模糊前把轮廓外填色区向外膨胀，裁回轮廓内后阴影更宽
      let source: CanvasImageSource = outside;
      if (s.id === "innershadow") {
        const spr = shadowSpreadSpec(s);
        if (spr.dilate) {
          const wide = slot(3, w, h);
          const wc = mustCtx(wide);
          const url = svgFilter(`spr-${layer.id}`, `spread|${spr.radius}`, shadowSpreadMarkup(spr.radius), 0.5);
          wc.filter = url;
          wc.drawImage(outside, 0, 0);
          wc.filter = "none";
          source = wide;
        }
      }
      const blur = s.size * (s.glowMethod === 1 ? 0.6 : 1);
      ouc.filter = blur > 0 ? `blur(${blur}px)` : "none";
      ouc.drawImage(source, dx, dy);
      ouc.filter = "none";
      applyContour(out, s.contour, s.contourRange ?? 100, s.contourInvert ?? false, s.contour === "user" ? s.contourPts : undefined);
      applyNoise(out, s.contourJitter ?? s.noise);
      ouc.globalCompositeOperation = "destination-in";
      ouc.drawImage(eff, 0, 0);
      ouc.globalCompositeOperation = "source-over";
      commit(out);
      break;
    }
    case "stroke": {
      if (s.size <= 0) break;
      const pos = Math.max(0, Math.min(2, s.position));
      const radius = pos === 2 ? s.size / 2 : s.size;
      const fillType = Math.max(0, Math.min(2, Math.round(s.strokeFill ?? 0)));
      const id = `sfx-${layer.id}`;
      // 渐变 / 图案描边：SVG 滤镜先做白色描边蒙版，再用真实渐变 / 图案填进去
      const markup = strokeMarkup(radius, fillType === 0 ? s.color : "#ffffff", pos);
      const margin = Math.max(0.1, Math.min(0.5, 0.06 + radius / Math.min(w, h)));
      const url = svgFilter(id, `stroke|${radius}|${fillType}|${s.color}|${pos}`, markup, margin);
      const buf = slot(2, w, h);
      const bc = mustCtx(buf);
      if (fillType === 0) {
        bc.filter = url;
        bc.drawImage(eff, 0, 0);
        bc.filter = "none";
      } else {
        const mask = slot(3, w, h);
        const mc = mustCtx(mask);
        mc.filter = url;
        mc.drawImage(eff, 0, 0);
        mc.filter = "none";
        if (fillType === 1) {
          const spec = gradientOverlaySpec(s, eff, w, h);
          const grad = bc.createLinearGradient(spec.ends.x0, spec.ends.y0, spec.ends.x1, spec.ends.y1);
          for (const st of spec.stops) grad.addColorStop(st.at, st.css);
          bc.fillStyle = grad;
        } else {
          bc.fillStyle = bc.createPattern(patternTileFor(s.patternId ?? "builtin:checker", 48), "repeat") ?? s.color;
        }
        bc.fillRect(0, 0, w, h);
        bc.save();
        bc.globalCompositeOperation = "destination-in";
        bc.drawImage(mask, 0, 0);
        bc.restore();
      }
      commit(buf);
      break;
    }
    case "gradientoverlay": {
      // 真·多色标渐变：角度 / 反向 / 缩放 / 与图层对齐 / 样式都要生效，
      // 色标同时带不透明度（PS 渐变编辑器上下两条标尺的等价表达）。
      const buf = slot(1, w, h);
      const shape = s.gradientShape ?? "linear";
      const noisy = (s.gradientType ?? 0) === 1;
      if (shape !== "linear" || noisy) {
        // 径向 / 角度 / 对称 / 菱形，或杂色渐变：按解析式逐像素取色
        fillGradientShape(buf, s, eff, w, h);
      } else {
        const bc = mustCtx(buf);
        const spec = gradientOverlaySpec(s, eff, w, h);
        const g = bc.createLinearGradient(spec.ends.x0, spec.ends.y0, spec.ends.x1, spec.ends.y1);
        for (const stop of spec.stops) g.addColorStop(stop.at, stop.css);
        bc.fillStyle = g;
        bc.fillRect(0, 0, w, h);
        bc.globalCompositeOperation = "destination-in";
        bc.drawImage(eff, 0, 0);
        bc.globalCompositeOperation = "source-over";
      }
      commit(buf);
      break;
    }
    case "patternoverlay": {
      // 真图案预设 / 用户定义图案铺满轮廓；size 是图案显示大小（12px 为原尺寸）
      const buf = slot(1, w, h);
      const bc = mustCtx(buf);
      const tile = patternTileFor(s.patternId, 48);
      const scale = Math.max(0.25, Math.min(6, (s.size || 12) / 12));
      const scaled = createSurface(
        Math.max(1, Math.round(tile.width * scale)),
        Math.max(1, Math.round(tile.height * scale)),
      );
      mustCtx(scaled).drawImage(tile, 0, 0, scaled.width, scaled.height);
      const pattern = bc.createPattern(scaled, "repeat");
      bc.fillStyle = pattern ?? s.color;
      bc.fillRect(0, 0, w, h);
      if (pattern) {
        // 颜色只做轻微染色，不再用纯色盖掉图案本身
        bc.save();
        bc.globalCompositeOperation = "source-atop";
        bc.globalAlpha = 0.22;
        bc.fillStyle = s.color;
        bc.fillRect(0, 0, w, h);
        bc.restore();
      }
      bc.globalCompositeOperation = "destination-in";
      bc.drawImage(eff, 0, 0);
      bc.globalCompositeOperation = "source-over";
      commit(buf);
      break;
    }
    case "bevelemboss": {
      // 高光朝光源、暗部背光，两侧都裁在轮廓内 → 浮雕感
      // 方向子项：下（凹）时高光/阴影对调偏移方向；枕状浮雕再翻一次
      const spec = bevelSpec(s);
      // 高度角控制水平投影长度：光越贴地偏移越大（cos），垂直照射偏移最小
      const [dx, dy] = offsetOf(s.angle, Math.max(1, s.distance) * spec.offsetScale);
      const dir = (s.bevelDir === 1 ? -1 : 1) * (spec.style === 3 ? -1 : 1);
      const hs = bevelHiShSpec(s);
      // 描边浮雕：先算一圈环带蒙版，明暗剖面只落在这圈上
      const ring = spec.style === 4 ? bevelRingMask(eff, layer.id, Math.max(1, s.size), w, h) : undefined;
      const hi = slot(1, w, h);
      bevelSurface(hi, eff, hs.hiColor, spec.style, w, h, ring);
      const sh = slot(2, w, h);
      bevelSurface(sh, eff, hs.shColor, spec.style, w, h, ring);
      // 等高线子项：重映射浮雕明暗剖面（与投影等高线同一套曲线）
      // 光泽等高线单独重映射高光剖面（PS 斜面子项），缺省跟随普通等高线
      const gloss = s.glossContour ?? s.contour;
      applyContour(hi, gloss, s.contourRange ?? 100, s.contourInvert ?? false, gloss === "user" ? s.contourPts : undefined);
      applyContour(sh, s.contour, s.contourRange ?? 100, s.contourInvert ?? false, s.contour === "user" ? s.contourPts : undefined);
      // 纹理子项：用图案亮度调制浮雕剖面 —— 亮处浮雕强、暗处浮雕弱
      if (s.textureId) {
        const tile = patternTileFor(s.textureId, 48);
        const mask = textureLumaMask(tile, w, h, s.textureScale ?? 100, s.textureInvert ?? false, s.textureDepth ?? 100);
        for (const buf of [hi, sh]) {
          const bc = mustCtx(buf);
          bc.save();
          bc.globalCompositeOperation = "destination-in";
          bc.drawImage(mask, 0, 0);
          bc.restore();
        }
      }
      // 方法 / 大小 / 软化统一在 bevelSpec 里换算成一次高斯模糊
      const blur = spec.blur > 0 ? `blur(${spec.blur}px)` : "none";
      ctx.save();
      ctx.globalAlpha = alpha * spec.strength * hs.hiAlpha;
      ctx.globalCompositeOperation = hs.hiBlend;
      ctx.filter = blur;
      ctx.drawImage(hi, dx * dir, dy * dir);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = alpha * spec.strength * hs.shAlpha;
      ctx.globalCompositeOperation = hs.shBlend;
      ctx.filter = blur;
      ctx.drawImage(sh, -dx * dir, -dy * dir);
      ctx.restore();
      break;
    }
    case "satin": {
      // 近似：轮廓外填色 → 按角度偏移模糊 → 裁回轮廓内，形成缎面暗部
      const outside = slot(1, w, h);
      const oc = mustCtx(outside);
      oc.fillStyle = s.color;
      oc.fillRect(0, 0, w, h);
      oc.globalCompositeOperation = "destination-out";
      oc.drawImage(eff, 0, 0);
      oc.globalCompositeOperation = "source-over";

      const out = slot(2, w, h);
      const ouc = mustCtx(out);
      const [dx, dy] = offsetOf(s.angle, s.distance);
      ouc.filter = s.size > 0 ? `blur(${s.size}px)` : "none";
      ouc.drawImage(outside, dx, dy);
      ouc.filter = "none";
      applyContour(out, s.contour, s.contourRange ?? 100, s.contourInvert ?? false, s.contour === "user" ? s.contourPts : undefined);
      applyNoise(out, s.contourJitter ?? s.noise);
      ouc.globalCompositeOperation = "destination-in";
      ouc.drawImage(eff, 0, 0);
      ouc.globalCompositeOperation = "source-over";
      commit(out);
      break;
    }
  }
}

/* ---------------------------------------------------------------- 整层 */

/**
 * 高级混合中「样式用轮廓」的规格（渲染与测试共用）。
 *
 * 对齐 PS 混合选项：
 *  - 透明形状图层开（缺省）：样式只作用在图层不透明区域；
 *    关掉后样式铺满整个图层（含透明区）。
 *  - 图层蒙版隐藏效果开（缺省）：蒙版同时遮像素与样式；
 *    关掉后蒙版只遮像素，样式仍按未遮蒙版的轮廓绘制。
 */
export function effectShapeSpec(layer: Pick<StrataLayer, "transparencyShape" | "layerMaskHidesEffects">): {
  transparentShape: boolean;
  maskHidesEffects: boolean;
} {
  return {
    transparentShape: layer.transparencyShape !== false,
    maskHidesEffects: layer.layerMaskHidesEffects !== false,
  };
}

/** PS「修改不透明像素」的内部效果：勾选「将内部效果混合成组」后跟随图层混合模式。 */
export const INTERIOR_STYLE_IDS: readonly string[] = [
  "innershadow", "innerglow", "satin", "coloroverlay", "gradientoverlay", "patternoverlay", "stroke",
];

/** 某条样式实际使用的混合模式 id（渲染与测试共用）。 */
export function styleBlendOf(
  layer: Pick<StrataLayer, "blend" | "blendInterior">,
  s: Pick<LayerStyle, "id" | "blend">,
): BlendId {
  if (layer.blendInterior && INTERIOR_STYLE_IDS.includes(s.id)) return layer.blend;
  return s.blend;
}

/**
 * 把一个像素图层（含样式与剪贴）画到目标画布上。
 *
 * @param clipShape 非空时表示本层是剪贴层，只在该轮廓的不透明范围内显示
 */
export function paintStyledLayer(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
  clipShape?: HTMLCanvasElement | null,
): void {
  if (layer.kind === "adjust") return;
  if (!layer.visible || layer.opacity <= 0) return;

  /**
   * PS 的「填充」只作用于本层像素，图层样式仍按原不透明度画。
   * 与 opacity 相乘：两者都是 0–100 百分比。
   */
  const fillAlpha =
    Math.max(0, Math.min(1, layer.opacity / 100)) *
    Math.max(0, Math.min(1, (layer.fillOpacity ?? 100) / 100));
  if (fillAlpha <= 0 && activeStyles(layer).length === 0) return;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const styles = activeStyles(layer);
  const useBlendIf = blendIfActive(layer.blendIf);

  /* 最常用的情形：没有样式、没有剪贴、没有 Blend If，直接一次 drawImage。 */
  if (styles.length === 0 && !clipShape && !useBlendIf) {
    if (isSoftBlend(layer.blend)) {
      blendInto(ctx, layerShape(layer), fillAlpha, layer.blend);
      return;
    }
    ctx.save();
    ctx.globalAlpha = fillAlpha;
    ctx.globalCompositeOperation = blendOp(layer.blend);
    ctx.drawImage(layerShape(layer), 0, 0);
    ctx.restore();
    return;
  }

  /* 生效像素：图层表面 + 蒙版 + 剪贴基底。放进 0 号槽供各样式的轮廓使用。 */
  const eff = slot(0, w, h);
  const ec = mustCtx(eff);
  ec.drawImage(channelSurface(layer), 0, 0);
  if ((layer.maskActive && layer.mask) || vectorMaskActive(layer.vectorMask)) {
    ec.globalCompositeOperation = "destination-in";
    if (layer.maskActive && layer.mask) ec.drawImage(layer.mask, 0, 0);
    const vmMask = rasterizeVectorMask(normalizeVectorMask(layer.vectorMask), w, h);
    if (vmMask) ec.drawImage(vmMask, 0, 0);
    ec.globalCompositeOperation = "source-over";
  }
  if (clipShape) {
    ec.globalCompositeOperation = "destination-in";
    ec.drawImage(clipShape, 0, 0);
    ec.globalCompositeOperation = "source-over";
  }

  /**
   * Blend If：按「本图层像素亮度」与「下方合成像素亮度」逐像素调 alpha。
   * 这一步必须在任何 drawStyle 之前做完，否则样式会拿未受混合带约束的轮廓。
   * 用 4 号槽是因为 1–3 号槽会被 drawStyle 临时占用。
   */
  let src = eff;
  if (useBlendIf && layer.blendIf) {
    const out = slot(4, w, h);
    const oc = mustCtx(out);
    oc.clearRect(0, 0, w, h);
    const sd = ec.getImageData(0, 0, w, h);
    const ud = ctx.getImageData(0, 0, w, h);
    const od = oc.createImageData(w, h);
    for (let p = 0; p < w * h; p += 1) {
      const i = p * 4;
      const a = sd.data[i + 3];
      if (!a) continue;
      const weight = blendIfWeight(
        luma01(sd.data[i], sd.data[i + 1], sd.data[i + 2]),
        luma01(ud.data[i], ud.data[i + 1], ud.data[i + 2]),
        layer.blendIf,
      );
      if (weight <= 0) continue;
      od.data[i] = sd.data[i];
      od.data[i + 1] = sd.data[i + 1];
      od.data[i + 2] = sd.data[i + 2];
      od.data[i + 3] = weight >= 1 ? a : Math.max(1, Math.round(a * weight));
    }
    oc.putImageData(od, 0, 0);
    src = out;
  }

  /**
   * 样式轮廓：缺省等于像素轮廓 src（零行为变化）。
   * 关闭「透明形状图层」或「图层蒙版隐藏效果」时另造 5 号槽轮廓：
   *  - 关闭透明形状：从整幅不透明矩形起步，样式铺到透明区；
   *  - 关闭蒙版隐藏：起步时不吃蒙版；
   *  剪贴基底始终生效；Blend If 的 alpha 权重通过 src 再裁一次。
   */
  const shapeSpec = effectShapeSpec(layer);
  let styleShape = src;
  if (!shapeSpec.transparentShape || !shapeSpec.maskHidesEffects) {
    const ss = slot(5, w, h);
    const sc = mustCtx(ss);
    sc.clearRect(0, 0, w, h);
    if (shapeSpec.transparentShape) {
      sc.drawImage(channelSurface(layer), 0, 0);
    } else {
      sc.fillStyle = "#ffffff";
      sc.fillRect(0, 0, w, h);
    }
    if (shapeSpec.maskHidesEffects && ((layer.maskActive && layer.mask) || vectorMaskActive(layer.vectorMask))) {
      sc.globalCompositeOperation = "destination-in";
      if (layer.maskActive && layer.mask) sc.drawImage(layer.mask, 0, 0);
      const vmMask = rasterizeVectorMask(normalizeVectorMask(layer.vectorMask), w, h);
      if (vmMask) sc.drawImage(vmMask, 0, 0);
      sc.globalCompositeOperation = "source-over";
    }
    if (clipShape) {
      sc.globalCompositeOperation = "destination-in";
      sc.drawImage(clipShape, 0, 0);
      sc.globalCompositeOperation = "source-over";
    }
    if (src !== eff) {
      // 叠回 Blend If 的逐像素 alpha 权重
      sc.globalCompositeOperation = "destination-in";
      sc.drawImage(src, 0, 0);
      sc.globalCompositeOperation = "source-over";
    }
    styleShape = ss;
  }

  const below = ["dropshadow", "outerglow"];
  for (const s of styles) {
    if (below.includes(s.id)) drawStyle(ctx, layer, styleShape, s, w, h);
  }

  ctx.save();
  if (isSoftBlend(layer.blend)) {
    // Canvas2D 没有这些混色公式，只能把整幅画面读回来逐像素算。
    // 会破坏 ctx 的 save / restore 栈 —— 因此先 restore 再单独合成。
    ctx.restore();
    blendInto(ctx, src, fillAlpha, layer.blend);
  } else {
    ctx.globalAlpha = fillAlpha;
    ctx.globalCompositeOperation = blendOp(layer.blend);
    ctx.drawImage(src, 0, 0);
    ctx.restore();
  }

  for (const s of styles) {
    if (!below.includes(s.id)) drawStyle(ctx, layer, styleShape, s, w, h);
  }
}

/** 供合成器在遇到「非剪贴」图层时取它的轮廓，作为后续剪贴层的基底。 */
export function clipBaseOf(layer: StrataLayer, w: number, h: number): HTMLCanvasElement {
  return baseShape(layer, w, h);
}
