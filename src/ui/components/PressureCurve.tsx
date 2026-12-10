/**
 * 压感曲线编辑器（画笔设置 → 压感）。
 *
 * 两条曲线各五个控制点：横轴是数位板讲出来的压力 0–1，纵轴是
 * 「笔尖半径倍数」和「浓度系数」。曲线走的就是落笔内核吃的同一份数据，
 * 下边那条演示笔迹按压力 0→1 渐变真实跑一遍，改点立刻能看到手感差别。
 */
import { useRef, useEffect, useState } from "react";
import { Stroke, DEFAULT_BRUSH, type BrushSettings } from "../../engine/paint";
import "./PressureCurve.css";

type Pt = [number, number];

const PRESETS: { id: string; label: string; size: Pt[]; opacity: Pt[] }[] = [
  {
    id: "linear",
    label: "线性",
    size: [
      [0, 0],
      [1, 1],
    ],
    opacity: [
      [0, 0],
      [1, 1],
    ],
  },
  { id: "standard", label: "标准", size: DEFAULT_BRUSH.pressureSize as Pt[], opacity: DEFAULT_BRUSH.pressureOpacity as Pt[] },
  {
    id: "light",
    label: "轻落出细线",
    size: [
      [0, 0.03],
      [0.2, 0.42],
      [0.45, 0.78],
      [0.75, 0.94],
      [1, 1],
    ],
    opacity: [
      [0, 0.08],
      [0.25, 0.55],
      [0.55, 0.92],
      [1, 1],
    ],
  },
  {
    id: "heavy",
    label: "重压才吃满",
    size: [
      [0, 0.16],
      [0.35, 0.42],
      [0.7, 0.8],
      [0.9, 0.96],
      [1, 1],
    ],
    opacity: [
      [0, 0.18],
      [0.4, 0.6],
      [0.75, 0.95],
      [1, 1],
    ],
  },
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** 演示笔迹：压力从 0 线性走到 1，直接跑落笔内核。 */
function PressureStroke({ brush }: { brush: BrushSettings }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const W = 360;
    const H = 46;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const off = document.createElement("canvas");
    off.width = canvas.width;
    off.height = canvas.height;
    const sample: BrushSettings = { ...brush, size: Math.max(6, Math.min(brush.size, 64)) * dpr };
    const s = new Stroke(off.width, off.height, sample, false);
    const x0 = 26 * dpr;
    const x1 = (W - 26) * dpr;
    const midY = (H * dpr) / 2;
    const steps = 120;
    s.begin(x0, midY, 0, 1000);
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      s.extend(x0 + (x1 - x0) * t, midY + Math.sin(t * Math.PI * 1.4) * 10 * dpr, t, 1000 + i * 8);
    }
    s.finish(off);
    ctx.drawImage(off, 0, 0, W, H);
  }, [brush]);
  return <canvas ref={ref} className="pc-demo" width={360} height={46} />;
}

export default function PressureCurve({
  brush,
  onBrush,
}: {
  brush: BrushSettings;
  onBrush: (patch: Partial<BrushSettings>) => void;
}) {
  const size = (brush.pressureSize ?? DEFAULT_BRUSH.pressureSize) as Pt[];
  const opacity = (brush.pressureOpacity ?? DEFAULT_BRUSH.pressureOpacity) as Pt[];
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<{ which: "size" | "opacity"; index: number } | null>(null);

  /** 屏幕坐标 → 曲线坐标（0–1，y 向上为正）。 */
  const toCurve = (clientX: number, clientY: number): Pt => {
    const el = svgRef.current;
    if (!el) return [0, 0];
    const r = el.getBoundingClientRect();
    return [clamp01((clientX - r.left) / r.width), clamp01(1 - (clientY - r.top) / r.height)];
  };

  const apply = (which: "size" | "opacity", next: Pt[]) => {
    onBrush(which === "size" ? { pressureSize: next } : { pressureOpacity: next });
  };

  const movePoint = (which: "size" | "opacity", index: number, raw: Pt) => {
    const pts = (which === "size" ? size : opacity).map((p) => [p[0], p[1]] as Pt);
    const last = pts.length - 1;
    const minX = pts[index - 1][0] + 0.02;
    const maxX = pts[index + 1][0] - 0.02;
    const x = index === 0 ? 0 : index === last ? 1 : Math.max(minX, Math.min(maxX, raw[0]));
    pts[index] = [x, raw[1]];
    apply(which, pts);
  };

  const polyline = (pts: Pt[]): string => pts.map((p) => `${(p[0] * 100).toFixed(2)},${((1 - p[1]) * 100).toFixed(2)}`).join(" ");

  return (
    <div className="pc">
      <div className="pc-head">
        <span className="pc-title">拖动圆点调手感</span>
        <div className="pc-presets">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="pc-preset"
              onClick={() => onBrush({ pressureSize: p.size, pressureOpacity: p.opacity })}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <svg
        ref={svgRef}
        className="pc-plot"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        onPointerMove={(e) => {
          if (!drag) return;
          movePoint(drag.which, drag.index, toCurve(e.clientX, e.clientY));
        }}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {[25, 50, 75].map((v) => (
          <g key={v}>
            <line x1={v} y1={0} x2={v} y2={100} className="pc-grid" />
            <line x1={0} y1={v} x2={100} y2={v} className="pc-grid" />
          </g>
        ))}
        <line x1={0} y1={100} x2={100} y2={100} className="pc-axis" />
        <line x1={0} y1={100} x2={0} y2={0} className="pc-axis" />

        <polyline points={polyline(size)} className="pc-curve pc-curve-size" />
        <polyline points={polyline(opacity)} className="pc-curve pc-curve-op" />

        {size.map((p, i) => (
          <circle
            key={`s${i}`}
            cx={p[0] * 100}
            cy={(1 - p[1]) * 100}
            r={drag?.which === "size" && drag.index === i ? 3.6 : 2.6}
            className="pc-dot pc-dot-size"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setDrag({ which: "size", index: i });
            }}
          />
        ))}
        {opacity.map((p, i) => (
          <circle
            key={`o${i}`}
            cx={p[0] * 100}
            cy={(1 - p[1]) * 100}
            r={drag?.which === "opacity" && drag.index === i ? 3.6 : 2.6}
            className="pc-dot pc-dot-op"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setDrag({ which: "opacity", index: i });
            }}
          />
        ))}
      </svg>

      <div className="pc-legend">
        <span className="pc-leg pc-leg-size">大小</span>
        <span className="pc-leg pc-leg-op">浓度</span>
        <span className="pc-hint">横轴：笔压 0–100%　纵轴：输出 0–100%</span>
      </div>

      <PressureStroke brush={brush} />
    </div>
  );
}
