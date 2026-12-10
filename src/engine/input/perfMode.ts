/**
 * 合成性能模式（首选项 > 性能）。
 *
 * 画布在「交互中」会自动降采样盖住延迟（CAP_STEPS 五档）。这里给用户
 * 一个总开关：愿意为了画面完整度忍受一点延迟，还是宁可糊一点也要跟手。
 * floor 是允许降到的最低档位索引（0 = 18%，4 = 78%）。
 */

export type PerfMode = "quality" | "balanced" | "fast";

const KEY = "strata.perf.mode";

const FLOOR: Record<PerfMode, number> = {
  quality: 3, // 最糙只到 55%，优先画面完整
  balanced: 1, // 可以降到 26%
  fast: -1, // 一路降到 18%，优先跟手
};

let cached: PerfMode | null = null;

function read(): PerfMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "quality" || v === "fast" || v === "balanced" ? v : "balanced";
  } catch {
    return "balanced";
  }
}

export function getPerfMode(): PerfMode {
  if (cached === null) cached = read();
  return cached;
}

export function setPerfMode(m: PerfMode): PerfMode {
  cached = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* 仅内存 */
  }
  return m;
}

/** 该模式允许降到的最低降级档（-1 表示无下限，可取到 0） */
export function perfFloor(): number {
  return FLOOR[getPerfMode()];
}

export function perfModeLabel(m: PerfMode): string {
  return m === "quality" ? "质量优先" : m === "fast" ? "性能优先" : "平衡";
}
