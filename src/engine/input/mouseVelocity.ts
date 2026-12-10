/**
 * 鼠标「运笔速度 → 笔压」映射。
 *
 * 没有数位板的机器上，鼠标落在画布上永远只有 0.5 一个压力值 ——
 * 画出来的线是一根等宽的棍子，这就是「用着不舒服」最直接的来源。
 * 这里按 PS 用户熟悉的习惯做补偿：运笔越快，笔压越小（线越细）；
 * 慢速描线时压力接近满值，用来压出线条的起落。
 *
 * 只在 pointerType === "mouse" 时参与，笔和触摸一律走原始压力。
 */

/** 手感参数，全部可调但都有保守默认值。 */
export interface VelocityOptions {
  /** 认为「已经在快画」的速度（px/ms）。1.15 约等于一秒扫过 1150px。 */
  maxSpeed: number;
  /** 最快时的压力下限（相对满压）。0.28 还留得住线，不会断成虚点。 */
  minFactor: number;
  /** 平滑系数：越小越稳、越大越跟手。0.28 是折中。 */
  response: number;
}

const DEFAULTS: VelocityOptions = { maxSpeed: 1.15, minFactor: 0.28, response: 0.28 };
const STORAGE_KEY = "strata.mouse.velocity";

let opts: VelocityOptions = { ...DEFAULTS };
let enabled = true;
let lastX = 0;
let lastY = 0;
let lastT = 0;
let smoothed = 0.8;
let primed = false;
/** 上一笔结束后到下一次落笔之间的间隔超过 120ms 就重新起手（不然会继承上一笔尾巴的速度）。 */
let lastLeave = 0;

function load(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return;
    if (raw === "0") enabled = false;
    else if (raw === "1") enabled = true;
  } catch {
    /* 隐私模式下 localStorage 可能抛错，用默认值就行 */
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    /* 同上 */
  }
}

load();

export function velocityEnabled(): boolean {
  return enabled;
}

export function setVelocityEnabled(on: boolean): void {
  enabled = on;
  persist();
}

export function velocityOptions(): VelocityOptions {
  return { ...opts };
}

export function setVelocityOptions(next: Partial<VelocityOptions>): void {
  opts = { ...opts, ...next };
}

/** 落笔时调用：清掉速度历史，从「中速起笔」开始，避免第一段突然爆粗或爆细。 */
export function resetVelocityPressure(): void {
  primed = false;
  smoothed = 0.8;
}

/** 抬笔时调用：记下时间，用于下一笔的冷启动判断。 */
export function releaseVelocityPressure(now = performance.now()): void {
  lastLeave = now;
}

/**
 * 取当前样本的模拟压力。
 *
 * @param x 屏幕 x
 * @param y 屏幕 y
 * @param t 事件时间戳（毫秒，单调）
 * @param now 当前时刻，仅用于判断两次落笔之间的冷却
 */
export function velocityPressure(x: number, y: number, t: number, now = performance.now()): number {
  if (!enabled) return 0.5;
  if (!primed) {
    primed = true;
    lastX = x;
    lastY = y;
    lastT = t;
    smoothed = 0.8;
    return 0.8;
  }
  const dt = t - lastT;
  const dist = Math.hypot(x - lastX, y - lastY);
  lastX = x;
  lastY = y;
  lastT = t;
  // dt<=0 或时间戳跳变（部分环境 timeStamp 与 performance.now 不同源）时按 1ms 处理
  const spd = dist / Math.max(0.35, dt);
  const norm = Math.max(0, Math.min(1, spd / opts.maxSpeed));
  const target = 1 - norm * (1 - opts.minFactor);
  smoothed += (target - smoothed) * opts.response;
  // 长空隙（悬停后再画）自动回到中压，别让停笔那一下的残留速度带偏
  if (now - lastLeave > 120 && dist < 0.8) smoothed += (0.8 - smoothed) * 0.5;
  return Math.max(0, Math.min(1, smoothed));
}
