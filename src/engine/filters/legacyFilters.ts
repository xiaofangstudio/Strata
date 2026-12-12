/**
 * PS 传统滤镜家族（Brush Strokes / Artistic / Sketch / Texture 等）的像素内核。
 *
 * 这些滤镜在 3.0.46 之前整组缺失。这里不追求 Adobe 闭源算法的逐位一致，
 * 而是按 PS 的参数语义与画面特征做可复现的近似：
 *  - 笔触类 = 方向性拖抹 + 边缘压暗
 *  - 艺术类 = 色阶压缩 + 纹理/噪点 + 边缘
 *  - 素描类 = 灰度化 + 阈值/浮雕 + 纸纹
 *  - 纹理类 = 值噪声/细胞噪声 + 浮雕光照
 *
 * 全部纯函数，输入输出都是 RgbaBuffer；alpha 原样保留。
 */
import {
  cloneBuffer,
  convolve3x3,
  gaussianBlur,
  rng,
  valueNoise,
  type RgbaBuffer,
} from "./kernels";

type RGB = [number, number, number];

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const lum = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

function mapPixels(
  src: RgbaBuffer,
  fn: (r: number, g: number, b: number, a: number, x: number, y: number) => RGB,
): RgbaBuffer {
  const out = cloneBuffer(src);
  const { data, width, height } = src;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const [r, g, b] = fn(data[i], data[i + 1], data[i + 2], data[i + 3], x, y);
      out.data[i] = clamp255(r);
      out.data[i + 1] = clamp255(g);
      out.data[i + 2] = clamp255(b);
    }
  }
  return out;
}

/** 亮度 Sobel 边缘，0..1。 */
function edgeMap(src: RgbaBuffer): Float32Array {
  const { data, width, height } = src;
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = lum(data[i], data[i + 1], data[i + 2]) / 255;
  }
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      const gx =
        -gray[p - width - 1] - 2 * gray[p - 1] - gray[p + width - 1] +
        gray[p - width + 1] + 2 * gray[p + 1] + gray[p + width + 1];
      const gy =
        -gray[p - width - 1] - 2 * gray[p - width] - gray[p - width + 1] +
        gray[p + width - 1] + 2 * gray[p + width] + gray[p + width + 1];
      out[p] = clamp01(Math.hypot(gx, gy) * 0.5);
    }
  }
  return out;
}

/** 沿固定方向做一次「拖抹」，模拟笔触。 */
function directionalSmear(src: RgbaBuffer, angleDeg: number, length: number): RgbaBuffer {
  const { width, height } = src;
  const out = cloneBuffer(src);
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const steps = Math.max(1, Math.round(length));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let s = -steps; s <= steps; s += 1) {
        const sx = Math.round(x + dx * s);
        const sy = Math.round(y + dy * s);
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const i = (sy * width + sx) * 4;
        r += src.data[i];
        g += src.data[i + 1];
        b += src.data[i + 2];
        n += 1;
      }
      const i = (y * width + x) * 4;
      out.data[i] = r / n;
      out.data[i + 1] = g / n;
      out.data[i + 2] = b / n;
    }
  }
  return out;
}

function posterizeValue(v: number, levels: number): number {
  const n = Math.max(2, Math.round(levels));
  return Math.round((v / 255) * (n - 1)) * (255 / (n - 1));
}

/** Voronoi F2-F1，用作龟裂缝 / 染色玻璃的细胞边界。 */
function cellEdge(x: number, y: number, scale: number, seed: number): number {
  const gx = Math.floor(x / scale);
  const gy = Math.floor(y / scale);
  let f1 = 1e9;
  let f2 = 1e9;
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const cx = gx + ox;
      const cy = gy + oy;
      const px = (cx + valueNoise(cx * 1.7, cy * 2.3, seed)) * scale;
      const py = (cy + valueNoise(cx * 2.1, cy * 1.3, seed + 9)) * scale;
      const d = Math.hypot(px - x, py - y);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return clamp01((f2 - f1) / (scale * 0.7));
}

function hashNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/* ═══════════════════════════ Brush Strokes 画笔描边 ═══════════════════════════ */

export function accentedEdges(src: RgbaBuffer, width: number, brightness: number, smoothness: number): RgbaBuffer {
  const blurred = gaussianBlur(src, Math.max(0.5, smoothness / 20));
  const e = edgeMap(blurred);
  const gain = 1 + width / 6;
  return mapPixels(blurred, (r, g, b, _a, x, y) => {
    const edge = Math.min(1, e[y * src.width + x] * gain) * (brightness / 50);
    const k = 1 - edge * 0.85;
    return [r * k, g * k, b * k];
  });
}

export function angledStrokes(src: RgbaBuffer, balance: number, length: number, sharpness: number): RgbaBuffer {
  const angle = balance < 0 ? -45 : 45;
  const smear = directionalSmear(src, angle, Math.max(1, length / 2));
  const k = sharpness / 100;
  return mapPixels(smear, (_r, _g, _b, _a, x, y) => {
    const i = (y * src.width + x) * 4;
    const rr = mix(smear.data[i], src.data[i], k);
    const gg = mix(smear.data[i + 1], src.data[i + 1], k);
    const bb = mix(smear.data[i + 2], src.data[i + 2], k);
    return [rr, gg, bb];
  });
}

export function crosshatch(src: RgbaBuffer, length: number, sharpness: number, strength: number): RgbaBuffer {
  const a = directionalSmear(src, 45, Math.max(1, length));
  const b = directionalSmear(src, -45, Math.max(1, length));
  const s = strength / 100;
  const edge = edgeMap(src);
  return mapPixels(a, (r, g, bl, _al, x, y) => {
    const i = (y * src.width + x) * 4;
    const rr = mix(r, b.data[i], 0.5 * s);
    const gg = mix(g, b.data[i + 1], 0.5 * s);
    const bb = mix(bl, b.data[i + 2], 0.5 * s);
    const hatch = Math.min(1, edge[y * src.width + x] * 2.5) * (sharpness / 100);
    const k = 1 - hatch * 0.5;
    return [rr * k, gg * k, bb * k];
  });
}

export function darkStrokes(src: RgbaBuffer, balance: number, blackIntensity: number, whiteIntensity: number): RgbaBuffer {
  const a = directionalSmear(src, -45, 4);
  const e = edgeMap(src);
  return mapPixels(a, (r, g, b, _al, x, y) => {
    const l = lum(r, g, b) / 255;
    const edge = e[y * src.width + x];
    const dark = l < 0.45 ? (1 - blackIntensity / 100) : 1;
    const light = l > 0.7 ? (1 + whiteIntensity / 200) : 1;
    const k = mix(1, dark * light, 0.35 + balance / 200) * (1 - edge * 0.35);
    return [r * k, g * k, b * k];
  });
}

export function inkOutlines(src: RgbaBuffer, length: number, darkIntensity: number, lightIntensity: number): RgbaBuffer {
  const smear = directionalSmear(src, 45, Math.max(1, length / 2));
  const e = edgeMap(src);
  return mapPixels(smear, (r, g, b, _a, x, y) => {
    const edge = e[y * src.width + x];
    const dark = 1 - edge * (darkIntensity / 100) * 1.4;
    const light = 1 + (1 - edge) * (lightIntensity / 300);
    const k = Math.max(0, dark * light);
    return [r * k, g * k, b * k];
  });
}

export function spatter(src: RgbaBuffer, radius: number, smoothness: number, seed = 11): RgbaBuffer {
  const blurred = gaussianBlur(src, Math.max(0.3, smoothness / 15));
  const rand = rng(seed);
  return mapPixels(blurred, (r, g, b, _a, _x, _y) => {
    const n = rand();
    const dot = n > 0.72 ? 1 : n > 0.5 ? 0.55 : 0;
    const k = mix(1, dot, Math.min(1, radius / 12));
    return [r * k, g * k, b * k];
  });
}

export function sprayedStrokes(src: RgbaBuffer, length: number, radius: number, direction: number): RgbaBuffer {
  const angle = ((direction - 1) * 45) || 0;
  const smear = directionalSmear(src, angle, Math.max(1, length / 2));
  const rand = rng(23);
  return mapPixels(smear, (r, g, b, _a) => {
    const spray = rand() > 0.65 ? 0.72 : 1;
    const k = mix(1, spray, Math.min(1, radius / 20));
    return [r * k, g * k, b * k];
  });
}

export function sumiE(src: RgbaBuffer, width: number, pressure: number, contrast: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.5, width / 4));
  const ink = 0.55 + pressure / 220;
  return mapPixels(soft, (r, g, b, _a) => {
    const l = lum(r, g, b) / 255;
    const v = clamp01((l - 0.5) * (1 + contrast / 60) + 0.5);
    const k = v < 0.5 ? v * ink * 2 : 1 - (1 - v) * 0.25;
    return [r * k, g * k, b * k];
  });
}

/* ═══════════════════════════ Artistic 艺术效果 ═══════════════════════════ */

export function coloredPencil(src: RgbaBuffer, width: number, pressure: number, brightness: number): RgbaBuffer {
  const e = edgeMap(src);
  const grainAmt = 12 + width * 2;
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const n = (hashNoise(x, y, 5) - 0.5) * grainAmt;
    const edge = e[y * src.width + x];
    const k = (1 - edge * (pressure / 120)) * (0.85 + brightness / 400);
    return [r * k + n, g * k + n, b * k + n];
  });
}

export function cutout(src: RgbaBuffer, levels: number, simplicity: number, fidelity: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, simplicity / 25));
  const e = edgeMap(src);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const edge = e[y * src.width + x] * (fidelity / 100);
    return [
      posterizeValue(r, levels) * (1 - edge * 0.25),
      posterizeValue(g, levels) * (1 - edge * 0.25),
      posterizeValue(b, levels) * (1 - edge * 0.25),
    ];
  });
}

export function dryBrush(src: RgbaBuffer, size: number, detail: number, texture: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, size / 8));
  const rand = rng(31);
  return mapPixels(soft, (r, g, b, _a) => {
    const n = rand() * (texture / 12);
    const k = 1 - n * 0.35 - (detail / 100) * 0.1;
    return [r * k, g * k, b * k];
  });
}

export function filmGrain(src: RgbaBuffer, grain: number, highlightArea: number, intensity: number): RgbaBuffer {
  const rand = rng(41);
  return mapPixels(src, (r, g, b, _a) => {
    const l = lum(r, g, b);
    const gate = l > 255 - highlightArea * 2.2 ? 0.25 : 1;
    const n = (rand() - 0.5) * (grain / 4) * gate * (intensity / 60);
    return [r + n, g + n, b + n];
  });
}

export function fresco(src: RgbaBuffer, size: number, detail: number, texture: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.4, size / 6));
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const n = (valueNoise(x / 3, y / 3, 7) - 0.5) * (texture / 8);
    const k = 0.9 + detail / 500;
    return [r * k + n, g * k + n, b * k + n];
  });
}

export function neonGlow(src: RgbaBuffer, size: number, brightness: number, hue: number): RgbaBuffer {
  const e = edgeMap(src);
  const soft = gaussianBlur(src, Math.max(0.5, size / 6));
  const rad = (hue * Math.PI) / 180;
  const cr = 128 + 127 * Math.cos(rad);
  const cg = 128 + 127 * Math.cos(rad - (2 * Math.PI) / 3);
  const cb = 128 + 127 * Math.cos(rad + (2 * Math.PI) / 3);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const glow = Math.min(1, e[y * src.width + x] * 2.2) * (brightness / 100);
    return [mix(r, cr, glow), mix(g, cg, glow), mix(b, cb, glow)];
  });
}

export function paintDaubs(src: RgbaBuffer, size: number, type: number, sharpness: number): RgbaBuffer {
  const smeared = directionalSmear(src, type === 0 ? 0 : type === 1 ? 45 : -45, Math.max(1, size / 2));
  const k = sharpness / 100;
  return mapPixels(smeared, (_r, _g, _b, _a, x, y) => {
    const i = (y * src.width + x) * 4;
    return [
      mix(smeared.data[i], src.data[i], k * 0.4),
      mix(smeared.data[i + 1], src.data[i + 1], k * 0.4),
      mix(smeared.data[i + 2], src.data[i + 2], k * 0.4),
    ];
  });
}

export function paletteKnife(src: RgbaBuffer, size: number, detail: number, softness: number): RgbaBuffer {
  const smeared = directionalSmear(src, 30, Math.max(1, size / 2));
  return mapPixels(smeared, (r, g, b, _a) => {
    const v = 1 + (detail - 3) / 20;
    const k = mix(1, v, 1 - softness / 100);
    return [posterizeValue(r * k, 8), posterizeValue(g * k, 8), posterizeValue(b * k, 8)];
  });
}

export function plasticWrap(src: RgbaBuffer, highlight: number, detail: number, smoothness: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.4, smoothness / 10));
  const e = edgeMap(soft);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const h = Math.min(1, e[y * src.width + x] * (detail / 50)) * (highlight / 100);
    return [r + (255 - r) * h * 0.7, g + (255 - g) * h * 0.7, b + (255 - b) * h * 0.7];
  });
}

export function posterEdges(src: RgbaBuffer, thickness: number, intensity: number, posterization: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, thickness / 4));
  const e = edgeMap(src);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const edge = e[y * src.width + x] * (intensity / 100);
    const k = 1 - Math.min(1, edge * 1.6);
    return [
      posterizeValue(r, posterization) * k,
      posterizeValue(g, posterization) * k,
      posterizeValue(b, posterization) * k,
    ];
  });
}

export function roughPastels(
  src: RgbaBuffer,
  length: number,
  detail: number,
  texture: number,
  scaling: number,
  relief: number,
): RgbaBuffer {
  const smeared = directionalSmear(src, 35, Math.max(1, length / 2));
  return mapPixels(smeared, (r, g, b, _a, x, y) => {
    const n = valueNoise(x / Math.max(2, scaling), y / Math.max(2, scaling), texture) - 0.5;
    const d = (n * relief) / 8;
    const k = 1 + detail / 400;
    return [r * k + d, g * k + d, b * k + d];
  });
}

export function smudgeStick(src: RgbaBuffer, length: number, highlight: number, intensity: number): RgbaBuffer {
  const smeared = directionalSmear(src, -30, Math.max(1, length / 2));
  return mapPixels(smeared, (r, g, b) => {
    const l = lum(r, g, b) / 255;
    const hi = l > 0.6 ? 1 + (highlight / 200) * (intensity / 100) : 1;
    return [r * hi, g * hi, b * hi];
  });
}

export function sponge(src: RgbaBuffer, size: number, definition: number, smoothness: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.4, smoothness / 12));
  const rand = rng(53);
  return mapPixels(soft, (r, g, b, _a) => {
    const n = rand();
    const hole = n < 0.18 ? 0.4 : 1;
    const k = mix(1, hole, Math.min(1, size / 16)) * (1 + definition / 500);
    return [r * k, g * k, b * k];
  });
}

export function underpainting(src: RgbaBuffer, size: number, coverage: number, texture: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.6, size / 5));
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const n = valueNoise(x / 5, y / 5, texture) * (coverage / 100);
    const k = 0.9 + n * 0.25;
    return [r * k, g * k, b * k];
  });
}

/* ═══════════════════════════ Sketch 素描 ═══════════════════════════ */

export function basRelief(src: RgbaBuffer, detail: number, smoothness: number, light: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 10));
  const e = edgeMap(soft);
  const rad = (light * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const e0 = e[y * src.width + x];
    const sx = Math.max(0, Math.min(src.width - 1, Math.round(x + dx * 2)));
    const sy = Math.max(0, Math.min(src.height - 1, Math.round(y + dy * 2)));
    const e1 = e[sy * src.width + sx];
    const shade = (e0 - e1) * (detail / 2);
    const k = 0.85 + shade;
    return [r * k, g * k, b * k];
  });
}

export function chalkCharcoal(src: RgbaBuffer, charcoalArea: number, chalkArea: number, pressure: number): RgbaBuffer {
  const rand = rng(61);
  return mapPixels(src, (r, g, b) => {
    const l = lum(r, g, b);
    const n = (rand() - 0.5) * (pressure / 8);
    if (l < charcoalArea * 1.6) return [30 + n, 30 + n, 30 + n];
    if (l > 255 - chalkArea * 1.2) return [240 + n, 240 + n, 240 + n];
    return [l * 0.7 + n, l * 0.7 + n, l * 0.7 + n];
  });
}

export function charcoal(src: RgbaBuffer, thickness: number, detail: number, balance: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, thickness / 6));
  const rand = rng(67);
  return mapPixels(soft, (r, g, b) => {
    const l = lum(r, g, b) / 255;
    const n = (rand() - 0.5) * (detail / 12);
    const k = clamp01(l * (1 + balance / 200) + n);
    const v = k * 220;
    return [v, v, v];
  });
}

export function chrome(src: RgbaBuffer, detail: number, smoothness: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 12));
  const e = edgeMap(soft);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const l = lum(r, g, b) / 255;
    const band = Math.sin((l * 4 + e[y * src.width + x] * (detail / 20)) * Math.PI);
    const v = 128 + band * 110;
    return [v, v, v];
  });
}

export function conteCrayon(src: RgbaBuffer, foreground: number, background: number, texture: number): RgbaBuffer {
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const l = lum(r, g, b);
    const n = valueNoise(x / 3, y / 3, texture);
    if (l < foreground * 1.8 + n * 30) return [45, 35, 30];
    if (l > background * 2.2 + n * 20) return [225, 215, 200];
    return [120 + n * 40, 90 + n * 30, 70 + n * 20];
  });
}

export function graphicPen(src: RgbaBuffer, length: number, balance: number, direction: number): RgbaBuffer {
  const angle = direction * 45;
  const smeared = directionalSmear(src, angle, Math.max(1, length / 2));
  return mapPixels(smeared, (r, g, b, _a, x, y) => {
    const l = lum(r, g, b);
    const line = Math.abs(Math.sin(((x + y) * Math.PI) / Math.max(2, length))) > 0.55 ? 1 : 0.25;
    const v = l < balance * 2.4 ? 20 : 235 * line + 20;
    return [v, v, v];
  });
}

export function notePaper(src: RgbaBuffer, balance: number, graininess: number, relief: number): RgbaBuffer {
  const soft = gaussianBlur(src, 0.6);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const n = (valueNoise(x / 2, y / 2, 83) - 0.5) * (graininess / 4);
    const l = lum(r, g, b);
    const k = l < balance * 2 ? 0.8 : 1;
    const v = l * k + n + relief / 10;
    return [v, v, v];
  });
}

export function photocopy(src: RgbaBuffer, detail: number, darkness: number): RgbaBuffer {
  const rand = rng(89);
  return mapPixels(src, (r, g, b) => {
    const l = lum(r, g, b);
    const n = (rand() - 0.5) * (detail / 5);
    const v = l + n < 255 - darkness * 2.1 ? 35 : 235;
    return [v, v, v];
  });
}

export function plaster(src: RgbaBuffer, balance: number, smoothness: number, light: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 12));
  const e = edgeMap(soft);
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const l = lum(r, g, b) / 255;
    const h = e[y * src.width + x] * (light / 100);
    const v = 128 + (l - balance / 100) * 120 + h * 80;
    return [v, v, v];
  });
}

export function reticulation(src: RgbaBuffer, density: number, foreground: number, background: number): RgbaBuffer {
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const edge = cellEdge(x, y, Math.max(2, 40 - density / 3), 97);
    const l = lum(r, g, b);
    const v = edge < 0.18 ? foreground * 2.2 : background * 2.2 + l * 0.15;
    return [v, v, v];
  });
}

export function stamp(src: RgbaBuffer, balance: number, smoothness: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 12));
  return mapPixels(soft, (r, g, b) => {
    const l = lum(r, g, b);
    const v = l < balance * 2.2 ? 25 : 230;
    return [v, v, v];
  });
}

export function tornEdges(src: RgbaBuffer, balance: number, smoothness: number, contrast: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 10));
  return mapPixels(soft, (r, g, b, _a, x, y) => {
    const n = (valueNoise(x / 4, y / 4, 101) - 0.5) * (contrast / 6);
    const l = lum(r, g, b) + n;
    const v = l < balance * 2.2 ? 20 : 235;
    return [v, v, v];
  });
}

export function waterPaper(src: RgbaBuffer, fiberLength: number, brightness: number, contrast: number): RgbaBuffer {
  const smeared = directionalSmear(src, 15, Math.max(1, fiberLength / 2));
  return mapPixels(smeared, (r, g, b, _a, x, y) => {
    const n = (valueNoise(x / 3, y / 6, 107) - 0.5) * (contrast / 5);
    const k = 0.9 + brightness / 500;
    return [r * k + n, g * k + n, b * k + n];
  });
}

/* ═══════════════════════════ Texture 纹理 ═══════════════════════════ */

export function craquelure(src: RgbaBuffer, spacing: number, depth: number, brightness: number): RgbaBuffer {
  const scale = Math.max(3, spacing);
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const edge = cellEdge(x, y, scale, 113);
    const crack = edge < 0.12 ? 1 - depth / 100 : 0;
    const k = 1 - crack * 0.7;
    return [r * k + crack * brightness * 0.6, g * k + crack * brightness * 0.6, b * k + crack * brightness * 0.6];
  });
}

export function mosaicTiles(src: RgbaBuffer, size: number, grout: number, lighten: boolean): RgbaBuffer {
  const tile = Math.max(2, size);
  const g = Math.max(0, grout);
  return mapPixels(src, (r, g0, b, _a, x, y) => {
    const inGrout = x % tile < g || y % tile < g;
    if (!inGrout) return [r, g0, b];
    const v = lighten ? 235 : 30;
    return [v, v, v];
  });
}

export function stainedGlass(src: RgbaBuffer, cellSize: number, border: number, light: number): RgbaBuffer {
  const scale = Math.max(3, cellSize);
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const edge = cellEdge(x, y, scale, 127);
    const isBorder = edge < border / 100;
    const k = 0.75 + light / 200;
    if (isBorder) return [25, 25, 25];
    return [r * k, g * k, b * k];
  });
}

export function texturizer(
  src: RgbaBuffer,
  texture: number,
  scaling: number,
  relief: number,
  lightDir: number,
): RgbaBuffer {
  const rad = (lightDir * 45 * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  return mapPixels(src, (r, g, b, _a, x, y) => {
    const s = Math.max(2, scaling);
    // 大缩放时相邻像素常落在同一个噪声格，单纯做 n0-n1 会得到恒等图；
    // 因此叠一层高频颗粒，让默认参数也真的有纹理起伏。
    const n0 = valueNoise(x / s, y / s, texture);
    const n1 = valueNoise((x + dx * 9) / s, (y + dy * 9) / s, texture);
    const grain = valueNoise(x * 0.73, y * 0.73, texture + 31) - 0.5;
    const shade = (n0 - n1) * relief * 40 + grain * relief * 0.9;
    return [r + shade, g + shade, b + shade];
  });
}

/* ═══════════════════════════ Stylize / Distort ═══════════════════════════ */

export function glowingEdges(src: RgbaBuffer, width: number, brightness: number, smoothness: number): RgbaBuffer {
  const soft = gaussianBlur(src, Math.max(0.3, smoothness / 10));
  const e = edgeMap(soft);
  const glow = gaussianBlur(
    mapPixels(soft, (_r, _g, _b, _a, x, y) => {
      const v = Math.min(1, e[y * src.width + x] * 3) * 255;
      return [v, v, v];
    }),
    Math.max(0.5, width / 2),
  );
  return mapPixels(glow, (r, g, b) => {
    const v = Math.min(255, lum(r, g, b) * (brightness / 60));
    return [v, v, v];
  });
}

export function diffuseGlow(src: RgbaBuffer, graininess: number, glow: number, clear: number): RgbaBuffer {
  const blurred = gaussianBlur(src, Math.max(1, glow / 4));
  const rand = rng(131);
  return mapPixels(blurred, (r, g, b, _a, x, y) => {
    const i = (y * src.width + x) * 4;
    const n = (rand() - 0.5) * (graininess / 6);
    const t = Math.min(1, glow / 100) * (1 - clear / 150);
    const sr = 255 - ((255 - r) * (255 - src.data[i])) / 255;
    const sg = 255 - ((255 - g) * (255 - src.data[i + 1])) / 255;
    const sb = 255 - ((255 - b) * (255 - src.data[i + 2])) / 255;
    return [mix(src.data[i], sr, t) + n, mix(src.data[i + 1], sg, t) + n, mix(src.data[i + 2], sb, t) + n];
  });
}

export function oceanRipple(src: RgbaBuffer, size: number, magnitude: number): RgbaBuffer {
  const { width, height } = src;
  const out = cloneBuffer(src);
  const amp = Math.max(0, magnitude);
  const scale = Math.max(4, size);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = Math.round(x + Math.sin((y / scale) * Math.PI * 2) * amp * 0.5);
      const sy = Math.round(y + Math.cos((x / scale) * Math.PI * 2) * amp * 0.5);
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      const i = (y * width + x) * 4;
      const j = (sy * width + sx) * 4;
      out.data[i] = src.data[j];
      out.data[i + 1] = src.data[j + 1];
      out.data[i + 2] = src.data[j + 2];
    }
  }
  return out;
}

/* ═══════════════════════════ 参数补齐用的辅助 ═══════════════════════════ */

/** 给「半拉」滤镜补参数时复用：按强度在源图与另一张图之间插值。 */
export function blendBuffers(a: RgbaBuffer, b: RgbaBuffer, t: number): RgbaBuffer {
  const k = clamp01(t);
  const out = cloneBuffer(a);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = mix(a.data[i], b.data[i], k);
    out.data[i + 1] = mix(a.data[i + 1], b.data[i + 1], k);
    out.data[i + 2] = mix(a.data[i + 2], b.data[i + 2], k);
  }
  return out;
}

/** 轻量浮雕，供纹理/素描类复用。 */
export function relief(src: RgbaBuffer, angle: number, strength: number): RgbaBuffer {
  const rad = (angle * Math.PI) / 180;
  const k = [
    -Math.cos(rad), -Math.sin(rad), 0,
    -Math.sin(rad), 1, Math.sin(rad),
    0, Math.cos(rad), Math.cos(rad),
  ].map((v) => v * (strength / 100));
  k[4] = 1;
  return convolve3x3(src, k, 0, 128);
}
