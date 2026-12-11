/**
 * 神经滤镜（Neural Filters）—— 用本地算法做出 PS「Neural Filters」那一组智能滤镜的等价效果。
 *
 * 全部在浏览器里跑，不联网、不上传图片：
 *  · 皮肤平滑：按肤色概率做保边平滑，毛孔淡下去、眼睛头发留住
 *  · 智能着色：按亮度把黑白照片映射到调色板（暖阳/青橙/胶片/玫瑰）
 *  · 超级缩放：高质量放大 + 反遮罩锐化，倍数 1–4
 *  · 深度模糊：按「焦点带 + 径向深度」做渐进虚化，模拟大光圈
 *  · 压缩伪影清理：抹掉 JPEG 8×8 块边界，再做轻微保边降噪
 */

export type NeuralFilterId = "skinSmooth" | "colorize" | "superZoom" | "depthBlur" | "jpegClean";

export interface NeuralSettings {
  /** 主强度 0–100 */
  amount: number;
  /** 细节保留 0–100（皮肤平滑的毛孔/纹理回填） */
  detail: number;
  /** 作用半径（像素） */
  radius: number;
  /** 着色调色板 id */
  palette: string;
  /** 超级缩放倍数 1–4 */
  scale: number;
  /** 景深焦点位置 0–100（画面高度百分比） */
  focus: number;
  /** 景深清晰范围 0–100 */
  range: number;
}

export const DEFAULT_NEURAL: NeuralSettings = {
  amount: 55,
  detail: 40,
  radius: 8,
  palette: "warm",
  scale: 2,
  focus: 45,
  range: 26,
};

export const NEURAL_FILTERS: readonly { id: NeuralFilterId; label: string; desc: string }[] = [
  { id: "skinSmooth", label: "皮肤平滑", desc: "保边磨皮：肤色区域平滑，五官与发丝保留细节" },
  { id: "colorize", label: "智能着色", desc: "给黑白照片按亮度上色，可选四种调色板" },
  { id: "superZoom", label: "超级缩放", desc: "2–4 倍放大并补回边缘锐度" },
  { id: "depthBlur", label: "深度模糊", desc: "焦点带清晰、前后景渐进虚化，模拟大光圈" },
  { id: "jpegClean", label: "压缩伪影清理", desc: "抹掉 JPEG 块边界与色斑，适合截图/老图" },
];

export const NEURAL_PALETTES: readonly { id: string; label: string; stops: [string, string, string] }[] = [
  { id: "warm", label: "暖阳", stops: ["#1d2a44", "#c98a5b", "#ffe9c8"] },
  { id: "teal", label: "青橙", stops: ["#0f2f38", "#b9764a", "#ffd9a8"] },
  { id: "film", label: "胶片绿", stops: ["#17251f", "#8d9a6a", "#f2e7c9"] },
  { id: "rose", label: "玫瑰", stops: ["#2b1a2e", "#b06a7a", "#ffe1e4"] },
];

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function pixelsOf(src: HTMLCanvasElement): ImageData {
  const ctx = src.getContext("2d", { willReadFrequently: true });
  if (!ctx) return new ImageData(1, 1);
  return ctx.getImageData(0, 0, src.width, src.height);
}

function fromPixels(data: ImageData): HTMLCanvasElement {
  const c = newCanvas(data.width, data.height);
  c.getContext("2d")?.putImageData(data, 0, 0);
  return c;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 可分离盒式模糊（原地返回新数组），alpha 一并模糊。 */
function boxBlur(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const rad = Math.max(0, Math.round(r));
  if (rad === 0) return new Uint8ClampedArray(src);
  const tmp = new Float32Array(w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  const win = rad * 2 + 1;
  // 横向
  for (let y = 0; y < h; y += 1) {
    const row = y * w * 4;
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    for (let x = -rad; x <= rad; x += 1) {
      const xi = Math.min(w - 1, Math.max(0, x));
      const i = row + xi * 4;
      a0 += src[i];
      a1 += src[i + 1];
      a2 += src[i + 2];
      a3 += src[i + 3];
    }
    for (let x = 0; x < w; x += 1) {
      const o = row + x * 4;
      tmp[o] = a0 / win;
      tmp[o + 1] = a1 / win;
      tmp[o + 2] = a2 / win;
      tmp[o + 3] = a3 / win;
      const xa = Math.min(w - 1, x + rad + 1);
      const xr = Math.max(0, x - rad);
      const ia = row + xa * 4;
      const ir = row + xr * 4;
      a0 += src[ia] - src[ir];
      a1 += src[ia + 1] - src[ir + 1];
      a2 += src[ia + 2] - src[ir + 2];
      a3 += src[ia + 3] - src[ir + 3];
    }
  }
  // 纵向
  for (let x = 0; x < w; x += 1) {
    const col = x * 4;
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    for (let y = -rad; y <= rad; y += 1) {
      const yi = Math.min(h - 1, Math.max(0, y));
      const i = yi * w * 4 + col;
      a0 += tmp[i];
      a1 += tmp[i + 1];
      a2 += tmp[i + 2];
      a3 += tmp[i + 3];
    }
    for (let y = 0; y < h; y += 1) {
      const o = y * w * 4 + col;
      out[o] = a0 / win;
      out[o + 1] = a1 / win;
      out[o + 2] = a2 / win;
      out[o + 3] = a3 / win;
      const ya = Math.min(h - 1, y + rad + 1);
      const yr = Math.max(0, y - rad);
      const ia = ya * w * 4 + col;
      const ir = yr * w * 4 + col;
      a0 += tmp[ia] - tmp[ir];
      a1 += tmp[ia + 1] - tmp[ir + 1];
      a2 += tmp[ia + 2] - tmp[ir + 2];
      a3 += tmp[ia + 3] - tmp[ir + 3];
    }
  }
  return out;
}

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** 肤色概率 + 边缘保护，返回每像素混合权重。 */
function skinWeights(data: Uint8ClampedArray, soft: Uint8ClampedArray, w: number, h: number, strength: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    // 肤色：红通道占优、偏暖、亮度不过暗不过曝
    const warm = clamp01((r - b - 6) / 42);
    const rg = clamp01((r - g + 4) / 30);
    const tone = clamp01((luma(r, g, b) - 30) / 60) * clamp01((245 - luma(r, g, b)) / 50);
    const skin = warm * (0.45 + 0.55 * rg) * tone * (1 - clamp01((sat - 0.62) / 0.25));
    // 边缘保护：原图与模糊的亮度差越大，越可能是五官/发丝
    const edge = Math.abs(luma(r, g, b) - luma(soft[i], soft[i + 1], soft[i + 2]));
    const keep = 1 / (1 + Math.pow(edge / 16, 1.6));
    out[p] = clamp01(skin) * keep * (strength / 100);
  }
  return out;
}

function skinSmooth(src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  const img = pixelsOf(src);
  const { width: w, height: h, data } = img;
  const soft = boxBlur(data, w, h, Math.max(1, s.radius));
  const weights = skinWeights(data, soft, w, h, s.amount);
  const detail = s.detail / 100;
  const out = new ImageData(w, h);
  const o = out.data;
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const m = weights[p];
    if (m <= 0.001) {
      o[i] = data[i];
      o[i + 1] = data[i + 1];
      o[i + 2] = data[i + 2];
      o[i + 3] = data[i + 3];
      continue;
    }
    for (let c = 0; c < 3; c += 1) {
      const base = soft[i + c];
      const hi = (data[i + c] - soft[i + c]) * detail;
      o[i + c] = base + hi * (0.35 + 0.65 * detail) + (data[i + c] - base) * (1 - m);
    }
    o[i + 3] = data[i + 3];
  }
  return fromPixels(out);
}

function hex2rgb(hex: string): [number, number, number] {
  const v = hex.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function rampColor(stops: [string, string, string], t: number): [number, number, number] {
  const [a, b, c] = stops.map(hex2rgb);
  if (t < 0.5) {
    const k = t / 0.5;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  const k = (t - 0.5) / 0.5;
  return [b[0] + (c[0] - b[0]) * k, b[1] + (c[1] - b[1]) * k, b[2] + (c[2] - b[2]) * k];
}

function colorize(src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  const img = pixelsOf(src);
  const { width: w, height: h, data } = img;
  const stops = (NEURAL_PALETTES.find((p) => p.id === s.palette) ?? NEURAL_PALETTES[0]).stops;
  const mix = s.amount / 100;
  const out = new ImageData(w, h);
  const o = out.data;
  for (let i = 0; i < data.length; i += 4) {
    const l = luma(data[i], data[i + 1], data[i + 2]) / 255;
    // 提一点对比再上色，暗部不死、亮部不糊
    const t = clamp01((l - 0.5) * 1.08 + 0.5);
    const [cr, cg, cb] = rampColor(stops, t);
    o[i] = data[i] * (1 - mix) + cr * mix;
    o[i + 1] = data[i + 1] * (1 - mix) + cg * mix;
    o[i + 2] = data[i + 2] * (1 - mix) + cb * mix;
    o[i + 3] = data[i + 3];
  }
  return fromPixels(out);
}

function superZoom(src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  const factor = Math.max(1, Math.min(4, s.scale));
  const w = Math.min(8000, Math.round(src.width * factor));
  const h = Math.min(8000, Math.round(src.height * factor));
  const big = newCanvas(w, h);
  const ctx = big.getContext("2d", { willReadFrequently: true });
  if (!ctx) return big;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const blur = boxBlur(img.data, w, h, 1);
  const sharp = 0.35 + (s.amount / 100) * 0.9;
  const o = img.data;
  for (let i = 0; i < o.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      o[i + c] = o[i + c] + (o[i + c] - blur[i + c]) * sharp;
    }
  }
  ctx.putImageData(img, 0, 0);
  return big;
}

function depthBlur(src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  const img = pixelsOf(src);
  const { width: w, height: h, data } = img;
  const r = Math.max(2, s.radius);
  const b1 = boxBlur(data, w, h, Math.round(r * 0.55));
  const b2 = boxBlur(data, w, h, r);
  const b3 = boxBlur(data, w, h, Math.round(r * 1.8));
  const fy = (s.focus / 100) * (h - 1);
  const band = Math.max(1, (s.range / 100) * h);
  const strength = s.amount / 100;
  const out = new ImageData(w, h);
  const o = out.data;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.hypot(cx, cy) || 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const dy = Math.abs(y - fy);
      const radial = Math.hypot(x - cx, y - cy) / maxR;
      // 深度：焦点带内为 0，越远越虚；四周略微加强，像镜头边角失焦
      const d = clamp01((dy - band) / band) * 0.82 + radial * 0.18;
      const m = Math.pow(d, 1.35) * strength;
      let near: Uint8ClampedArray;
      let far: Uint8ClampedArray;
      let k: number;
      if (m < 0.5) {
        near = data;
        far = b1;
        k = m / 0.5;
      } else if (m < 1) {
        near = b1;
        far = b2;
        k = (m - 0.5) / 0.5;
      } else {
        near = b2;
        far = b3;
        k = clamp01((m - 1) * 1.4);
      }
      for (let c = 0; c < 4; c += 1) {
        o[i + c] = near[i + c] + (far[i + c] - near[i + c]) * k;
      }
    }
  }
  return fromPixels(out);
}

function jpegClean(src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  const img = pixelsOf(src);
  const { width: w, height: h, data } = img;
  const clean = new Uint8ClampedArray(data);
  const gate = 6 + (s.amount / 100) * 16;
  // 只在 8×8 块边界动刀：左右两侧差值小于阈值的，拉成均值，抹掉阶梯
  for (let y = 0; y < h; y += 1) {
    for (let x = 8; x < w; x += 8) {
      const i = (y * w + x) * 4;
      const j = i - 4;
      for (let c = 0; c < 3; c += 1) {
        if (Math.abs(data[i + c] - data[j + c]) < gate) {
          const avg = (data[i + c] + data[j + c]) / 2;
          clean[i + c] = avg;
          clean[j + c] = avg;
        }
      }
    }
  }
  for (let x = 0; x < w; x += 1) {
    for (let y = 8; y < h; y += 8) {
      const i = (y * w + x) * 4;
      const j = i - w * 4;
      for (let c = 0; c < 3; c += 1) {
        if (Math.abs(clean[i + c] - clean[j + c]) < gate) {
          const avg = (clean[i + c] + clean[j + c]) / 2;
          clean[i + c] = avg;
          clean[j + c] = avg;
        }
      }
    }
  }
  const soft = boxBlur(clean, w, h, Math.max(1, Math.round(s.radius * 0.4)));
  const keep = s.detail / 100;
  const out = new ImageData(w, h);
  const o = out.data;
  for (let i = 0; i < clean.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const base = clean[i + c];
      const denoise = soft[i + c];
      o[i + c] = base * (1 - keep) + denoise * keep + (base - denoise) * 0.25;
    }
    o[i + 3] = clean[i + 3];
  }
  return fromPixels(out);
}

export function runNeural(id: NeuralFilterId, src: HTMLCanvasElement, s: NeuralSettings): HTMLCanvasElement {
  if (id === "skinSmooth") return skinSmooth(src, s);
  if (id === "colorize") return colorize(src, s);
  if (id === "superZoom") return superZoom(src, s);
  if (id === "depthBlur") return depthBlur(src, s);
  return jpegClean(src, s);
}

/** 预览：把源图缩到最长边 max，再跑一次同样的算法，保证所见即所得。 */
export function neuralPreview(id: NeuralFilterId, src: HTMLCanvasElement, s: NeuralSettings, max = 420): HTMLCanvasElement {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  let small = src;
  if (k < 1) {
    const c = newCanvas(src.width * k, src.height * k);
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, 0, 0, c.width, c.height);
    }
    small = c;
  }
  // 半径按比例缩，避免预览和成品差太多
  const scaled: NeuralSettings = {
    ...s,
    radius: Math.max(1, Math.round(s.radius * (k < 1 ? k : 1))),
  };
  return runNeural(id, small, scaled);
}
