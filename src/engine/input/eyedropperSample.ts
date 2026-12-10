/**
 * 吸管取样大小（PS 的「取样大小」）。
 *
 * 点取样对噪点/半透明边很不友好，专业修图基本都用 3x3 或 5x5 平均。
 * 这里只存一个数字，热路径读模块级缓存，避免每次取色都碰 localStorage。
 */

export const SAMPLE_SIZES = [1, 3, 5, 11, 51, 101] as const;

const KEY = "strata.eyedropper.sample";
const DEFAULT_SIZE = 1;

let cached: number | null = null;

function readStored(): number {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SIZE;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_SIZE;
    return SAMPLE_SIZES.includes(n as (typeof SAMPLE_SIZES)[number]) ? n : DEFAULT_SIZE;
  } catch {
    return DEFAULT_SIZE;
  }
}

export function getSampleSize(): number {
  if (cached === null) cached = readStored();
  return cached;
}

export function setSampleSize(n: number): number {
  const v = SAMPLE_SIZES.includes(n as (typeof SAMPLE_SIZES)[number]) ? n : DEFAULT_SIZE;
  cached = v;
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    /* 存储不可用就只用内存值 */
  }
  window.dispatchEvent(new CustomEvent("strata:eyedropper-sample", { detail: v }));
  return v;
}

export function sampleLabel(n: number): string {
  return n <= 1 ? "点取样" : `${n} × ${n} 平均`;
}
