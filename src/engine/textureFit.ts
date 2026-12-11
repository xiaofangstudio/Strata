/**
 * 纹理贴合（Texture Fit）—— 把一张纹理按物体的形状、明暗、褶皱贴上去。
 *
 * 这是 PS 里要靠「剪贴蒙版 + 混合模式 + 置换 + 变形」四步拼出来的活，
 * 这里合成一步：取物体层的 alpha 当范围、取它的亮度梯度当凹凸，
 * 纹理按这个梯度做像素级偏移，再用叠加/柔光把物体光影压回纹理上。
 *
 *  · 范围：只有物体不透明的像素才出结果（等于自带剪贴蒙版）
 *  · 褶皱：亮度梯度 × 强度 → 纹理采样坐标偏移（沙发的坑洼会把布纹带弯）
 *  · 光影：叠加 / 柔光 / 正片叠底，物体亮部提亮纹理、暗部压暗纹理
 */
export type TextureBlend = "overlay" | "softlight" | "multiply" | "normal";

export interface TextureFitSettings {
  /** 纹理缩放（%，相对铺满物体） */
  scale: number;
  /** 纹理旋转（度） */
  rotate: number;
  /** 纹理位移（像素） */
  offsetX: number;
  offsetY: number;
  /** 平铺（无缝小纹理用） */
  tile: boolean;
  /** 褶皱强度：0 完全平贴，100 跟着明暗大幅扭 */
  fold: number;
  /** 凹凸采样半径（像素），越大越像布料起伏 */
  relief: number;
  blend: TextureBlend;
  /** 纹理不透明度 0–100 */
  opacity: number;
}

export const DEFAULT_TEXTURE_FIT: TextureFitSettings = {
  scale: 100,
  rotate: 0,
  offsetX: 0,
  offsetY: 0,
  tile: true,
  fold: 40,
  relief: 6,
  blend: "overlay",
  opacity: 100,
};

function readPixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return new Uint8ClampedArray(canvas.width * canvas.height * 4);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** 把纹理预处理成与物体同尺寸的画布（缩放/旋转/平铺/位移都在这一步做掉）。 */
function prepareTexture(texture: HTMLCanvasElement, w: number, h: number, s: TextureFitSettings): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const k = Math.max(0.01, s.scale / 100);
  // 以「纹理铺满物体」为 100% 基准，再乘缩放
  const base = Math.max(w / texture.width, h / texture.height) * k;
  const tw = texture.width * base;
  const th = texture.height * base;
  ctx.save();
  ctx.translate(w / 2 + s.offsetX, h / 2 + s.offsetY);
  ctx.rotate((s.rotate * Math.PI) / 180);
  if (s.tile) {
    const pattern = ctx.createPattern(texture, "repeat");
    if (pattern) {
      const m = new DOMMatrix();
      m.a = base;
      m.d = base;
      pattern.setTransform(m);
      ctx.fillStyle = pattern;
      // 覆盖旋转后的整块区域
      const reach = Math.ceil(Math.hypot(w, h));
      ctx.fillRect(-reach / 2, -reach / 2, reach, reach);
    }
  } else {
    ctx.drawImage(texture, -tw / 2, -th / 2, tw, th);
  }
  ctx.restore();
  return out;
}

/** 亮度图 + 3×3 盒式模糊，得到平滑的凹凸场。 */
function luminanceField(pixels: Uint8ClampedArray, w: number, h: number, blur: number): Float32Array {
  const luma = new Float32Array(w * h);
  for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
    luma[i] = (0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2]) / 255;
  }
  if (blur <= 1) return luma;
  // 两次一维滑动平均，O(n)，足够平滑
  const r = Math.max(1, Math.round(blur));
  const tmp = new Float32Array(w * h);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let x = -r; x <= r; x += 1) sum += luma[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / win;
      const outX = Math.max(0, x - r);
      const inX = Math.min(w - 1, x + r + 1);
      sum += luma[y * w + inX] - luma[y * w + outX];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = -r; y <= r; y += 1) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y += 1) {
      luma[y * w + x] = sum / win;
      const outY = Math.max(0, y - r);
      const inY = Math.min(h - 1, y + r + 1);
      sum += tmp[inY * w + x] - tmp[outY * w + x];
    }
  }
  return luma;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 叠加 / 柔光 / 正片叠底：以物体为基层、纹理为混合层。 */
function blendChannel(mode: TextureBlend, base: number, top: number): number {
  if (mode === "multiply") return (base * top) / 255;
  if (mode === "normal") return top;
  if (mode === "softlight") {
    const b = base / 255;
    const t = top / 255;
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    const v = t <= 0.5 ? b - (1 - 2 * t) * b * (1 - b) : b + (2 * t - 1) * (d - b);
    return clamp01(v) * 255;
  }
  // overlay
  const b = base / 255;
  const t = top / 255;
  return 255 * (b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t));
}

/**
 * 主入口：返回一张与物体同尺寸、已把纹理贴合上去的图层像素。
 * 调用方把它作为新像素层压在原图层上方即可（alpha 已等于物体本身）。
 */
export function fitTexture(
  object: HTMLCanvasElement,
  texture: HTMLCanvasElement,
  s: TextureFitSettings,
): HTMLCanvasElement {
  const w = object.width;
  const h = object.height;
  const base = readPixels(object);
  const tex = prepareTexture(texture, w, h, s);
  const top = readPixels(tex);
  const luma = luminanceField(base, w, h, s.relief);

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d");
  if (!octx) return out;
  const img = octx.createImageData(w, h);
  const dst = img.data;
  const fold = (s.fold / 100) * s.relief;
  const mix = clamp01(s.opacity / 100);

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const p = i * 4;
      const a = base[p + 3];
      if (a === 0) continue;
      // 亮度梯度 → 纹理采样偏移（用中心差分，边缘夹住）
      const lx = luma[y * w + Math.max(0, x - 1)];
      const rx = luma[y * w + Math.min(w - 1, x + 1)];
      const ty = luma[Math.max(0, y - 1) * w + x];
      const by = luma[Math.min(h - 1, y + 1) * w + x];
      const gx = fold > 0 ? (rx - lx) * fold * 2 : 0;
      const gy = fold > 0 ? (by - ty) * fold * 2 : 0;
      const sx = Math.min(w - 1, Math.max(0, Math.round(x + gx)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(y + gy)));
      const q = (sy * w + sx) * 4;
      const tr = top[q];
      const tg = top[q + 1];
      const tb = top[q + 2];
      const br = base[p];
      const bg = base[p + 1];
      const bb = base[p + 2];
      const mr = blendChannel(s.blend, br, tr);
      const mg = blendChannel(s.blend, bg, tg);
      const mb = blendChannel(s.blend, bb, tb);
      dst[p] = br + (mr - br) * mix;
      dst[p + 1] = bg + (mg - bg) * mix;
      dst[p + 2] = bb + (mb - bb) * mix;
      dst[p + 3] = a;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** 没有纹理时的默认布料纹理（细密经纬），让用户能立刻看到效果。 */
export function defaultFabricTexture(size = 256): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.fillStyle = "#8a8a8a";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < size; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.06)";
    ctx.fillRect(i, 0, 1, size);
    ctx.fillRect(0, i, size, 1);
  }
  return c;
}

/** 供对话框预览缩放用：小尺寸快速重算。 */
export function fitTexturePreview(
  object: HTMLCanvasElement,
  texture: HTMLCanvasElement,
  s: TextureFitSettings,
  maxSide = 420,
): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(object.width, object.height));
  if (k >= 1) return fitTexture(object, texture, s);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(object.width * k));
  small.height = Math.max(1, Math.round(object.height * k));
  const ctx = small.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(object, 0, 0, small.width, small.height);
  }
  return fitTexture(small, texture, s);
}

/** 程序材质库：布/亚麻/皮革/木纹/拉丝金属/纸，全部就地生成，不依赖素材文件。 */
export type TexturePreset = "fabric" | "linen" | "leather" | "wood" | "metal" | "paper";

export const TEXTURE_PRESETS: readonly { id: TexturePreset; label: string }[] = [
  { id: "fabric", label: "细布纹" },
  { id: "linen", label: "粗亚麻" },
  { id: "leather", label: "皮革" },
  { id: "wood", label: "木纹" },
  { id: "metal", label: "拉丝金属" },
  { id: "paper", label: "纸纹" },
];

export function texturePreset(kind: TexturePreset, size = 256): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  if (kind === "fabric") return defaultFabricTexture(size);
  if (kind === "linen") {
    ctx.fillStyle = "#8f8a80";
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < size; i += 6) {
      ctx.fillStyle = "rgba(255,255,255,0.13)";
      ctx.fillRect(i, 0, 2, size);
      ctx.fillStyle = "rgba(0,0,0,0.10)";
      ctx.fillRect(0, i, size, 2);
    }
    return c;
  }
  if (kind === "leather") {
    ctx.fillStyle = "#6f5b4c";
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i += 1) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = Math.random() * 2.4 + 0.4;
      ctx.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.10)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return c;
  }
  if (kind === "wood") {
    for (let y = 0; y < size; y += 1) {
      const v = 128 + Math.sin(y * 0.06) * 26 + Math.sin(y * 0.21 + 1.7) * 10;
      ctx.fillStyle = `rgb(${Math.round(v + 26)},${Math.round(v)},${Math.round(v - 34)})`;
      ctx.fillRect(0, y, size, 1);
    }
    for (let i = 0; i < 26; i += 1) {
      ctx.strokeStyle = "rgba(70,44,24,0.18)";
      ctx.lineWidth = Math.random() * 1.6 + 0.4;
      ctx.beginPath();
      const y0 = Math.random() * size;
      ctx.moveTo(0, y0);
      for (let x = 0; x <= size; x += 16) ctx.lineTo(x, y0 + Math.sin(x * 0.05 + i) * 3);
      ctx.stroke();
    }
    return c;
  }
  if (kind === "metal") {
    ctx.fillStyle = "#9aa0a6";
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 900; i += 1) {
      const y = Math.random() * size;
      ctx.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)";
      ctx.fillRect(0, y, size, Math.random() * 1.2 + 0.3);
    }
    return c;
  }
  ctx.fillStyle = "#e6e1d6";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1500; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.fillStyle = Math.random() > 0.5 ? "rgba(255,255,255,0.35)" : "rgba(120,110,95,0.12)";
    ctx.fillRect(x, y, Math.random() * 3 + 0.6, Math.random() * 1.2 + 0.4);
  }
  return c;
}
