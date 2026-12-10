/**
 * 数值控件底座（scrubby input）—— 全局替代所有滑块。
 *
 * 滑块的问题：精度由滑轨长度决定，对话框里一根 180px 的条要精确到 1 基本靠手气，
 * 更别说颜色条那种「拖一下就跳一大截」的手感。这里换成 PS / Blender 的做法：
 *   · 按住左键左右拖 → 值连续变化（光标 ew-resize，每 px = step）
 *   · Shift 拖 = 0.1 步进精调
 *   · 松手没拖动 = 单击，进入输入态直接敲数字（Enter / 失焦提交，Esc 取消）
 *   · ↑ / ↓ 微调，Shift + ↑↓ 十步
 * 底下那根 2px 细线只表示进度，不承担拖拽热区 —— 热区是整块数字框。
 *
 * 对外 API 与旧版本一致（value/min/max/step/style/onDragStart/onDragEnd），
 * 原先挂 RangeInput 的调用点不用改。
 */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import "./RangeInput.css";

export interface RangeInputProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  className?: string;
  disabled?: boolean;
  title?: string;
  /** 行内样式（颜色条的渐变底等，会套在数字框上） */
  style?: CSSProperties;
  "aria-label"?: string;
  /** 值变化（每帧最多一次，拖动结束必定补一次最终值） */
  onChange: (v: number) => void;
  /** 单位后缀（px / % / °）—— 对话框里就不用在旁边再写一遍数值了 */
  suffix?: string;
  /** 拖动开始 / 结束（父层可据此暂停重活或标记「正在交互」） */
  onDragStart?: () => void;
  onDragEnd?: (v: number) => void;
}

export default function RangeInput({
  value,
  min,
  max,
  step = 1,
  className,
  disabled,
  title,
  style,
  suffix,
  onChange,
  onDragStart,
  onDragEnd,
  "aria-label": ariaLabel,
}: RangeInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{ x0: number; v0: number; moved: boolean; id: number } | null>(null);
  const startedRef = useRef(false);
  const draggingRef = useRef(false);
  const frameRef = useRef(0);
  const pendingRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;

  /** 最近一次真正推出去的值：松手时 onDragEnd 必须拿到它，而不是闭包里过期的 props.value */
  const lastRef = useRef(value);

  const decimals = step > 0 && step < 1 ? String(step).split(".")[1]?.length ?? 2 : 0;
  const fmt = (v: number) => (decimals ? v.toFixed(decimals) : String(Math.round(v)));
  const clamp = (v: number) => {
    const raw = decimals ? Number(v.toFixed(decimals)) : Math.round(v);
    return Math.min(max, Math.max(min, raw));
  };

  // 外部值变了就作废草稿（撤销 / 切图层 / 套预设）
  useEffect(() => {
    if (!editing) setDraft(null);
  }, [value, editing]);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  /** 推值出口：统一走这里，顺便记下最后一次的值给 onDragEnd 用 */
  const emit = (v: number) => {
    const c = clamp(v);
    lastRef.current = c;
    onChangeRef.current(c);
  };

  /** 每帧最多推一次，中间值直接覆盖，绝不积压 */
  const pushFrame = (v: number) => {
    pendingRef.current = v;
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      const n = pendingRef.current;
      pendingRef.current = null;
      if (n !== null) emit(n);
    });
  };

  const settle = () => {
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    const n = pendingRef.current;
    pendingRef.current = null;
    if (n !== null) emit(n);
  };

  const commit = (raw: string | number) => {
    const n = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(n)) {
      emit(n);
      // 输入态提交也算一次「改动结束」：调用方的 onDragEnd 就是落库时机
      onDragEndRef.current?.(lastRef.current);
    }
    setDraft(null);
    setEditing(false);
  };

  const enterEdit = () => {
    if (disabled) return;
    setEditing(true);
    setDraft(fmt(value));
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    if (editing && e.target === inputRef.current) return; // 编辑态点自己：正常定位光标
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x0: e.clientX, v0: value, moved: false, id: e.pointerId };
    draggingRef.current = true;
    if (editing) {
      setEditing(false);
      setDraft(null);
    }
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    if (Math.abs(dx) > 2) d.moved = true;
    if (!d.moved) return;
    if (!startedRef.current) {
      startedRef.current = true;
      onDragStartRef.current?.();
    }
    const rate = e.shiftKey ? step / 10 : step;
    pushFrame(d.v0 + dx * rate);
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 系统已收回指针 */
    }
    if (d.moved) {
      settle();
      if (startedRef.current) {
        startedRef.current = false;
        onDragEndRef.current?.(lastRef.current);
      }
    } else {
      enterEdit();
    }
  };

  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;

  return (
    <div
      className={`rng${className ? ` ${className}` : ""}${disabled ? " is-disabled" : ""}${
        editing ? " is-edit" : ""
      }`}
      title={title ?? `${ariaLabel ?? "数值"}：按住左右拖动改值，单击直接输入`}
    >
      <div
        className="rng-box"
        style={style}
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-disabled={disabled || undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        <span className="rng-fill" style={{ width: `${pct}%` }} aria-hidden />
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          className="rng-input"
          value={draft ?? fmt(value)}
          readOnly={!editing}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => {
            if (editing) commit(draft ?? value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraft(null);
              setEditing(false);
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const dir = e.key === "ArrowUp" ? 1 : -1;
              const delta = (e.shiftKey ? step * 10 : step) * dir;
              const next = clamp(value + delta);
              pendingRef.current = null;
              emit(next);
              if (editing) setDraft(fmt(next));
            }
          }}
        />
        {suffix && <span className="rng-suffix">{suffix}</span>}
      </div>
    </div>
  );
}
