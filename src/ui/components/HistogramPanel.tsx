/**
 * 直方图面板（对齐 PhotoCraft 的 rgb_histogram.rs / PS 的直方图面板）。
 *
 * 每次合成结果变化（面板 version 前进）就重算一次 256 桶的 R/G/B/明度
 * 分布，画成叠加式柱状图；大图按固定步长抽样，采样量封顶，不卡 UI。
 * 通道可切：颜色（RGB 三通道叠加）/ 明度 / R / G / B。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { zh } from "../../i18n";
import { useFrameVersion } from "../panelTick";
import { computeVectorscope, srgbToLab, type ScopeBins } from "../../engine/scopes";
import "./HistogramPanel.css";

type Channel = "colors" | "luminosity" | "r" | "g" | "b";

/** 直方图面板里的色彩取样器读数（PS 的色彩取样器工具）。 */
export interface ColorSampler {
  /** 文档坐标 */
  x: number;
  y: number;
  /** 取样瞬间的回退读数（0–255）；有合成画布时面板每帧重新读取 */
  rgb: [number, number, number];
}

/**
 * 从最新合成画布重新读取每个取样点的像素。
 * PS 的取样器读数是活的：调色、画笔、滤镜一变就要跟着变，不能停留在点击那一刻。
 * 失败（画布不可读 / 跨域）时退回取样时存下的读数，不让面板闪空白。
 */
export function computeSamplerReadings(
  src: HTMLCanvasElement | null,
  samplers: readonly ColorSampler[],
): [number, number, number][] {
  const fallback = samplers.map((s) => [...s.rgb] as [number, number, number]);
  if (!src || src.width < 1 || src.height < 1 || samplers.length === 0) return fallback;
  const ctx = src.getContext("2d", { willReadFrequently: true });
  if (!ctx) return fallback;
  return samplers.map((s, i) => {
    const x = Math.max(0, Math.min(src.width - 1, Math.round(s.x)));
    const y = Math.max(0, Math.min(src.height - 1, Math.round(s.y)));
    try {
      const d = ctx.getImageData(x, y, 1, 1).data;
      return [d[0], d[1], d[2]] as [number, number, number];
    } catch {
      return fallback[i];
    }
  });
}

/** 右键菜单跟随鼠标落点，并夹在面板内，避免贴着左上角或伸出屏幕。 */
export function clampMenuPosition(
  x: number,
  y: number,
  panelW: number,
  panelH: number,
  menuW = 160,
  menuH = 168,
): { x: number; y: number } {
  const maxX = Math.max(0, panelW - menuW);
  const maxY = Math.max(0, panelH - menuH);
  return {
    x: Math.max(0, Math.min(Math.max(0, x), maxX)),
    y: Math.max(0, Math.min(Math.max(0, y), maxY)),
  };
}

interface Props {
  /** 最近一次合成的整档画布（compRef 的内容），由外壳负责更新 */
  source: HTMLCanvasElement | null;
  /** 活动图层的像素（PS 的「选中的图层」来源）；不给就只有「整个图像」 */
  layerSource?: HTMLCanvasElement | null;
  /** 帧号：省略时订阅外壳的全局面板帧号 */
  version?: number;
  /** 主画布上的色彩取样器（最多 9 个），由外壳持有 */
  samplers?: ColorSampler[];
  /** 切换取样器模式（进画布点取样点） */
  onToggleSampler?: () => void;
  /** 取样器模式是否激活 */
  samplerActive?: boolean;
  /** 删除第 index 个取样点 */
  onRemoveSampler?: (index: number) => void;
}

const BINS = 256;
/** 抽样上限：超过这个像素数就按步长跳采，统计形状不变、计算量封顶 */
const MAX_SAMPLES = 262144;

export interface HistStats {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  lum: Uint32Array;
  max: number;
  mean: number;
  /** 亮度标准差（PS 统计表里的「标准差」） */
  std: number;
  median: number;
  pixels: number;
}

/** 复用一块小画布做降采样，读像素量和原图大小脱钩（4000×3000 也只读 512²）。 */
let sampleCanvas: HTMLCanvasElement | null = null;

export function computeHistogram(src: HTMLCanvasElement): HistStats | null {
  const w = src.width;
  const h = src.height;
  if (w === 0 || h === 0) return null;
  // 先按比例缩到最长边 512，再统计。分布形状不变，getImageData 的成本封顶。
  const fit = Math.min(1, 512 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * fit));
  const sh = Math.max(1, Math.round(h * fit));
  if (!sampleCanvas) sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;
  const ctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, sw, sh);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, sw, sh);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, sw, sh).data;
  } catch {
    return null;
  }
  const total = sw * sh;
  const step = total > MAX_SAMPLES ? Math.ceil(Math.sqrt(total / MAX_SAMPLES)) : 1;

  const r = new Uint32Array(BINS);
  const g = new Uint32Array(BINS);
  const b = new Uint32Array(BINS);
  const lum = new Uint32Array(BINS);
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 0; y < sh; y += step) {
    for (let x = 0; x < sw; x += step) {
      const i = (y * sw + x) * 4;
      const a = data[i + 3];
      if (a === 0) continue;
      const rv = data[i];
      const gv = data[i + 1];
      const bv = data[i + 2];
      // 纯白底上透明像素按白色计，与 PS「按合成结果统计」一致
      const k = a / 255;
      const rr = Math.round(rv * k + 255 * (1 - k));
      const gg = Math.round(gv * k + 255 * (1 - k));
      const bb = Math.round(bv * k + 255 * (1 - k));
      r[rr] += 1;
      g[gg] += 1;
      b[bb] += 1;
      const lv = Math.round(0.299 * rr + 0.587 * gg + 0.114 * bb);
      lum[lv] += 1;
      sum += lv;
      sumSq += lv * lv;
      count += 1;
    }
  }
  let max = 0;
  for (let i = 0; i < BINS; i += 1) {
    if (r[i] > max) max = r[i];
    if (g[i] > max) max = g[i];
    if (b[i] > max) max = b[i];
  }
  // 中间值：按明度桶找累计中点
  let median = 0;
  let acc = 0;
  const half = count / 2;
  for (let i = 0; i < BINS; i += 1) {
    acc += lum[i];
    if (acc >= half) {
      median = i;
      break;
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? Math.max(0, sumSq / count - mean * mean) : 0;
  return { r, g, b, lum, max, mean, std: Math.sqrt(variance), median, pixels: count };
}

/**
 * 直方图画布里内嵌的矢量示波器视图（右键「显示矢量示波器」切换）。
 * 与 ScopesPanel 同一套语义：密度点 + 同心圆网格 + 六色刻度 + 肤色线。
 */
function drawVectorView(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bins: ScopeBins | null,
  opt: { skin: boolean; redAt3: boolean },
): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(cx, cy) - 6;
  // BT.601 投影里红在 ~109°（红 11 点钟默认）；「红 3 点钟」转正
  const rotation = opt.redAt3 ? -(108.7 * Math.PI) / 180 : 0;
  ctx.strokeStyle = "rgba(128,128,128,0.4)";
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.arc(cx, cy, r * 0.75, 0, Math.PI * 2);
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.setLineDash([]);
  if (bins && bins.max > 0) {
    const sx = (r * 2) / bins.width;
    const sy = (r * 2) / bins.height;
    for (let y = 0; y < bins.height; y += 1) {
      for (let x = 0; x < bins.width; x += 1) {
        const v = bins.bins[y * bins.width + x];
        if (v === 0) continue;
        const a = Math.min(0.85, Math.sqrt(v / bins.max));
        const px = (x + 0.5) / bins.width - 0.5;
        const py = 0.5 - (y + 0.5) / bins.height;
        const fx = px * r * 2;
        const fy = -py * r * 2;
        const rx = cx + fx * Math.cos(rotation) - fy * Math.sin(rotation);
        const ry = cy + fx * Math.sin(rotation) + fy * Math.cos(rotation);
        const hue = Math.atan2(py, px);
        ctx.fillStyle = `rgba(${Math.round(255 * (0.75 + 0.25 * Math.cos(hue)))},${Math.round(255 * (0.75 + 0.25 * Math.cos(hue - 2.09)))},${Math.round(255 * (0.75 + 0.25 * Math.cos(hue + 2.09)))},${a.toFixed(3)})`;
        ctx.fillRect(rx - sx / 2, ry - sy / 2, Math.max(1, sx), Math.max(1, sy));
      }
    }
  }
  // 六色刻度点（BT.601 投影角）
  const dots: { ang: number; color: string }[] = [
    { ang: 108.7 * Math.PI / 180, color: "#ff4040" },
    { ang: 170.8 * Math.PI / 180, color: "#ffd24a" },
    { ang: 231.8 * Math.PI / 180, color: "#66d47a" },
    { ang: 292 * Math.PI / 180, color: "#40c4ff" },
    { ang: 350.7 * Math.PI / 180, color: "#5b8def" },
    { ang: 51.7 * Math.PI / 180, color: "#ff7ad9" },
  ];
  for (const d of dots) {
    const a = d.ang + rotation;
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(cx + r * Math.cos(a), cy - r * Math.sin(a), 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (opt.skin) {
    const a = 135 * Math.PI / 180 + rotation;
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + r * Math.cos(a), cy - r * Math.sin(a));
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/**
 * Camera Raw 直方图两端的溢出警告：左端阴影剪贴（蓝）、右端高光剪贴（红）。
 * 只做纯统计，画三角在 MiniHistogram 里；这样阈值语义可以单测。
 */
export function clippingFromStats(stats: HistStats | null): { shadow: number; highlight: number } {
  if (!stats) return { shadow: 0, highlight: 0 };
  const shadow = Math.max(stats.r[0], stats.g[0], stats.b[0]);
  const highlight = Math.max(stats.r[255], stats.g[255], stats.b[255]);
  return { shadow, highlight };
}

/** 悬停读数：先写色阶，再写三个通道的像素计数，不会把计数误读成 RGB 值。 */
export function formatHistogramHover(
  stats: HistStats | null,
  level: number,
  levelLabel: string,
): string | null {
  if (!stats || stats.max === 0) return null;
  return `${levelLabel}:${level}  R:${stats.r[level]}  G:${stats.g[level]}  B:${stats.b[level]}`;
}

export default function HistogramPanel({ source, layerSource, version, samplers, onToggleSampler, samplerActive, onRemoveSampler }: Props) {
  const [channel, setChannel] = useState<Channel>("colors");
  const [src, setSrc] = useState<"whole" | "layer">("whole");
  /** 右键菜单开关的视图选项（对齐 PS 直方图右键菜单） */
  const [viewVector, setViewVector] = useState(false);
  const [viewSkin, setViewSkin] = useState(true);
  const [viewRed3, setViewRed3] = useState(false);
  const [labReadout, setLabReadout] = useState(false);
  /** 悬停直方图时的指针 RGB 读数（R:35 G:35 B:33） */
  const [hoverRead, setHoverRead] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const frameVersion = useFrameVersion(version);
  const active = src === "layer" && layerSource ? layerSource : source;
  const stats = useMemo(() => (active ? computeHistogram(active) : null), [active, frameVersion]);
  /** 取样读数跟着每次合成帧重算，而不是取样瞬间的死值。 */
  const liveReadings = useMemo(
    () => computeSamplerReadings(source, samplers ?? []),
    [source, samplers, frameVersion],
  );
  const vsBins = useMemo<ScopeBins | null>(() => {
    if (!viewVector || !active) return null;
    try {
      const w = active.width;
      const h = active.height;
      if (w < 1 || h < 1) return null;
      const fit = Math.min(1, 256 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * fit));
      const sh = Math.max(1, Math.round(h * fit));
      const cv = document.createElement("canvas");
      cv.width = sw;
      cv.height = sh;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(active, 0, 0, sw, sh);
      return computeVectorscope(ctx.getImageData(0, 0, sw, sh), 192);
    } catch {
      return null;
    }
  }, [viewVector, active, frameVersion]);

  // 右键菜单点别处 / 按 Esc 收起，避免像粘在面板上一样一直挡住直方图。
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = 256;
    const h = 110;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 矢量示波器视图：直方图右键「显示矢量示波器」切换
    if (viewVector) {
      drawVectorView(ctx, w, h, vsBins, { skin: viewSkin, redAt3: viewRed3 });
      return;
    }

    // 底部参考刻度：黑场 / 中灰 / 白场
    ctx.strokeStyle = "rgba(128,128,128,0.35)";
    ctx.beginPath();
    for (const t of [0.25, 0.5, 0.75]) {
      ctx.moveTo(t * w, 0);
      ctx.lineTo(t * w, h);
    }
    ctx.stroke();

    if (!stats || stats.max === 0) return;
    const scaleV = (v: number) => Math.min(1, Math.pow(v / stats.max, 0.5));

    const drawOne = (arr: Uint32Array, color: string, composite: GlobalCompositeOperation) => {
      ctx.globalCompositeOperation = composite;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < BINS; i += 1) {
        ctx.lineTo((i / (BINS - 1)) * w, h - scaleV(arr[i]) * (h - 2));
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    };

    if (channel === "colors") {
      // RGB 三通道「加色」叠加，重叠处趋白 —— 与 PS 的「颜色」直方图一致
      drawOne(stats.r, "rgba(220,60,60,0.75)", "lighter");
      drawOne(stats.g, "rgba(60,190,80,0.75)", "lighter");
      drawOne(stats.b, "rgba(80,120,230,0.75)", "lighter");
    } else if (channel === "luminosity") {
      const m = stats.lum.reduce((a, v) => Math.max(a, v), 0) || 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(160,160,160,0.9)";
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < BINS; i += 1) {
        ctx.lineTo((i / (BINS - 1)) * w, h - Math.min(1, Math.pow(stats.lum[i] / m, 0.5)) * (h - 2));
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    } else {
      const arr = channel === "r" ? stats.r : channel === "g" ? stats.g : stats.b;
      drawOne(arr, "rgba(190,190,190,0.9)", "source-over");
    }
    ctx.globalCompositeOperation = "source-over";
  }, [stats, channel, viewVector, viewSkin, viewRed3, vsBins]);

  return (
    <section
      className="dock-panel"
      aria-label={zh.panel.histogram}
      onContextMenu={(e) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setMenuPos(clampMenuPosition(e.clientX - r.left, e.clientY - r.top, r.width, r.height));
        setMenuOpen(true);
      }}
    >
      <div className="dock-head">
        <span>{zh.panel.histogram}</span>
        {onToggleSampler && (
          <button
            type="button"
            className={`hist-sampler-btn${samplerActive ? " is-on" : ""}`}
            aria-pressed={samplerActive}
            title={zh.panel.samplerToggle}
            aria-label={zh.panel.samplerToggle}
            onClick={onToggleSampler}
          >
            {/* 吸管字形：原来这里平铺一整句中文，把右边两个下拉全挤没了 */}
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9.4 3.2 12.8 6.6M10.9 1.7a1.6 1.6 0 0 1 2.3 0l1.1 1.1a1.6 1.6 0 0 1 0 2.3l-1.2 1.2-3.4-3.4 1.2-1.2Z" />
              <path d="M9.6 4.9 3.1 11.4l-.7 2.9 2.9-.7 6.5-6.5" />
            </svg>
          </button>
        )}
        <select
          className="hist-channel"
          value={src}
          aria-label={zh.panel.histSource}
          onChange={(e) => setSrc(e.target.value as "whole" | "layer")}
        >
          <option value="whole">{zh.panel.histSourceWhole}</option>
          <option value="layer" disabled={!layerSource}>{zh.panel.histSourceLayer}</option>
        </select>
        <select
          className="hist-channel"
          value={channel}
          aria-label={zh.panel.histogram}
          onChange={(e) => setChannel(e.target.value as Channel)}
        >
          <option value="colors">{zh.panel.histColors}</option>
          <option value="luminosity">{zh.panel.histLum}</option>
          <option value="r">R</option>
          <option value="g">G</option>
          <option value="b">B</option>
        </select>
      </div>
      {menuOpen && (
        <div
          ref={menuRef}
          className="hist-menu"
          role="menu"
          style={{ left: menuPos.x, top: menuPos.y }}
        >
          <button type="button" role="menuitem" onClick={() => { setViewVector((v) => !v); setMenuOpen(false); }}>
            {viewVector ? "✓ " : ""}{zh.panel.scopeVector}
          </button>
          {viewVector && (
            <>
              <button type="button" role="menuitem" onClick={() => { setViewSkin((v) => !v); setMenuOpen(false); }}>
                {viewSkin ? "✓ " : ""}{zh.panel.scopeSkin}
              </button>
              <button type="button" role="menuitem" onClick={() => { setViewRed3((v) => !v); setMenuOpen(false); }}>
                {viewRed3 ? "✓ " : ""}{zh.panel.scopeRedAt3}
              </button>
            </>
          )}
          <button type="button" role="menuitem" onClick={() => { setLabReadout((v) => !v); setMenuOpen(false); }}>
            {labReadout ? "✓ " : ""}{zh.panel.labReadout}
          </button>
          <button type="button" role="menuitem" onClick={() => setMenuOpen(false)}>
            {zh.panel.menuClose}
          </button>
        </div>
      )}
      <div className="hist-body">
        <canvas
          ref={canvasRef}
          className="hist-canvas"
          aria-hidden="true"
          onPointerMove={(e) => {
            if (viewVector || !stats || stats.max === 0) { setHoverRead(null); return; }
            const r = e.currentTarget.getBoundingClientRect();
            const t = Math.max(0, Math.min(255, Math.round(((e.clientX - r.left) / r.width) * 255)));
            setHoverRead(formatHistogramHover(stats, t, zh.panel.histLevel));
          }}
          onPointerLeave={() => setHoverRead(null)}
        />
        {hoverRead && !viewVector && <div className="hist-hover">{hoverRead}</div>}
        <div className="hist-stats">
          <span>{zh.panel.histMean}: {stats ? stats.mean.toFixed(1) : "—"}</span>
          <span>{zh.panel.histStd}: {stats ? stats.std.toFixed(1) : "—"}</span>
          <span>{zh.panel.histMedian}: {stats ? String(stats.median) : "—"}</span>
          <span>{zh.panel.histPixels}: {stats ? stats.pixels.toLocaleString() : "—"}</span>
        </div>
      </div>
      {samplers && samplers.length > 0 && (
        <div className="hist-samplers">
          {samplers.map((s, i) => {
            const rgb = liveReadings[i] ?? s.rgb;
            const lab = srgbToLab(rgb[0], rgb[1], rgb[2]);
            return (
              <div className="hist-sampler-row" key={`${s.x},${s.y}`}>
                <span className="hist-sampler-mark">{i + 1}</span>
                <span>
                  {labReadout
                    ? `L:${lab[0].toFixed(0)} a:${lab[1].toFixed(0)} b:${lab[2].toFixed(0)}`
                    : `R:${rgb[0]} G:${rgb[1]} B:${rgb[2]}`}
                </span>
                <button
                  type="button"
                  className="hist-sampler-del"
                  title={zh.panel.samplerDelete}
                  onClick={() => onRemoveSampler?.(i)}
                >×</button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
