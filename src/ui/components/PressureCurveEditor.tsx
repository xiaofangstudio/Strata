import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CURVE_PRESETS,
  CurvePoint,
  evalCurve,
  normalizePoints,
  readCurvePoints,
  resetCurve,
  subscribeCurve,
  writeCurvePoints,
} from "../../engine/input/pressureCurve";
import "./PressureCurveEditor.css";

/**
 * 压感曲线编辑器：左边一块可拖的曲线图，右边一组预设。
 *
 * 拖动规则跟 PS 的「压感曲线」一致：点和点之间的线段是光滑的，但只允许
 * 上下拖 —— 横坐标锁死不让人把控制点拖到别的点前面去（那只会把曲线拆成
 * 一团麻）。首尾两点纵坐标可拖，横坐标固定 0 / 1。
 */

const PAD = 14; // 绘图区内边距，给控制点留出手指/笔尖的抓取空间

interface Props {
  height?: number;
  compact?: boolean;
}

export default function PressureCurveEditor({ height = 150, compact = false }: Props) {
  const [points, setPoints] = useState<CurvePoint[]>(() => readCurvePoints());
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<number | null>(null);

  useEffect(() => subscribeCurve(setPoints), []);

  const w = 150;
  const h = height;
  const innerW = w - PAD * 2;
  const innerH = h - PAD * 2;

  const toPx = useCallback(
    (p: CurvePoint) => ({ x: PAD + p.x * innerW, y: PAD + (1 - p.y) * innerH }),
    [innerH, innerW],
  );

  const path = useMemo(() => {
    const steps = 48;
    let d = "";
    for (let i = 0; i <= steps; i += 1) {
      const x = i / steps;
      const y = evalCurve(points, x);
      const px = PAD + x * innerW;
      const py = PAD + (1 - y) * innerH;
      d += i === 0 ? `M${px.toFixed(2)},${py.toFixed(2)}` : `L${px.toFixed(2)},${py.toFixed(2)}`;
    }
    return d;
  }, [points, innerH, innerW]);

  const commit = useCallback((next: CurvePoint[]) => {
    setPoints(writeCurvePoints(next));
  }, []);

  const dragTo = useCallback(
    (idx: number, clientX: number, clientY: number) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = (clientX - rect.left - PAD) / innerW;
      const y = (clientY - rect.top - PAD) / innerH;
      const next = points.map((p, i) => {
        if (i !== idx) return p;
        // 首尾点横坐标锁死；中间点允许轻微左右挪，但夹在邻居之间
        let nx = p.x;
        if (idx !== 0 && idx !== points.length - 1) {
          const lo = points[idx - 1].x + 0.02;
          const hi = points[idx + 1].x - 0.02;
          nx = Math.min(hi, Math.max(lo, x));
        }
        return { x: nx, y: Math.min(1, Math.max(0, y)) };
      });
      commit(next);
    },
    [commit, innerH, innerW, points],
  );

  // 在空白处按下：插一个控制点再拖，等于「随手加点」
  const onPadDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - rect.left - PAD) / innerW;
      const y = (e.clientY - rect.top - PAD) / innerH;
      if (x <= 0.01 || x >= 0.99) return;
      const idx = points.findIndex((p) => Math.abs(p.x - x) < 0.04);
      if (idx >= 0) {
        dragRef.current = idx;
        setActiveIdx(idx);
        return;
      }
      const insert: CurvePoint = { x, y: Math.min(1, Math.max(0, y)) };
      const next = [...points, insert].sort((a, b) => a.x - b.x);
      const newIdx = next.findIndex((p) => p.x === insert.x && p.y === insert.y);
      commit(next);
      dragRef.current = newIdx >= 0 ? newIdx : null;
      setActiveIdx(dragRef.current);
    },
    [commit, innerH, innerW, points],
  );

  const applyPreset = useCallback(
    (id: string) => {
      if (id === "reset") {
        setPoints(resetCurve());
        return;
      }
      const preset = CURVE_PRESETS.find((p) => p.id === id);
      if (preset) commit(normalizePoints(preset.points.map((p) => ({ ...p }))));
    },
    [commit],
  );

  return (
    <div className={`pcurve${compact ? " is-compact" : ""}`}>
      <div className="pcurve-main">
        <svg
          ref={svgRef}
          className="pcurve-graph"
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            onPadDown(e);
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setHover({
              x: Math.min(1, Math.max(0, (e.clientX - rect.left - PAD) / innerW)),
              y: Math.min(1, Math.max(0, 1 - (e.clientY - rect.top - PAD) / innerH)),
            });
            if (dragRef.current != null) dragTo(dragRef.current, e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            dragRef.current = null;
            setActiveIdx(null);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerLeave={() => setHover(null)}
        >
          <rect x={PAD} y={PAD} width={innerW} height={innerH} className="pcurve-field" rx={4} />
          {[0.25, 0.5, 0.75].map((g) => (
            <g key={g}>
              <line
                x1={PAD + g * innerW} y1={PAD}
                x2={PAD + g * innerW} y2={PAD + innerH}
                className="pcurve-grid"
              />
              <line
                x1={PAD} y1={PAD + g * innerH}
                x2={PAD + innerW} y2={PAD + g * innerH}
                className="pcurve-grid"
              />
            </g>
          ))}
          {/* 对角线参考：线性 */}
          <line
            x1={PAD} y1={PAD + innerH} x2={PAD + innerW} y2={PAD}
            className="pcurve-diag"
          />
          <path d={path} className="pcurve-line" fill="none" />
          {points.map((p, i) => {
            const px = toPx(p);
            return (
              <circle
                key={i}
                cx={px.x}
                cy={px.y}
                r={activeIdx === i ? 5.5 : 4.2}
                className="pcurve-node"
                style={activeIdx === i ? { cursor: "grabbing" } : undefined}
              />
            );
          })}
          {hover ? (
            <g className="pcurve-hover" pointerEvents="none">
              <line
                x1={toPx(hover).x} y1={PAD}
                x2={toPx(hover).x} y2={PAD + innerH}
              />
              <text x={toPx(hover).x + 4} y={PAD + 10}>
                {Math.round(hover.x * 100)}% → {Math.round(evalCurve(points, hover.x) * 100)}%
              </text>
            </g>
          ) : null}
        </svg>
        <div className="pcurve-meta">
          <span>输入压力</span>
          <b>{points.length} 点</b>
        </div>
      </div>
      <div className="pcurve-presets">
        {CURVE_PRESETS.map((p) => {
          const active = points.length === normalizePoints(p.points).length
            && points.every((q, i) => Math.abs(q.y - normalizePoints(p.points)[i].y) < 0.01);
          return (
            <button
              key={p.id}
              type="button"
              className={`pcurve-preset${active ? " is-active" : ""}`}
              onClick={() => applyPreset(p.id)}
              title={p.desc}
            >
              {p.label}
            </button>
          );
        })}
        <button
          type="button"
          className="pcurve-preset"
          onClick={() => applyPreset("reset")}
          title="恢复线性"
        >
          重置
        </button>
      </div>
    </div>
  );
}
