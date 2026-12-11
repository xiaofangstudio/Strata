/**
 * 天空替换（Sky Replacement）—— 编辑 > 天空替换…。
 *
 * PS 2021 起把「换天」做成一键，这里按同一思路：
 *  1) 从画面顶部取天空种子色，按颜色连通性向四周长（BFS），得到天空区域；
 *  2) 按容差控制长多远、按羽化把边缘做软；
 *  3) 换天图按「覆盖画布」缩放定位，乘上蒙版盖回原图。
 *
 * 不做「自动识别建筑轮廓」这种重活：真实照片里天空与前景的色差就是最稳的分界，
 * 容差 + 羽化两个参数足够把边缘处理干净，且每一步都可撤销。
 */
export interface SkySettings {
  /** 容差 0–100：越大长进去越多（会把浅色建筑也吃掉） */
  tolerance: number;
  /** 边缘羽化（px，按原图计） */
  feather: number;
  /** 天空图缩放（%，相对覆盖画布） */
  scale: number;
  /** 天空图位移（px） */
  offsetX: number;
  offsetY: number;
  /** 只从画面顶部多少比例开始长（%，默认 8） */
  seedBand: number;
}

export const DEFAULT_SKY: SkySettings = {
  tolerance: 32,
  feather: 6,
  scale: 100,
  offsetX: 0,
  offsetY: 0,
  seedBand: 8,
};

export type SkyPreset = "noon" | "golden" | "overcast" | "night";

/** 程序生成的天空（不依赖外部素材，先让用户看到效果）。 */
export function presetSky(kind: SkyPreset, w = 1024, h = 640): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  if (kind === "noon") {
    g.addColorStop(0, "#2f6fbf");
    g.addColorStop(0.55, "#7db4e6");
    g.addColorStop(1, "#dceaf5");
  } else if (kind === "golden") {
    g.addColorStop(0, "#2b3f78");
    g.addColorStop(0.45, "#d97b4a");
    g.addColorStop(0.78, "#f4b26a");
    g.addColorStop(1, "#f7dfb4");
  } else if (kind === "overcast") {
    g.addColorStop(0, "#8d97a1");
    g.addColorStop(0.6, "#b6bec6");
    g.addColorStop(1, "#dfe3e7");
  } else {
    g.addColorStop(0, "#0b1230");
    g.addColorStop(0.6, "#26305c");
    g.addColorStop(1, "#4b4a72");
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 云/星：程序噪声点，让天空不像一张纯渐变
  const dots = kind === "night" ? 220 : 60;
  for (let i = 0; i < dots; i += 1) {
    const x = Math.random() * w;
    const y = Math.random() * h * 0.9;
    const r = kind === "night" ? Math.random() * 1.2 + 0.3 : Math.random() * 26 + 8;
    ctx.beginPath();
    ctx.fillStyle =
      kind === "night" ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.10)";
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === "golden") {
    const sun = ctx.createRadialGradient(w * 0.72, h * 0.62, 0, w * 0.72, h * 0.62, w * 0.3);
    sun.addColorStop(0, "rgba(255,236,190,0.95)");
    sun.addColorStop(1, "rgba(255,200,120,0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

/** 盒式模糊（单通道），mask 羽化用。 */
function blurMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let x = -r; x <= r; x += 1) sum += mask[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / win;
      const outX = Math.max(0, x - r);
      const inX = Math.min(w - 1, x + r + 1);
      sum += mask[y * w + inX] - mask[y * w + outX];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let y = -r; y <= r; y += 1) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / win;
      const outY = Math.max(0, y - r);
      const inY = Math.min(h - 1, y + r + 1);
      sum += tmp[inY * w + x] - tmp[outY * w + x];
    }
  }
  return out;
}

export interface SkyMaskResult {
  mask: Uint8Array;
  width: number;
  height: number;
  /** 长进天空的像素占比 0–1，用来判断容差是否合适 */
  coverage: number;
}

/**
 * 天空蒙版：降采样到最长边 480 上算（容差按颜色距离，像素级 BFS 太慢也没必要）。
 * 返回小图蒙版，调用方按双线性放大。
 */
export function buildSkyMask(
  source: HTMLCanvasElement,
  s: SkySettings,
): SkyMaskResult {
  const k = Math.min(1, 480 / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * k));
  const h = Math.max(1, Math.round(source.height * k));
  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  const ctx = small.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { mask: new Uint8Array(w * h), width: w, height: h, coverage: 0 };
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const band = Math.max(1, Math.round((h * s.seedBand) / 100));
  // 种子色：顶带像素的均值
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let y = 0; y < band; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (data[p + 3] < 8) continue;
      sr += data[p];
      sg += data[p + 1];
      sb += data[p + 2];
      n += 1;
    }
  }
  if (n === 0) return { mask: new Uint8Array(w * h), width: w, height: h, coverage: 0 };
  sr /= n;
  sg /= n;
  sb /= n;

  // 容差映射：0–100 → 颜色距离 0–120
  const tol = (s.tolerance / 100) * 120;
  const local = tol * 0.45;
  const mask = new Uint8Array(w * h);
  const queue: number[] = [];
  const dist = (p: number, r: number, g: number, b: number): number =>
    Math.abs(data[p] - r) + Math.abs(data[p + 1] - g) + Math.abs(data[p + 2] - b);

  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < band; y += 1) {
      const i = y * w + x;
      const p = i * 4;
      if (data[p + 3] < 8) continue;
      if (dist(p, sr, sg, sb) <= tol * 0.6) {
        mask[i] = 255;
        queue.push(i);
      }
    }
  }

  const push = (i: number, r: number, g: number, b: number): void => {
    if (mask[i]) return;
    const p = i * 4;
    if (data[p + 3] < 8) return;
    if (dist(p, r, g, b) <= local || dist(p, sr, sg, sb) <= tol) {
      mask[i] = 255;
      queue.push(i);
    }
  };

  let head = 0;
  while (head < queue.length && head < w * h * 4) {
    const i = queue[head];
    head += 1;
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1, r, g, b);
    if (x < w - 1) push(i + 1, r, g, b);
    if (y > 0) push(i - w, r, g, b);
    if (y < h - 1) push(i + w, r, g, b);
  }

  const featherSmall = Math.max(1, Math.round((s.feather * k) / 2));
  const soft = blurMask(mask, w, h, featherSmall);
  let filled = 0;
  for (let i = 0; i < soft.length; i += 1) if (soft[i] > 8) filled += 1;
  return { mask: soft, width: w, height: h, coverage: filled / soft.length };
}

/** 双线性放大蒙版到目标尺寸。 */
function upscaleMask(mask: Uint8Array, mw: number, mh: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = (y / h) * (mh - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(mh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w; x += 1) {
      const sx = (x / w) * (mw - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(mw - 1, x0 + 1);
      const fx = sx - x0;
      const a = mask[y0 * mw + x0] * (1 - fx) + mask[y0 * mw + x1] * fx;
      const b = mask[y1 * mw + x0] * (1 - fx) + mask[y1 * mw + x1] * fx;
      out[y * w + x] = a * (1 - fy) + b * fy;
    }
  }
  return out;
}

/**
 * 换天：返回与物体同尺寸的新画布。
 * 天空图按「覆盖画布」缩放（scale=100），再按 offset 平移。
 */
export function replaceSky(
  source: HTMLCanvasElement,
  sky: HTMLCanvasElement,
  s: SkySettings,
): { canvas: HTMLCanvasElement; coverage: number } {
  const w = source.width;
  const h = source.height;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d");
  if (!octx) return { canvas: out, coverage: 0 };
  octx.drawImage(source, 0, 0);

  const base = octx.getImageData(0, 0, w, h);
  const skyLayer = document.createElement("canvas");
  skyLayer.width = w;
  skyLayer.height = h;
  const sctx = skyLayer.getContext("2d");
  if (!sctx) return { canvas: out, coverage: 0 };
  const sc = Math.max(0.01, s.scale / 100) * Math.max(w / sky.width, h / sky.height);
  const sw = sky.width * sc;
  const sh = sky.height * sc;
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(sky, (w - sw) / 2 + s.offsetX, (h - sh) / 2 + s.offsetY, sw, sh);

  const { mask, width: mw, height: mh, coverage } = buildSkyMask(source, s);
  const big = upscaleMask(mask, mw, mh, w, h);
  const top = sctx.getImageData(0, 0, w, h).data;
  const dst = base.data;
  for (let i = 0, p = 0; i < big.length; i += 1, p += 4) {
    const m = big[i] / 255;
    if (m <= 0.002) continue;
    // 只替换不透明像素；半透明处按 alpha 折中
    const a = dst[p + 3] / 255;
    const t = m * a;
    dst[p] = dst[p] * (1 - t) + top[p] * t;
    dst[p + 1] = dst[p + 1] * (1 - t) + top[p + 1] * t;
    dst[p + 2] = dst[p + 2] * (1 - t) + top[p + 2] * t;
  }
  octx.putImageData(base, 0, 0);
  return { canvas: out, coverage };
}

/** 预览：最长边 420 快速算。 */
export function replaceSkyPreview(
  source: HTMLCanvasElement,
  sky: HTMLCanvasElement,
  s: SkySettings,
  maxSide = 420,
): { canvas: HTMLCanvasElement; coverage: number } {
  const k = Math.min(1, maxSide / Math.max(source.width, source.height));
  if (k >= 1) return replaceSky(source, sky, s);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(source.width * k));
  small.height = Math.max(1, Math.round(source.height * k));
  small.getContext("2d")?.drawImage(source, 0, 0, small.width, small.height);
  return replaceSky(small, sky, s);
}
