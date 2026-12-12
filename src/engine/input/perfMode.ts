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
    if (v === "quality" || v === "fast" || v === "balanced") return v;
    /**
     * 第一次启动没有偏好时，别一律给「平衡」：
     * 4 核及以下 / 4GB 内存及以下的机器直接进「性能优先」，
     * 否则笔刷和选区一交互就掉到个位数帧率（学校机、老笔记本很常见）。
     */
    const cores = navigator.hardwareConcurrency ?? 8;
    const mem =
      (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    return cores <= 4 || mem <= 4 ? "fast" : "balanced";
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
