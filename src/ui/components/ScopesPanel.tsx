/**
 * 色彩示波器面板（波形图 / 分量 Parade / 矢量图）。
 *
 * 与直方图面板同一套节奏：外壳每合成一帧就把 version +1，面板拿到画布后
 * 按当前模式重算密度、画到 canvas 上。逐像素密度用 engine/scopes.ts 的纯函数，
 * 这里只负责画 —— 数学不进 UI，UI 不进数学。
 *
 * 作图的三处刻意统一：波形与矢量都用发光的点（越密越亮）而不是实心块，
 * 才能在深色面板上看清稀疏的边缘；网格一律虚线淡灰，不跟数据抢注意力。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { zh } from "../../i18n";
import { useFrameVersion } from "../panelTick";
import {
  binIntensity,
  computeParade,
  computeVectorscope,
  type ScopeBins,
} from "../../engine/scopes";
import "./ScopesPanel.css";

type ScopeMode = "waveform" | "parade" | "vector";

/**
 * BT.601 矢量图里纯红（255,0,0）的投影角：atan2(Cr, Cb) ≈ 108.7°，
 * 即「红 11 点钟」。这是广播示波器的默认参考系；「红 3 点钟」开关把它转正。
 */
const BT601_RED_ANGLE = (108.7 * Math.PI) / 180;

/** SMPTE 彩条六色在 BT.601 矢量图上的真实投影角（弧度）。 */
const BT601_SCALE_DOTS: { ang: number; color: string }[] = [
  { ang: 108.7 * Math.PI / 180, color: "#ff4040" },   // R
  { ang: 170.8 * Math.PI / 180, color: "#ffd24a" },   // Yl
  { ang: 231.8 * Math.PI / 180, color: "#66d47a" },   // G
  { ang: 292 * Math.PI / 180, color: "#40c4ff" },     // Cy
  { ang: 350.7 * Math.PI / 180, color: "#5b8def" },   // B
  { ang: 51.7 * Math.PI / 180, color: "#ff7ad9" },    // Mg
];

/** 肤色（如 220,180,150）的 BT.601 投影角：紧邻红色、在 R 与 Yl 之间。 */
const BT601_SKIN_ANGLE = (135 * Math.PI) / 180;

interface Props {
  /** 最近一次合成的画布（外壳负责更新） */
  source: HTMLCanvasElement | null;
  /** 帧号：省略时订阅外壳的全局面板帧号 */
  version?: number;
}

const MODES: { id: ScopeMode; label: string }[] = [
  { id: "waveform", label: zh.panel.scopeWaveform },
  { id: "parade", label: zh.panel.scopeParade },
  { id: "vector", label: zh.panel.scopeVector },
];

/** 示波器采样上限：分布形状不需要原始 24MP，读像素量必须封顶。 */
const MAX_SCOPE_SIDE = 512;
let scopeSampleCanvas: HTMLCanvasElement | null = null;

/** 把合成画布降采样到最长边 512 后读像素；旧实现会整幅 getImageData。 */
function readScopePixels(src: HTMLCanvasElement): {
  data: Uint8ClampedArray;
  width: number;
  height: number;
} | null {
  const w = src.width;
  const h = src.height;
  if (w < 1 || h < 1) return null;
  const fit = Math.min(1, MAX_SCOPE_SIDE / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * fit));
  const sh = Math.max(1, Math.round(h * fit));
  if (!scopeSampleCanvas) scopeSampleCanvas = document.createElement("canvas");
  scopeSampleCanvas.width = sw;
  scopeSampleCanvas.height = sh;
  const ctx = scopeSampleCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, sw, sh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";
  ctx.drawImage(src, 0, 0, sw, sh);
  try {
    return ctx.getImageData(0, 0, sw, sh);
  } catch {
    return null;
  }
}

export default function ScopesPanel({ source, version }: Props) {
  const [mode, setMode] = useState<ScopeMode>("waveform");
  /** 矢量图的红 3 点钟参考系：关 = 红 11 点钟（广播标准），开 = 红 3 点钟 */
  const [redAt3, setRedAt3] = useState(false);
  /** 肤色指示线（I line）：人像调色时判断肤色是否落在参考线上 */
  const [skinLine, setSkinLine] = useState(true);
  const wrapRef = useRef<HTMLCanvasElement>(null);
  const frameVersion = useFrameVersion(version);

  const data = useMemo(() => {
    if (!source || source.width < 1 || source.height < 1) return null;
    // 真降采样：示波器看的是分布形状，读取像素量按 512² 封顶
    try {
      return readScopePixels(source);
    } catch {
      return null;
    }
    // version 变了才重算：source 是 mutable 的画布，只能靠帧号驱动
  }, [source, frameVersion]);

  useEffect(() => {
    const cv = wrapRef.current;
    if (!cv || !data) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = cv.clientWidth || 220;
    const cssH = cv.clientHeight || 150;
    cv.width = Math.max(1, Math.round(cssW * dpr));
    cv.height = Math.max(1, Math.round(cssH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const cs = getComputedStyle(cv);
    const ink = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
    const grid = ink("--border", "#2b2b2f");
    const surface = ink("--surface", "#1a1a1f");

    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, cssW, cssH);

    /* 背景网格：波形横三格说明暗到亮，矢量画同心圆与十字 */
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    if (mode === "vector") {
      const cx = cssW / 2;
      const cy = cssH / 2;
      const r = Math.min(cx, cy) - 4;
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx, cy + r);
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx + r, cy);
    } else {
      for (let i = 1; i < 4; i += 1) {
        const y = (i / 4) * cssH;
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);

    if (mode === "vector") {
      const vs = computeVectorscope(data, 256);
      // BT.601 投影里红本来就在 ~109°（11 点钟）；开「红 3 点钟」才整体转正
      paintBins(ctx, vs, cssW, cssH, [255, 255, 255], true, 0, redAt3 ? -BT601_RED_ANGLE : 0);
      // 目标框：100% 与 75% 彩条的标准落点，中心到边缘的比例位置
      paintTargets(ctx, cssW, cssH, grid);
      paintScaleDots(ctx, cssW, cssH, redAt3 ? -BT601_RED_ANGLE : 0);
      if (skinLine) paintSkinLine(ctx, cssW, cssH, redAt3 ? -BT601_RED_ANGLE : 0);
      return;
    }

    if (mode === "waveform") {
      // 波形图默认叠加 R/G/B 三条（各自本色），一眼看出偏色与通道溢出——
      // 之前只画亮度，三个通道看着都是同一根「单色调」曲线，毫无参考意义。
      const { r, g, b } = computeParade(data, Math.max(96, Math.round(cssW * 3)));
      paintBins(ctx, r, cssW, cssH, [255, 92, 92], false, 0);
      paintBins(ctx, g, cssW, cssH, [92, 220, 120], false, 0);
      paintBins(ctx, b, cssW, cssH, [110, 170, 255], false, 0);
      // 0 / 100 IRE 参考线
      paintIre(ctx, cssW, cssH, grid);
      return;
    }

    // parade：三等分并排，各用通道本色
    const { r, g, b, slotWidth } = computeParade(data, Math.max(96, Math.round(cssW)));
    const each = cssW / 3;
    paintBins(ctx, r, each, cssH, [255, 92, 92], false, 0);
    paintBins(ctx, g, each, cssH, [92, 220, 120], false, each);
    paintBins(ctx, b, each, cssH, [110, 170, 255], false, each * 2);
    paintIre(ctx, cssW, cssH, grid);
    void slotWidth;
  }, [data, mode, redAt3, skinLine]);

  return (
    <section className="panel scope" aria-label={zh.panel.scopes}>
      <div className="scope-tabs" role="tablist">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            className={mode === m.id ? "scope-tab is-on" : "scope-tab"}
            onClick={() => setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
        {mode === "vector" && (
          <>
            <button
              type="button"
              className={skinLine ? "scope-tab is-on" : "scope-tab"}
              title={zh.panel.scopeSkin}
              onClick={() => setSkinLine((v) => !v)}
            >{zh.panel.scopeSkin}</button>
            <button
              type="button"
              className={redAt3 ? "scope-tab is-on" : "scope-tab"}
              title={zh.panel.scopeRedAt3}
              onClick={() => setRedAt3((v) => !v)}
            >{zh.panel.scopeRedAt3}</button>
          </>
        )}
      </div>
      <canvas ref={wrapRef} className="scope-canvas" />
      <p className="scope-hint">
        {mode === "vector" ? zh.panel.scopeVectorHint : zh.panel.scopeWaveHint}
      </p>
    </section>
  );
}

/** 把密度图画成发光点；vector 模式下点更亮（否则稀疏边缘看不见）。 */
function paintBins(
  ctx: CanvasRenderingContext2D,
  b: ScopeBins,
  cssW: number,
  cssH: number,
  rgb: [number, number, number],
  radialOverlay: boolean,
  offsetX = 0,
  rotation = 0,
): void {
  if (b.max <= 0) return;
  const sx = cssW / b.width;
  const sy = cssH / b.height;
  const cx = cssW / 2;
  const cy = cssH / 2;
  for (let y = 0; y < b.height; y += 1) {
    for (let x = 0; x < b.width; x += 1) {
      const v = b.bins[y * b.width + x];
      if (v === 0) continue;
      const a = binIntensity(v, b.max);
      if (a < 0.04) continue;
      const [cr, cg, cb] = rgb;
      // 旋转后像素落点：矢量图以中心为轴整体转（数据与刻度一起转）
      const px = offsetX + x * sx;
      const py = y * sy;
      const fx = px + sx / 2 - cx;
      const fy = py + sy / 2 - cy;
      const rx = cx + fx * Math.cos(rotation) - fy * Math.sin(rotation);
      const ry = cy + fx * Math.sin(rotation) + fy * Math.cos(rotation);
      if (radialOverlay) {
        // 矢量图：把该点的实际色相还原出来，看色相分布更直观
        const dx = (x + 0.5) / b.width - 0.5;
        const dy = 0.5 - (y + 0.5) / b.height;
        const hue = Math.atan2(dy, dx);
        const rr = Math.round(cr * (0.75 + 0.25 * Math.cos(hue)));
        const gg = Math.round(cg * (0.75 + 0.25 * Math.cos(hue - 2.09)));
        const bb = Math.round(cb * (0.75 + 0.25 * Math.cos(hue + 2.09)));
        ctx.fillStyle = `rgba(${rr}, ${gg}, ${bb}, ${a.toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${a.toFixed(3)})`;
      }
      ctx.fillRect(rx - sx / 2, ry - sy / 2, Math.max(1, sx), Math.max(1, sy));
    }
  }
}

/** 矢量图六色刻度点：按 BT.601 投影角画在圆周上。 */
function paintScaleDots(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  rotation: number,
): void {
  const cx = cssW / 2;
  const cy = cssH / 2;
  const r = Math.min(cx, cy) - 8;
  ctx.save();
  for (const d of BT601_SCALE_DOTS) {
    const a = d.ang + rotation;
    const x = cx + r * Math.cos(a);
    const y = cy - r * Math.sin(a);
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 肤色指示线（I line）：人像肤色应落在的方向，配一个小人图标。 */
function paintSkinLine(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  rotation: number,
): void {
  const cx = cssW / 2;
  const cy = cssH / 2;
  const r = Math.min(cx, cy) - 8;
  const a = BT601_SKIN_ANGLE + rotation;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * Math.cos(a), cy - r * Math.sin(a));
  ctx.stroke();
  ctx.setLineDash([]);
  // 线端画个小人剪影示意「肤色」
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.beginPath();
  ctx.arc(cx + r * Math.cos(a), cy - r * Math.sin(a) + 6, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 0 / 100 IRE 虚线（波形图上沿与下沿）。 */
function paintIre(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.lineTo(cssW, 1);
  ctx.moveTo(0, cssH - 1);
  ctx.lineTo(cssW, cssH - 1);
  ctx.stroke();
  ctx.restore();
}

/** 矢量图的目标框：各彩条标准应在的半径圈。 */
function paintTargets(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  color: string,
): void {
  const cx = cssW / 2;
  const cy = cssH / 2;
  const rBase = Math.min(cx, cy) - 4;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  [0.75, 1].forEach((k) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rBase * k, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.restore();
}
