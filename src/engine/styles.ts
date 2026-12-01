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
import { blendOp, isSoftBlend, type LayerStyle, type StrataLayer } from "../core/layer";
import { filterChannelData, normalizeChannelMask } from "../core/channelMask";
import { applyContour, applyNoise } from "./contour";
import { blendIfActive, blendIfWeight, luma01 } from "./blendIf";
import { createSurface, mustCtx } from "./surface";
import { svgFilter } from "./filters";
import { blendInto } from "./blend";
import { patternTileFor } from "./patternTiles";

/**
 * 图案亮度 → alpha 蒙版：图案越亮 alpha 越高。
 * 浮雕纹理子项用它调制高光/阴影剖面，得到随图案起伏的浮雕感。
 */
function textureLumaMask(tile: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  const mask = createSurface(Math.max(1, w), Math.max(1, h));
  const mc = mustCtx(mask);
  const pat = mc.createPattern(tile, "repeat");
  mc.fillStyle = pat ?? "#808080";
  mc.fillRect(0, 0, w, h);
  const img = mc.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    // Rec.601 亮度，只留灰度当 alpha
    const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    d[i] = 255;
    d[i + 1] = 255;
    d[i + 2] = 255;
    d[i + 3] = Math.round(l * 255);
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
 */
export function maskedSurface(layer: StrataLayer): HTMLCanvasElement {
  const src = channelSurface(layer);
  const buf = slot(3, src.width, src.height);
  const ctx = mustCtx(buf);
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(layer.mask!, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  return buf;
}

/** 图层自身的轮廓（含通道开关与蒙版，不含样式）。 */
export function layerShape(layer: StrataLayer): HTMLCanvasElement {
  return layer.maskActive && layer.mask ? maskedSurface(layer) : channelSurface(layer);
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
  if (layer.maskActive && layer.mask) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(layer.mask, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }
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

/* ---------------------------------------------------------------- 单样式 */

/**
 * 把一种样式画到目标画布上。
 *
 * @param eff 图层轮廓（已含蒙版与剪贴）
 * @param above true 表示画在图层像素之上，false 表示画在其下
 */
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
  const blend = blendOp(s.blend);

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
      applyContour(buf, s.contour);
      applyNoise(buf, s.noise);
      const [dx, dy] = offsetOf(s.angle, s.distance);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blend;
      ctx.filter = s.size > 0 ? `blur(${s.size}px)` : "none";
      ctx.drawImage(buf, dx, dy);
      ctx.restore();
      break;
    }
    case "outerglow": {
      const buf = slot(1, w, h);
      tint(buf, eff, s.color);
      applyContour(buf, s.contour);
      applyNoise(buf, s.noise);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blend;
      ctx.filter = s.size > 0 ? `blur(${s.size}px)` : "none";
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
      oc.fillStyle = s.color;
      oc.fillRect(0, 0, w, h);
      oc.globalCompositeOperation = "destination-out";
      oc.drawImage(eff, 0, 0);
      oc.globalCompositeOperation = "source-over";

      const out = slot(2, w, h);
      const ouc = mustCtx(out);
      const [dx, dy] = s.id === "innershadow" ? offsetOf(s.angle, s.distance) : [0, 0];
      ouc.filter = s.size > 0 ? `blur(${s.size}px)` : "none";
      ouc.drawImage(outside, dx, dy);
      ouc.filter = "none";
      applyContour(out, s.contour);
      applyNoise(out, s.noise);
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
      const id = `sfx-${layer.id}`;
      const markup = strokeMarkup(radius, s.color, pos);
      const margin = Math.max(0.1, Math.min(0.5, 0.06 + radius / Math.min(w, h)));
      const url = svgFilter(id, `stroke|${radius}|${s.color}|${pos}`, markup, margin);
      const buf = slot(2, w, h);
      const bc = mustCtx(buf);
      bc.filter = url;
      bc.drawImage(eff, 0, 0);
      bc.filter = "none";
      commit(buf);
      break;
    }
    case "gradientoverlay": {
      // 用颜色到透明的线性渐变铺满轮廓
      const buf = slot(1, w, h);
      const bc = mustCtx(buf);
      const g = bc.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, s.color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      bc.fillStyle = g;
      bc.fillRect(0, 0, w, h);
      bc.globalCompositeOperation = "destination-in";
      bc.drawImage(eff, 0, 0);
      bc.globalCompositeOperation = "source-over";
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
      const [dx, dy] = offsetOf(s.angle, Math.max(1, s.distance));
      // 方向子项：下（凹）时高光/阴影对调偏移方向
      const dir = s.bevelDir === 1 ? -1 : 1;
      const hi = slot(1, w, h);
      tint(hi, eff, "#ffffff");
      const sh = slot(2, w, h);
      tint(sh, eff, s.color);
      // 等高线子项：重映射浮雕明暗剖面（与投影等高线同一套曲线）
      applyContour(hi, s.contour);
      applyContour(sh, s.contour);
      // 纹理子项：用图案亮度调制浮雕剖面 —— 亮处浮雕强、暗处浮雕弱
      if (s.textureId) {
        const tile = patternTileFor(s.textureId, 48);
        const mask = textureLumaMask(tile, w, h);
        for (const buf of [hi, sh]) {
          const bc = mustCtx(buf);
          bc.save();
          bc.globalCompositeOperation = "destination-in";
          bc.drawImage(mask, 0, 0);
          bc.restore();
        }
      }
      // 软化子项：在大小模糊之上再叠一次高斯
      const blurParts: string[] = [];
      if (s.size > 0) blurParts.push(`blur(${s.size}px)`);
      if ((s.softness ?? 0) > 0) blurParts.push(`blur(${s.softness}px)`);
      const blur = blurParts.length > 0 ? blurParts.join(" ") : "none";
      ctx.save();
      ctx.globalAlpha = alpha * 0.8;
      ctx.globalCompositeOperation = "screen";
      ctx.filter = blur;
      ctx.drawImage(hi, dx * dir, dy * dir);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = alpha * 0.8;
      ctx.globalCompositeOperation = "multiply";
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
      applyContour(out, s.contour);
      applyNoise(out, s.noise);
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
  if (layer.maskActive && layer.mask) {
    ec.globalCompositeOperation = "destination-in";
    ec.drawImage(layer.mask, 0, 0);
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

  const below = ["dropshadow", "outerglow"];
  for (const s of styles) {
    if (below.includes(s.id)) drawStyle(ctx, layer, src, s, w, h);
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
    if (!below.includes(s.id)) drawStyle(ctx, layer, src, s, w, h);
  }
}

/** 供合成器在遇到「非剪贴」图层时取它的轮廓，作为后续剪贴层的基底。 */
export function clipBaseOf(layer: StrataLayer, w: number, h: number): HTMLCanvasElement {
  return baseShape(layer, w, h);
}
