/**
 * 数位笔输入的统一抽象（跨 Windows / macOS / Linux / Android 共用）。
 *
 * 目标：不管笔是从 PointerEvent 来的、从原生 Wintab / NSEvent / XInput2 来的，
 * 还是开发机上的「虚拟数位板」，到了这一层都是同一种 `InputSample`。
 * 上层（落笔内核、诊断面板、录制回放）只认这一种结构，不再各写一套。
 *
 * 本文件全部是纯函数 / 纯类：不碰 DOM（能力探测除外），方便单测。
 */

/** 输入来源。virtual 只出现在开发与自检里。 */
export type InputSource = "pen" | "touch" | "mouse" | "virtual";

/** 一次输入采样（文档无关，屏幕坐标由上层换算）。 */
export interface InputSample {
  x: number;
  y: number;
  /** 0–1，已归一化并去掉死区 */
  pressure: number;
  /** -90…90 度 */
  tiltX: number;
  /** -90…90 度 */
  tiltY: number;
  /** 0…359 度，笔杆自转 */
  twist: number;
  /** PointerEvent.buttons 位图 */
  buttons: number;
  /** 笔尾当橡皮用 */
  eraser: boolean;
  /** 悬停（未落笔） */
  hover: boolean;
  /** 采样时刻（毫秒，单调时钟） */
  timeMs: number;
  source: InputSource;
  /** 递增序号；虚拟板与原生通道用它算丢包 */
  seq: number;
}

/** 当前环境能拿到什么。 */
export interface InputCapabilities {
  /** pointerrawupdate 是否可用（Chromium 系支持，Safari 不支持） */
  rawUpdate: boolean;
  /** getCoalescedEvents 是否可用 */
  coalesced: boolean;
  /** PointerEvent 是否带 pressure（有笔也不一定有，得实测） */
  pressure: boolean;
  tilt: boolean;
  twist: boolean;
}

export const PRESSURE_DEADZONE = 0.004;

/** 压感归一 + 死区。不同板 1024/2048/4096/8192 级都先落进 0–1 再统一处理。 */
export function normalizePressure(raw: number, deadzone = PRESSURE_DEADZONE): number {
  if (!Number.isFinite(raw)) return 0;
  const v = Math.max(0, Math.min(1, raw));
  if (v <= deadzone) return 0;
  return (v - deadzone) / (1 - deadzone);
}

/** 取中位数（起笔稳定用：头几个样本常常抖）。 */
export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 起笔稳定窗口：把落笔前 N 个样本压感的噪声压掉。 */
export class PressureSettler {
  private buf: number[] = [];

  constructor(private readonly window = 3) {}

  push(p: number): number {
    this.buf.push(p);
    if (this.buf.length > this.window) this.buf.shift();
    return median(this.buf);
  }

  reset(): void {
    this.buf = [];
  }
}

/** 运行时能力探测。没有 window 时（单测 / node）一律返回 false。 */
export function detectCapabilities(w?: Window | null): InputCapabilities {
  const win = w ?? (typeof window !== "undefined" ? window : null);
  if (!win) {
    return { rawUpdate: false, coalesced: false, pressure: false, tilt: false, twist: false };
  }
  return {
    rawUpdate: "onpointerrawupdate" in win,
    coalesced: typeof (win as unknown as { PointerEvent?: { prototype?: object } }).PointerEvent !== "undefined",
    pressure: "PointerEvent" in win,
    tilt: "PointerEvent" in win,
    twist: "PointerEvent" in win,
  };
}

/** 把 pointer 事件转成统一采样。坐标用屏幕坐标，由上层做视图换算。 */
export function sampleFromPointer(
  ev: {
    clientX: number;
    clientY: number;
    pressure?: number;
    tiltX?: number;
    tiltY?: number;
    twist?: number;
    buttons?: number;
    pointerType?: string;
  },
  seq: number,
  now: number,
): InputSample {
  const pointerType = ev.pointerType ?? "mouse";
  const pressure = normalizePressure(ev.pressure ?? 0);
  return {
    x: ev.clientX,
    y: ev.clientY,
    pressure,
    tiltX: clamp(ev.tiltX ?? 0, -90, 90),
    tiltY: clamp(ev.tiltY ?? 0, -90, 90),
    twist: clamp(ev.twist ?? 0, 0, 359),
    buttons: ev.buttons ?? 0,
    eraser: ((ev.buttons ?? 0) & 32) !== 0,
    hover: pressure === 0 && (ev.buttons ?? 0) === 0,
    timeMs: now,
    source: pointerType === "pen" ? "pen" : pointerType === "touch" ? "touch" : "mouse",
    seq,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 实时统计：采样率、延迟、抖动、丢包。诊断面板与录制回放共用。 */
export interface InputStats {
  /** 最近 1 秒的采样率 */
  hz: number;
  /** 最近一条的端到端延迟（timeMs → now） */
  latencyMs: number;
  /** 最近 1 秒内相邻样本时间差的标准差（毫秒） */
  jitterMs: number;
  /** 累计样本数 */
  samples: number;
  /** 序号断层总数（丢包） */
  gaps: number;
}

export class InputMeter {
  private times: number[] = [];
  private lastSeq = -1;
  private gaps = 0;
  private total = 0;
  private lastLatency = 0;

  push(s: InputSample, now = performance.now()): void {
    this.total += 1;
    this.times.push(now);
    if (this.times.length > 240) this.times.shift();
    this.lastLatency = Math.max(0, now - s.timeMs);
    if (this.lastSeq >= 0 && s.seq > this.lastSeq + 1) this.gaps += s.seq - this.lastSeq - 1;
    this.lastSeq = s.seq;
  }

  reset(): void {
    this.times = [];
    this.lastSeq = -1;
    this.gaps = 0;
    this.total = 0;
    this.lastLatency = 0;
  }

  get stats(): InputStats {
    const t = this.times;
    let hz = 0;
    let jitter = 0;
    if (t.length > 1) {
      const span = (t[t.length - 1] - t[0]) / 1000;
      hz = span > 0 ? Math.round((t.length - 1) / span) : 0;
      const diffs: number[] = [];
      for (let i = 1; i < t.length; i += 1) diffs.push(t[i] - t[i - 1]);
      const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const varr = diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / diffs.length;
      jitter = Math.sqrt(varr);
    }
    return {
      hz,
      latencyMs: Math.round(this.lastLatency * 10) / 10,
      jitterMs: Math.round(jitter * 10) / 10,
      samples: this.total,
      gaps: this.gaps,
    };
  }
}

/** 虚拟数位板：没有真板时，用 200Hz 的合成样本把整条链路跑起来。 */
export interface VirtualTabletOptions {
  hz?: number;
  durationMs?: number;
  /** 起始时间（默认 performance.now） */
  t0?: number;
  /** 轨迹中心与幅度（屏幕坐标） */
  origin?: { x: number; y: number };
  radius?: number;
}

export function* virtualTabletStream(opts: VirtualTabletOptions = {}): Generator<InputSample> {
  const hz = Math.max(30, Math.min(1000, opts.hz ?? 200));
  const duration = Math.max(100, opts.durationMs ?? 10000);
  const t0 = opts.t0 ?? 0;
  const origin = opts.origin ?? { x: 600, y: 400 };
  const radius = opts.radius ?? 160;
  const step = 1000 / hz;
  const n = Math.round(duration / step);
  for (let i = 0; i <= n; i += 1) {
    const t = i * step;
    const phase = (i / n) * Math.PI * 2;
    // 压感做成「落笔→加压→收笔」的钟形，方便看粗细渐变是否连续
    const pressure = 0.06 + 0.82 * Math.abs(Math.sin(phase));
    yield {
      x: origin.x + Math.cos(phase * 2) * radius,
      y: origin.y + Math.sin(phase * 3) * radius * 0.5,
      pressure,
      tiltX: Math.round(Math.sin(phase) * 35),
      tiltY: Math.round(Math.cos(phase) * 25),
      twist: Math.round((phase * 90) % 360),
      buttons: 1,
      eraser: false,
      hover: false,
      timeMs: t0 + t,
      source: "virtual",
      seq: i,
    };
  }
}

/** 录制文件（标准 JSON，不造私有后缀）。 */
export interface PenRecording {
  app: "strata";
  kind: "pen-recording";
  version: 1;
  hz: number;
  takenAt: string;
  samples: InputSample[];
}

export function toRecording(samples: InputSample[], hz: number): PenRecording {
  return {
    app: "strata",
    kind: "pen-recording",
    version: 1,
    hz: Math.round(hz),
    takenAt: new Date().toISOString(),
    samples,
  };
}

/** 解析录制文件，字段不全或版本不认识就返回 null（绝不半信半疑地吃）。 */
export function parseRecording(text: string): PenRecording | null {
  try {
    const raw = JSON.parse(text) as Partial<PenRecording>;
    if (raw.app !== "strata" || raw.kind !== "pen-recording" || raw.version !== 1) return null;
    if (!Array.isArray(raw.samples) || !raw.samples.length) return null;
    const ok = raw.samples.every(
      (s) =>
        typeof s?.x === "number" &&
        typeof s?.y === "number" &&
        typeof s?.pressure === "number" &&
        Number.isFinite(s.timeMs) &&
        typeof s.seq === "number",
    );
    if (!ok) return null;
    return raw as PenRecording;
  } catch {
    return null;
  }
}

/**
 * 后端选择：原生通道 > rawupdate > pointer > virtual。
 * 现阶段原生通道还没接（Wintab / NSEvent / XInput2 在后续刀里上），
 * 这里先把优先级和降级写死，接的时候只替换最上面一档。
 */
export type InputBackend = "native" | "raw" | "pointer" | "virtual";

export function pickBackend(caps: InputCapabilities, force?: InputBackend): InputBackend {
  if (force) return force;
  if (caps.rawUpdate) return "raw";
  return "pointer";
}
