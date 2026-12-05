/**
 * 玻璃 / 长虹玻璃 / 外部置换图滤镜内核。
 *
 * 教程里的「长虹玻璃（竖条纹压花玻璃）」和「毛玻璃」都不是靠换图层样式能做的：
 * 它们要按一张纹理场对原图像素做位移，再把纹理场平滑到刚好能看出折射又糊得自然。
 * 这里全部是纯函数，不碰 DOM，测试可直接跑字节数组。
 *
 * 纹理场统一返回 [-1, 1]；0（128 灰）不位移，与 PS 置换图语义一致。
 */
import { cloneBuffer, makeBuffer, sampleBilinear, valueNoise, type RgbaBuffer } from "./kernels";

/* ------------------------------------------------------------ 外部纹理图 */

interface RegisteredMap {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  name: string;
}

/**
 * 用户从弹窗载入的纹理 / 置换图。id 从 1 开始，0 保留给「程序生成」。
 * 存在模块级原因是 FilterDef.apply 只收数值参数 —— 和 PS 的置换图对话框
 * 选好文件再点确定是同一件事，滤镜栈落盘时记 id 即可。
 */
const maps = new Map<number, RegisteredMap>();
let nextMapId = 1;

export function registerTextureMap(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  name = "置换图",
): number {
  const id = nextMapId;
  nextMapId += 1;
  maps.set(id, { data: new Uint8ClampedArray(data), width, height, name });
  return id;
}

export function getTextureMap(id: number): RegisteredMap | undefined {
  return maps.get(id);
}

export function textureMapName(id: number): string | null {
  return maps.get(id)?.name ?? null;
}

/* ------------------------------------------------------------ 通用工具 */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 可复现的块哈希：纹理「块」和「微晶体」用。 */
function hash2(x: number, y: number, seed: number): number {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** 把 [-1,1] 的纹理场做可分离盒式平滑；radius 越大越平滑。 */
function smoothField(field: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return field;
  const tmp = new Float32Array(field.length);
  const out = new Float32Array(field.length);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += field[y * w + clamp(k, 0, w - 1)];
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / win;
      sum -= field[y * w + clamp(x - r, 0, w - 1)];
      sum += field[y * w + clamp(x + r + 1, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += tmp[clamp(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / win;
      sum -= tmp[clamp(y - r, 0, h - 1) * w + x];
      sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x];
    }
  }
  return out;
}

/**
 * 生成玻璃纹理场。
 * kind: 0=块 1=画布 2=毛面 3=微晶体 4=载入的纹理图（mapId）。
 * 返回 [-1,1]，0 = 128 灰 = 不位移。
 */
function glassField(
  w: number,
  h: number,
  kind: number,
  scale: number,
  mapId: number,
): Float32Array {
  const out = new Float32Array(w * h);
  const z = 100 / Math.max(25, scale);
  if (kind === 0) {
    const cell = Math.max(4, Math.round(20 * z));
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = hash2(Math.floor((x * z) / cell), Math.floor((y * z) / cell), 11);
        out[y * w + x] = v * 2 - 1;
      }
    }
    return out;
  }
  if (kind === 1) {
    // 画布：经纬交织，横竖两组正弦相乘，再做一点噪点打破过于规则的网格。
    const period = Math.max(3, 11 * z);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const u = (x * z) / period;
        const v = (y * z) / period;
        const weave = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const n = valueNoise(x * z / 5, y * z / 5, 23) - 0.5;
        out[y * w + x] = clamp(weave * 0.85 + n * 0.3, -1, 1);
      }
    }
    return out;
  }
  if (kind === 2) {
    // 毛面：多倍频噪声，细颗粒叠在低频起伏上。
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const a = valueNoise((x * z) / 26, (y * z) / 26, 5);
        const b = valueNoise((x * z) / 9, (y * z) / 9, 17);
        const c = valueNoise((x * z) / 3, (y * z) / 3, 31);
        out[y * w + x] = clamp((a - 0.5) * 1.2 + (b - 0.5) * 0.6 + (c - 0.5) * 0.25, -1, 1);
      }
    }
    return out;
  }
  if (kind === 3) {
    // 微晶体：小格内取一个随机晶核，按到晶核的距离做圆顶形隆起。
    const cell = Math.max(5, Math.round(14 * z));
    for (let y = 0; y < h; y += 1) {
      const cy = Math.floor((y * z) / cell);
      for (let x = 0; x < w; x += 1) {
        const cx = Math.floor((x * z) / cell);
        const px = (cx + 0.25 + hash2(cx, cy, 41) * 0.5) * cell / z;
        const py = (cy + 0.25 + hash2(cx, cy, 43) * 0.5) * cell / z;
        const d = Math.hypot(x - px, y - py) / (cell / z / 2);
        out[y * w + x] = d >= 1 ? -1 : 1 - 2 * d * d;
      }
    }
    return out;
  }
  const map = getTextureMap(mapId);
  if (!map) return out;
  for (let y = 0; y < h; y += 1) {
    const my = clamp(Math.floor((y / Math.max(1, h - 1)) * (map.height - 1)), 0, map.height - 1);
    for (let x = 0; x < w; x += 1) {
      const mx = clamp(Math.floor((x / Math.max(1, w - 1)) * (map.width - 1)), 0, map.width - 1);
      const o = (my * map.width + mx) * 4;
      // 和 PS 一样：红通道管水平、绿通道管垂直，128 灰不位移。
      const luma = 0.299 * map.data[o] + 0.587 * map.data[o + 1] + 0.114 * map.data[o + 2];
      out[y * w + x] = clamp((luma - 128) / 128, -1, 1);
    }
  }
  return out;
}

/** 按纹理场位移采样；edge=1 折回（环绕），否则重复边缘像素。 */
function warpByField(src: RgbaBuffer, fx: Float32Array, fy: Float32Array, wrap: boolean): RgbaBuffer {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const sx = x + fx[i];
      const sy = y + fy[i];
      const o = i * 4;
      if (wrap) {
        const wx = ((Math.round(sx) % w) + w) % w;
        const wy = ((Math.round(sy) % h) + h) % h;
        const from = (wy * w + wx) * 4;
        out.data[o] = src.data[from];
        out.data[o + 1] = src.data[from + 1];
        out.data[o + 2] = src.data[from + 2];
        out.data[o + 3] = src.data[from + 3];
      } else {
        sampleBilinear(src, sx, sy, out.data, o);
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------ 玻璃 */

/**
 * PS「滤镜库 > 扭曲 > 玻璃」：扭曲度、平滑度、纹理、缩放、反相。
 * 位移量按纹理场分别给 x/y 一个不同相位的偏移，避免整块像素一起平移。
 */
export function glass(
  src: RgbaBuffer,
  distortion: number,
  smoothness: number,
  texture: number,
  scale: number,
  invert: number,
  mapId: number,
): RgbaBuffer {
  const { width: w, height: h } = src;
  const field = glassField(w, h, texture, scale, mapId);
  const smooth = smoothField(field, w, h, (smoothness - 1) * 0.6);
  const sign = invert ? -1 : 1;
  const amount = (clamp(distortion, 0, 100) / 100) * Math.min(w, h) * 0.06;
  if (amount <= 0) return cloneBuffer(src);
  const fx = new Float32Array(w * h);
  const fy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      fx[i] = sign * smooth[i] * amount;
      fy[i] = sign * smooth[(w - 1 - x) + y * w] * amount * 0.7;
    }
  }
  return warpByField(src, fx, fy, false);
}

/**
 * 长虹玻璃（竖条纹压花玻璃）：沿条纹法线做正弦位移，边缘加轻微折射抖动。
 * direction: 0=竖条纹（横向折射）1=横条纹 2=斜向 45°。
 */
export function reedGlass(
  src: RgbaBuffer,
  spacing: number,
  distortion: number,
  smoothness: number,
  direction: number,
  jitter: number,
): RgbaBuffer {
  const { width: w, height: h } = src;
  const period = Math.max(4, spacing);
  const amount = (clamp(distortion, 0, 100) / 100) * period * 0.55;
  const rough = clamp(jitter, 0, 100) / 100;
  const fx = new Float32Array(w * h);
  const fy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const pos = direction === 1 ? y : direction === 2 ? (x + y) * 0.7071 : x;
      const wave = Math.sin((pos / period) * Math.PI * 2);
      const fine = valueNoise(x / 7, y / 7, 67) - 0.5;
      const v = wave + fine * rough;
      if (direction === 1) {
        fx[i] = fine * rough * amount * 0.3;
        fy[i] = v * amount;
      } else if (direction === 2) {
        fx[i] = v * amount * 0.7071;
        fy[i] = v * amount * 0.7071;
      } else {
        fx[i] = v * amount;
        fy[i] = fine * rough * amount * 0.3;
      }
    }
  }
  const gx = smoothField(fx, w, h, smoothness * 0.6);
  const gy = smoothField(fy, w, h, smoothness * 0.6);
  return warpByField(src, gx, gy, false);
}

/* ------------------------------------------------------------ 外部置换图 */

/**
 * PS「置换」完整语义：红通道 → 水平、绿通道 → 垂直，128 灰不动。
 * fit=0 伸展以适合（把图缩放到图层大小）；fit=1 拼贴（按原尺寸重复）。
 * edge=1 折回；edge=0 重复边缘像素。mapId=0 时退回程序生成的三种图。
 */
export function displaceWithMap(
  src: RgbaBuffer,
  hAmount: number,
  vAmount: number,
  mode: number,
  edge: number,
  mapId: number,
  fit: number,
): RgbaBuffer {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const map = getTextureMap(mapId);
  const wrap = edge === 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let dx: number;
      let dy: number;
      if (map) {
        const mx = fit === 0
          ? Math.min(map.width - 1, Math.floor((x / Math.max(1, w - 1)) * (map.width - 1)))
          : x % map.width;
        const my = fit === 0
          ? Math.min(map.height - 1, Math.floor((y / Math.max(1, h - 1)) * (map.height - 1)))
          : y % map.height;
        const o = (my * map.width + mx) * 4;
        dx = ((map.data[o] - 128) / 255) * hAmount;
        dy = ((map.data[o + 1] - 128) / 255) * vAmount;
      } else {
        // 程序生成图沿用旧语义：同一个标量推两个方向。
        const cell = 32;
        const m = mode === 1
          ? valueNoise(x / 24, y / 24, 3) - 0.5
          : mode === 2
            ? Math.sin(
                Math.hypot(x / Math.max(1, w - 1) - 0.5, y / Math.max(1, h - 1) - 0.5) * Math.PI * 4,
              ) * 0.5
            : (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 0.5 : -0.5;
        dx = m * hAmount;
        dy = m * vAmount;
      }
      const sx = x + dx;
      const sy = y + dy;
      const o = (y * w + x) * 4;
      if (wrap) {
        const wx = ((Math.round(sx) % w) + w) % w;
        const wy = ((Math.round(sy) % h) + h) % h;
        const from = (wy * w + wx) * 4;
        out.data[o] = src.data[from];
        out.data[o + 1] = src.data[from + 1];
        out.data[o + 2] = src.data[from + 2];
        out.data[o + 3] = src.data[from + 3];
      } else {
        sampleBilinear(src, sx, sy, out.data, o);
      }
    }
  }
  return out;
}
