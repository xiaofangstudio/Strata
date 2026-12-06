/**
 * 图层样式的渐变编辑器（PS「渐变叠加」截图对照）。
 *
 * 真实控件：多色标（颜色 + 不透明度 + 位置）、实底 / 杂色、平滑度、
 * 角度表盘、反向、与图层对齐、缩放。拖动色标时本地顶住，松手才落一条历史，
 * 避免历史栈被 pointermove 淹没。
 */
import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  STYLE_GRADIENT_SHAPES,
  normalizeStyleStops,
  sampleStyleGradient,
  styleStopCss,
  type StyleGradientStop,
} from "../../core/styleGradient";
import { zh } from "../../i18n";
import NumericField from "./NumericField";
import "./StyleGradientEditor.css";

export interface StyleGradientPatch {
  gradientStops: StyleGradientStop[];
  gradientType: number;
  gradientShape: string;
  gradientSmooth: number;
  gradientReverse: boolean;
  gradientAlign: boolean;
  gradientAngle: number;
  gradientScale: number;
}

interface Props {
  stops: StyleGradientStop[];
  type: number;
  shape: string;
  smooth: number;
  reverse: boolean;
  align: boolean;
  angle: number;
  scale: number;
  onChange: (patch: Partial<StyleGradientPatch>) => void;
}

const SHAPE_LABELS: Record<string, () => string> = {
  linear: () => zh.dialog.styleGradShapeLinear,
  radial: () => zh.dialog.styleGradShapeRadial,
  angle: () => zh.dialog.styleGradShapeAngle,
  reflected: () => zh.dialog.styleGradShapeReflected,
  diamond: () => zh.dialog.styleGradShapeDiamond,
};

export default function StyleGradientEditor({
  stops: raw,
  type,
  shape,
  smooth,
  reverse,
  align,
  angle,
  scale,
  onChange,
}: Props) {
  const stops = normalizeStyleStops(raw);
  const [live, setLive] = useState<StyleGradientStop[] | null>(null);
  const [sel, setSel] = useState(0);
  const shown = live ?? stops;
  const barRef = useRef<HTMLDivElement>(null);
  const dialRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<number | null>(null);
  const angleDragRef = useRef(false);

  const commit = (next: StyleGradientStop[]) => {
    setLive(null);
    onChange({
      gradientStops: [...next].sort((a, b) => a.at - b.at),
    });
  };

  const atOf = (clientX: number): number => {
    const el = barRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / (r.width || 1)));
  };

  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = atOf(e.clientX);
    let found = -1;
    let best = 0.05;
    shown.forEach((s, i) => {
      const d = Math.abs(s.at - at);
      if (d < best) {
        best = d;
        found = i;
      }
    });
    let next: StyleGradientStop[];
    let idx: number;
    if (found >= 0) {
      next = shown.map((s) => ({ ...s }));
      idx = found;
    } else {
      const [r, g, b, a] = sampleStyleGradient(shown, at);
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      next = [...shown.map((s) => ({ ...s })), { at, color: hex, alpha: Math.round((a / 255) * 100) }];
      idx = next.length - 1;
    }
    setSel(idx);
    dragRef.current = idx;
    e.currentTarget.setPointerCapture(e.pointerId);
    setLive(next);
  };

  const onBarMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const idx = dragRef.current;
    if (idx === null) return;
    const next = (live ?? shown).map((s) => ({ ...s }));
    if (!next[idx]) return;
    next[idx] = { ...next[idx], at: atOf(e.clientX) };
    setLive(next);
  };

  const onBarUp = () => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    commit(live ?? shown);
  };

  const onStopDouble = (e: ReactMouseEvent<HTMLButtonElement>, i: number) => {
    e.stopPropagation();
    if (shown.length <= 2) return;
    const next = shown.filter((_, k) => k !== i).map((s) => ({ ...s }));
    setSel(Math.max(0, Math.min(i, next.length - 1)));
    commit(next);
  };

  const patchStop = (patch: Partial<StyleGradientStop>) => {
    const next = shown.map((s, i) => (i === sel ? { ...s, ...patch } : s));
    commit(next);
  };

  const angleAt = (e: ReactPointerEvent<SVGSVGElement>): number => {
    const el = dialRef.current;
    if (!el) return angle;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    return Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
  };

  const selected = shown[Math.min(sel, shown.length - 1)];
  const ramp = shown.map((s) => styleStopCss(s)).join(", ");

  return (
    <div className="sge">
      <div className="sge-row">
        <label className="sge-field">
          <span>{zh.dialog.styleGradType}</span>
          <select
            value={type}
            onChange={(e) => onChange({ gradientType: Number(e.target.value) })}
          >
            <option value={0}>{zh.dialog.styleGradSolid}</option>
            <option value={1}>{zh.dialog.styleGradNoise}</option>
          </select>
        </label>
        <label className="sge-field">
          <span>{zh.dialog.styleGradShape}</span>
          <select
            value={shape || "linear"}
            onChange={(e) => onChange({ gradientShape: e.target.value })}
          >
            {STYLE_GRADIENT_SHAPES.map((sh) => (
              <option key={sh} value={sh}>
                {(SHAPE_LABELS[sh] ?? SHAPE_LABELS.linear)()}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={reverse ? "sge-toggle is-on" : "sge-toggle"}
          aria-pressed={reverse}
          onClick={() => onChange({ gradientReverse: !reverse })}
        >
          {zh.dialog.styleGradReverse}
        </button>
        <button
          type="button"
          className={align ? "sge-toggle is-on" : "sge-toggle"}
          aria-pressed={align}
          onClick={() => onChange({ gradientAlign: !align })}
        >
          {zh.dialog.styleGradAlign}
        </button>
      </div>

      <div
        className="sge-bar"
        ref={barRef}
        onPointerDown={onBarDown}
        onPointerMove={onBarMove}
        onPointerUp={onBarUp}
        onPointerCancel={onBarUp}
        onContextMenu={(e) => e.preventDefault()}
        role="slider"
        aria-label={zh.dialog.styleGradStops}
        aria-valuenow={Math.round((selected?.at ?? 0) * 100)}
        tabIndex={0}
      >
        <div className="sge-ramp" style={{ background: `linear-gradient(to right, ${ramp})` }} />
        {shown.map((s, i) => (
          <button
            key={`${i}-${s.at}`}
            type="button"
            className={i === sel ? "sge-stop is-sel" : "sge-stop"}
            style={{ left: `${s.at * 100}%`, background: s.color }}
            aria-label={`${zh.dialog.styleGradStops} ${i + 1}`}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => onStopDouble(e, i)}
            onClick={() => setSel(i)}
          />
        ))}
      </div>

      {selected && (
        <div className="sge-stop-fields">
          <label className="sge-field">
            <span>{zh.dialog.styleGradStops}</span>
            <input
              type="color"
              value={selected.color}
              onChange={(e) => patchStop({ color: e.target.value })}
            />
          </label>
          <NumericField
            label={zh.dialog.styleGradSmooth}
            value={smooth}
            min={0}
            max={100}
            step={1}
            onChange={(v) => onChange({ gradientSmooth: v })}
          />
          <NumericField
            label={zh.dialog.styleGradScale}
            value={scale}
            min={10}
            max={200}
            step={1}
            onChange={(v) => onChange({ gradientScale: v })}
          />
          <NumericField
            label={zh.dialog.styleGradAngle}
            value={angle}
            min={-360}
            max={360}
            step={1}
            onChange={(v) => onChange({ gradientAngle: v })}
          />
          <span className="sge-alpha">
            {zh.dialog.styleGradStops}
            <input
              type="number"
              min={0}
              max={100}
              value={selected.alpha}
              onChange={(e) =>
                patchStop({ alpha: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
              }
            />
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={Math.round(selected.at * 100)}
              onChange={(e) =>
                patchStop({ at: Math.max(0, Math.min(1, (Number(e.target.value) || 0) / 100)) })
              }
            />
          </span>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => {
              if (shown.length <= 2) return;
              commit(shown.filter((_, i) => i !== sel).map((s) => ({ ...s })));
            }}
          >
            {zh.dialog.styleGradRemove}
          </button>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => {
              const at = Math.min(1, selected.at + 0.1);
              commit([...shown.map((s) => ({ ...s })), { ...selected, at }].sort((a, b) => a.at - b.at));
            }}
          >
            {zh.dialog.styleGradAdd}
          </button>
        </div>
      )}

      <div className="sge-dial-row">
        <svg
          ref={dialRef}
          className="sge-dial"
          viewBox="0 0 48 48"
          role="slider"
          aria-label={zh.dialog.styleGradAngle}
          aria-valuenow={angle}
          onPointerDown={(e) => {
            angleDragRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            onChange({ gradientAngle: angleAt(e) });
          }}
          onPointerMove={(e) => {
            if (angleDragRef.current) onChange({ gradientAngle: angleAt(e) });
          }}
          onPointerUp={() => {
            angleDragRef.current = false;
          }}
          onPointerCancel={() => {
            angleDragRef.current = false;
          }}
        >
          <circle cx="24" cy="24" r="20" className="sge-dial-ring" />
          <line
            x1="24"
            y1="24"
            x2={24 + Math.cos((angle * Math.PI) / 180) * 17}
            y2={24 + Math.sin((angle * Math.PI) / 180) * 17}
            className="sge-dial-hand"
          />
        </svg>
        <NumericField
          label={zh.dialog.styleGradAngle}
          value={angle}
          min={-360}
          max={360}
          step={1}
          onChange={(v) => onChange({ gradientAngle: v })}
        />
      </div>
    </div>
  );
}
