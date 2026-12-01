/**
 * 色阶对话框「自动 / 选项 / 载入 / 存储」四件套的真内核。
 *
 * 这里不碰 DOM：直方图由 UI 算好传进来，返回的是可以直接灌进调整参数的
 * patch。PS 的同名设置里，算法、两端剪切量、三个目标颜色都会改变自动结果，
 * 所以这四项都真的参与计算，不做摆设。
 */

export interface AutoCorrectionOptions {
  /** luminance = 三通道合并量一张；perChannel = 每个通道各量各的 */
  algorithm: "luminance" | "perChannel";
  /** 阴影端丢弃的百分比（0–10） */
  clipShadow: number;
  /** 高光端丢弃的百分比（0–10） */
  clipHighlight: number;
  /** 自动调整后的目标暗调 / 中间调 / 高光（#rrggbb） */
  targetShadow: string;
  targetMid: string;
  targetHighlight: string;
}

export const DEFAULT_AUTO_CORRECTION: AutoCorrectionOptions = {
  algorithm: "luminance",
  clipShadow: 0.1,
  clipHighlight: 0.1,
  targetShadow: "#000000",
  targetMid: "#808080",
  targetHighlight: "#ffffff",
};

const STORAGE_KEY = "strata.levels.autoCorrection";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const rgbOf = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const colorLuma = (hex: string): number => {
  const [r, g, b] = rgbOf(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
};

export function loadAutoCorrection(): AutoCorrectionOptions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUTO_CORRECTION };
    const v = JSON.parse(raw) as Partial<AutoCorrectionOptions>;
    return {
      algorithm: v.algorithm === "perChannel" ? "perChannel" : "luminance",
      clipShadow: clamp(Number(v.clipShadow) || 0, 0, 10),
      clipHighlight: clamp(Number(v.clipHighlight) || 0, 0, 10),
      targetShadow: typeof v.targetShadow === "string" ? v.targetShadow : "#000000",
      targetMid: typeof v.targetMid === "string" ? v.targetMid : "#808080",
      targetHighlight: typeof v.targetHighlight === "string" ? v.targetHighlight : "#ffffff",
    };
  } catch {
    return { ...DEFAULT_AUTO_CORRECTION };
  }
}

export function saveAutoCorrection(opt: AutoCorrectionOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(opt));
  } catch {
    /* 隐私模式 / 存储满：本次会话仍然生效 */
  }
}

/** UI 传进来的直方图形状（HistogramPanel::HistStats 的只读子集）。 */
export interface LevelsHistogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  lum: Uint32Array;
  pixels: number;
}

function lowCut(hist: Uint32Array, pct: number): number {
  if (!hist || hist.length < 256) return 0;
  const goal = Math.max(1, (hist.reduce((a, b) => a + b, 0) * pct) / 100);
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= goal) return v;
  }
  return 255;
}

function highCut(hist: Uint32Array, pct: number): number {
  if (!hist || hist.length < 256) return 255;
  const goal = Math.max(1, (hist.reduce((a, b) => a + b, 0) * pct) / 100);
  let acc = 0;
  for (let v = 255; v >= 0; v -= 1) {
    acc += hist[v];
    if (acc >= goal) return v;
  }
  return 0;
}

/**
 * 按自动校正选项从直方图求色阶参数。
 *
 * 目标暗调 / 高光限制黑白场的落点；目标中间调决定灰度系数（把实测均值拉向
 * 目标亮度）。默认三色是纯黑 / 中灰 / 纯白，此时就是标准的「按剪切量拉满」。
 */
export function autoLevelsFromHistogram(
  hist: LevelsHistogram,
  opt: AutoCorrectionOptions,
  channelMode: boolean,
): Record<string, number> {
  const floor = clamp(Math.round(colorLuma(opt.targetShadow)), 0, 254);
  const ceil = clamp(Math.round(colorLuma(opt.targetHighlight)), 1, 255);
  let mean = 128;
  if (hist.lum && hist.pixels > 0) {
    let sum = 0;
    for (let v = 0; v < 256; v += 1) sum += v * hist.lum[v];
    mean = sum / hist.pixels;
  }
  const targetMid = colorLuma(opt.targetMid);
  const gamma = clamp(Math.round(((targetMid + 1) / (mean + 1)) * 100), 10, 300);

  const solve = (h: Uint32Array): [number, number] => {
    const lo = clamp(lowCut(h, opt.clipShadow), floor, 254);
    const hi = clamp(highCut(h, opt.clipHighlight), Math.max(1, lo + 1), Math.max(1, ceil));
    return [lo, hi];
  };

  if (channelMode) {
    const out: Record<string, number> = {};
    for (const c of ["r", "g", "b"] as const) {
      const [lo, hi] = solve(hist[c]);
      out[`${c}Black`] = lo;
      out[`${c}White`] = hi;
      out[`${c}Gamma`] = gamma;
    }
    return out;
  }
  const [lo, hi] = solve(hist.lum);
  return { inBlack: lo, inWhite: hi, gamma };
}

/* -------------------------------------------------------- 色阶预设文件 */

export const LEVELS_EXTENSION = "levels";

export interface LevelsPresetFile {
  format: "strata-levels";
  version: 1;
  id: string;
  params: Record<string, number>;
}

export function serializeLevels(id: string, params: Record<string, number>): string {
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (Number.isFinite(v)) clean[k] = v;
  }
  const file: LevelsPresetFile = { format: "strata-levels", version: 1, id, params: clean };
  return JSON.stringify(file, null, 2);
}

export function parseLevels(text: string): LevelsPresetFile | null {
  try {
    const v = JSON.parse(text) as LevelsPresetFile;
    if (!v || v.format !== "strata-levels" || v.version !== 1) return null;
    if (!v.params || typeof v.params !== "object") return null;
    const params: Record<string, number> = {};
    for (const [k, n] of Object.entries(v.params)) {
      if (typeof n === "number" && Number.isFinite(n)) params[k] = n;
    }
    return { format: "strata-levels", version: 1, id: String(v.id ?? "levels"), params };
  } catch {
    return null;
  }
}
