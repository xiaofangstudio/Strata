/**
 * 自绘拾色器。
 *
 * 不依赖原生 `<input type="color">` —— 在 WebView2 里它有时根本弹不出来，
 * 点上去像没反应，于是「所有换颜色的地方全不起作用」。这里自己画一套：
 *
 *   · 饱和度-明度方块（拖动手感与 PS 一致）
 *   · 色相条
 *   · 十六进制输入
 *   · 一排常用色
 *
 * 拖动过程中即时回调 `onChange`，松手也不用确认 —— 全平台行为一致。
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
} from "react";
import { colorWarnings } from "../../core/colorWarnings";
import { zh } from "../../i18n";
import {
  COLOR_PRESETS,
  hexToHsv,
  hexToRgb,
  hsvToHex,
  normalizeHex,
  rgbToHex,
  rgbToHsv,
} from "../color-utils";
import "./picker.css";
import RangeInput from "./RangeInput";
import ColorWheel from "./ColorWheel";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface ColorPickerProps {
  hex: string;
  onChange: (hex: string) => void;
  /**
   * 详细模式：在 SV 方块 / 色相条之外再给一套 RGB、HSB 数值滑杆。
   * 常驻调色面板用它；工具轨、色块浮层仍用紧凑形态。
   */
  detailed?: boolean;
  /**
   * `full`（默认）= 竖向：SV 方块 → 横向色相条 → 十六进制。
   * `sv` = 横向：左边大 SV 方块、右边竖色相条，数值行交给调用方
   * （右侧常驻调色面板用，与 PhotoCraft 的颜色页同构）。
   */
  variant?: "full" | "sv";
}

type ChannelMode = "rgb" | "hsb";

export default function ColorPicker({
  hex,
  onChange,
  detailed = false,
  variant = "full",
}: ColorPickerProps) {
  const safe = normalizeHex(hex) ?? "#000000";
  const [hsv, setHsv] = useState(() => hexToHsv(safe));
  /** 取色盘形态：色轮是新的那套（默认），方块留给 PS 老习惯 */
  const [disk, setDisk] = useState<"wheel" | "square">(() => {
    try {
      return window.localStorage.getItem("strata.picker.disk") === "square" ? "square" : "wheel";
    } catch {
      return "wheel";
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("strata.picker.disk", disk);
    } catch {
      /* 存不下也不影响用 */
    }
  }, [disk]);
  /** 上一次由本组件发出去的颜色，用来区分「外部改的」与「自己改的」，避免回灌。 */
  const emitted = useRef(safe);

  useEffect(() => {
    if (safe.toLowerCase() === emitted.current.toLowerCase()) return;
    emitted.current = safe;
    setHsv(hexToHsv(safe));
  }, [safe]);

  const commit = (next: { h: number; s: number; v: number }) => {
    setHsv(next);
    const out = hsvToHex(next.h, next.s, next.v);
    emitted.current = out;
    onChange(out);
  };

  /**
   * RGB 滑杆：灰阶（饱和度归零）时 HSV 会丢掉色相，
   * 这里沿用当前色相，避免在灰阶附近来回拖时色相条突然跳回红色。
   */
  const commitRgb = (r: number, g: number, b: number) => {
    const next = rgbToHsv(r, g, b);
    if (next.s === 0 || next.v === 0) next.h = hsv.h;
    if (next.v === 0) next.s = hsv.s;
    commit(next);
  };

  const [mode, setMode] = useState<ChannelMode>("rgb");

  const drag = useRef<"sv" | "hue" | "hue-v" | null>(null);

  const pickSv = (el: HTMLElement, cx: number, cy: number) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    commit({
      h: hsv.h,
      s: clamp01((cx - r.left) / r.width),
      v: 1 - clamp01((cy - r.top) / r.height),
    });
  };

  const pickHue = (el: HTMLElement, cx: number, cy: number, vertical: boolean) => {
    const r = el.getBoundingClientRect();
    // 近黑色（明度和饱和度都趋零）时点色相条，结果依然近乎全黑 ——
    // 这就是「调什么颜色都是黑的」的根因：默认前景色 #17171c 明度只有 11%，
    // 只改色相救不回来。此时把饱和度/明度拉满，让所选色相立刻可见。
    const lift = hsv.s < 0.12 && hsv.v < 0.2;
    const s = lift ? 1 : hsv.s;
    const v = lift ? 1 : hsv.v;
    if (vertical) {
      if (r.height === 0) return;
      commit({ h: clamp01((cy - r.top) / r.height) * 360, s, v });
      return;
    }
    if (r.width === 0) return;
    commit({ h: clamp01((cx - r.left) / r.width) * 360, s, v });
  };

  type DragKind = "sv" | "hue" | "hue-v";

  const down = (kind: DragKind) => (e: RPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    drag.current = kind;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 指针已失效时忽略，拖动仍可继续 */
    }
    if (kind === "sv") pickSv(e.currentTarget, e.clientX, e.clientY);
    else pickHue(e.currentTarget, e.clientX, e.clientY, kind === "hue-v");
  };

  const move = (kind: DragKind) => (e: RPointerEvent<HTMLDivElement>) => {
    if (drag.current !== kind) return;
    if (kind === "sv") pickSv(e.currentTarget, e.clientX, e.clientY);
    else pickHue(e.currentTarget, e.clientX, e.clientY, kind === "hue-v");
  };

  const up = (e: RPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 已释放 */
    }
  };

  const cur = hsvToHex(hsv.h, hsv.s, hsv.v);
  const hueHex = hsvToHex(hsv.h, 1, 1);
  const fix = (next: string) => commit(hexToHsv(next));

  // 横排形态：大 SV 方块 + 竖色相条。十六进制 / RGB 由调用方排在下面。
  if (variant === "sv") {
    return (
      <div className="cp cp-inline">
        <div
          className="cp-sv cp-sv-inline"
          style={{
            background:
              `linear-gradient(to top, #000, rgba(0,0,0,0)),` +
              `linear-gradient(to right, #fff, ${hueHex})`,
          }}
          role="slider"
          aria-label={zh.options.colorSv}
          aria-valuetext={cur}
          onPointerDown={down("sv")}
          onPointerMove={move("sv")}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <span
            className="cp-knob"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: cur }}
          />
        </div>

        <div
          className="cp-hue-v"
          role="slider"
          aria-label={zh.options.colorHue}
          aria-valuetext={String(Math.round(hsv.h))}
          onPointerDown={down("hue-v")}
          onPointerMove={move("hue-v")}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <span
            className="cp-knob cp-knob-huev"
            style={{ top: `${(hsv.h / 360) * 100}%`, background: hueHex }}
          />
        </div>
      </div>
    );
  }

  const { r, g, b } = hexToRgb(cur);

  return (
    <div className="cp">
      {/* 取色盘形态：色轮（默认，新的那套）/ 方块（PS 老习惯）。
          两种都在，用户按习惯选；选择记在本地，下次点开还是同一个。 */}
      <div className="cp-mode" role="tablist" aria-label="取色盘形态">
        <button
          type="button"
          role="tab"
          aria-selected={disk === "wheel"}
          className={disk === "wheel" ? "cp-mode-btn is-on" : "cp-mode-btn"}
          onClick={() => setDisk("wheel")}
        >
          色轮
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={disk === "square"}
          className={disk === "square" ? "cp-mode-btn is-on" : "cp-mode-btn"}
          onClick={() => setDisk("square")}
        >
          方块
        </button>
      </div>

      {disk === "wheel" ? (
        <div className="cp-wheel-wrap">
          <ColorWheel
            size={232}
            hex={cur}
            onChange={(next) => {
              emitted.current = next;
              onChange(next);
            }}
          />
        </div>
      ) : (
        <>
      <div
        className="cp-sv"
        style={{
          background:
            `linear-gradient(to top, #000, rgba(0,0,0,0)),` +
            `linear-gradient(to right, #fff, ${hueHex})`,
        }}
        role="slider"
        aria-label={zh.options.colorSv}
        aria-valuetext={cur}
        onPointerDown={down("sv")}
        onPointerMove={move("sv")}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span
          className="cp-knob"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: cur }}
        />
      </div>

      <div
        className="cp-hue"
        role="slider"
        aria-label={zh.options.colorHue}
        aria-valuetext={String(Math.round(hsv.h))}
        onPointerDown={down("hue")}
        onPointerMove={move("hue")}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span className="cp-knob cp-knob-hue" style={{ left: `${(hsv.h / 360) * 100}%`, background: hueHex }} />
      </div>
        </>
      )}

      <div className="cp-foot">
        <span className="cp-preview" style={{ background: cur }} />
        <span className="cp-hash">#</span>
        <HexBox hex={cur} onHex={(v) => commit(hexToHsv(v))} />
      </div>

      <ColorWarningsRow hex={cur} onFix={fix} />

      {detailed && (
        <div className="cp-detail">
          <div className="cp-tabs" role="tablist" aria-label={zh.colorPanel.numeric}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "rgb"}
              className={mode === "rgb" ? "cp-tab is-on" : "cp-tab"}
              onClick={() => setMode("rgb")}
            >
              RGB
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "hsb"}
              className={mode === "hsb" ? "cp-tab is-on" : "cp-tab"}
              onClick={() => setMode("hsb")}
            >
              HSB
            </button>
          </div>

          {mode === "rgb" ? (
            <>
              <RangeRow
                label="R"
                aria={zh.colorPanel.red}
                value={r}
                max={255}
                track={`linear-gradient(to right, ${rgbToHex(0, g, b)}, ${rgbToHex(255, g, b)})`}
                onChange={(v) => commitRgb(v, g, b)}
              />
              <RangeRow
                label="G"
                aria={zh.colorPanel.green}
                value={g}
                max={255}
                track={`linear-gradient(to right, ${rgbToHex(r, 0, b)}, ${rgbToHex(r, 255, b)})`}
                onChange={(v) => commitRgb(r, v, b)}
              />
              <RangeRow
                label="B"
                aria={zh.colorPanel.blue}
                value={b}
                max={255}
                track={`linear-gradient(to right, ${rgbToHex(r, g, 0)}, ${rgbToHex(r, g, 255)})`}
                onChange={(v) => commitRgb(r, g, v)}
              />
            </>
          ) : (
            <>
              <RangeRow
                label="H"
                aria={zh.options.colorHue}
                value={Math.round(hsv.h)}
                max={360}
                track="linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)"
                onChange={(v) => commit({ h: v, s: hsv.s, v: hsv.v })}
              />
              <RangeRow
                label="S"
                aria={zh.colorPanel.saturation}
                value={Math.round(hsv.s * 100)}
                max={100}
                track={`linear-gradient(to right, ${hsvToHex(hsv.h, 0, hsv.v)}, ${hueHex})`}
                onChange={(v) => commit({ h: hsv.h, s: v / 100, v: hsv.v })}
              />
              <RangeRow
                label="B"
                aria={zh.colorPanel.brightness}
                value={Math.round(hsv.v * 100)}
                max={100}
                track={`linear-gradient(to right, #000000, ${hsvToHex(hsv.h, hsv.s, 1)})`}
                onChange={(v) => commit({ h: hsv.h, s: hsv.s, v: v / 100 })}
              />
            </>
          )}
        </div>
      )}

      {!detailed && (
        <div className="cp-presets" role="group" aria-label={zh.options.colorPresets}>
          {COLOR_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className={p === cur ? "cp-preset is-on" : "cp-preset"}
              style={{ background: p }}
              title={p.toUpperCase()}
              aria-label={p.toUpperCase()}
              onClick={() => commit(hexToHsv(p))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** 一条通道：滑杆 + 数字框，拖与打都能改。 */
function RangeRow({
  label,
  aria,
  value,
  max,
  track,
  onChange,
}: {
  label: string;
  aria: string;
  value: number;
  max: number;
  track: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="cp-row">
      <span className="cp-row-label">{label}</span>
      <RangeInput
        className="cp-range"
        min={0}
        max={max}
        value={value}
        aria-label={aria}
        style={{ "--cp-track": track } as CSSProperties}
        onChange={onChange}
      />
      <NumBox value={value} max={max} aria={aria} onChange={onChange} />
    </div>
  );
}

/** 数字框：打字过程中不打断，合法数字即时生效，失焦时回填当前值。 */
export function NumBox({
  value,
  max,
  aria,
  onChange,
}: {
  value: number;
  max: number;
  aria: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const push = (raw: string) => {
    if (raw.trim() === "") return;
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    onChange(Math.min(max, Math.max(0, Math.round(n))));
  };

  /**
   * 横向拖动改值（达芬奇那套 scrub）。
   *
   * 判定逻辑有个死区：先按住不动、位移超过 4px 才进入拖动模式 ——
   * 否则用户想点进去改数字，手指一抖就把值改了。
   * 进入拖动模式才 capture 指针，单击仍然是「聚焦 + 直接打字」。
   */
  const scrub = useRef<{ x: number; base: number; moved: boolean } | null>(null);

  const stopScrub = () => {
    if (!scrub.current) return;
    scrub.current = null;
    document.body.classList.remove("is-scrubbing");
  };

  return (
    <input
      type="number"
      className="cp-num"
      min={0}
      max={max}
      value={draft}
      aria-label={aria}
      title={`${aria}：左右拖动可调，按住 Shift 微调`}
      onChange={(e) => {
        setDraft(e.target.value);
        push(e.target.value);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        scrub.current = { x: e.clientX, base: value, moved: false };
      }}
      onPointerMove={(e) => {
        const d = scrub.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 4) return;
          d.moved = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          document.body.classList.add("is-scrubbing");
        }
        // 200 屏幕像素走完整个区间；按住 Shift 缩到 1/5 步长便于精调
        const span = Math.max(1, max);
        const k = e.shiftKey ? 0.2 : 1;
        const next = Math.max(0, Math.min(max, Math.round(d.base + (dx / 200) * span * k)));
        if (next === Number(draft)) return;
        setDraft(String(next));
        onChange(next);
      }}
      onPointerUp={stopScrub}
      onPointerCancel={stopScrub}
      onLostPointerCapture={stopScrub}
      onBlur={() => {
        stopScrub();
        setDraft(String(value));
      }}
    />
  );
}

/**
 * 十六进制输入：边打字边校验，完整合法的一串立刻生效；
 * 回车补交当前草稿，失焦时草稿合法就采纳、不合法才回滚 ——
 * 不能让用户打了一半点别处就把颜色弄丢。
 */
/**
 * 颜色警告条。只在真有问题时出现，每条都带一键修正 —— 只警告不给解法
 * 等于让用户自己猜最近的安全色，那是网页表单式的假专业。
 */
export function ColorWarningsRow({ hex, onFix }: { hex: string; onFix: (hex: string) => void }) {
  const w = colorWarnings(hex);
  if (w.webSafe && !w.outOfGamut) return null;
  return (
    <div className="cpw-row" role="status">
      {w.outOfGamut && (
        <button
          type="button"
          className="cpw-item"
          title={zh.dialog.cpFixGamut}
          onClick={() => onFix(w.nearestGamut)}
        >
          <span className="cpw-icon" aria-hidden="true">!</span>
          <span className="cpw-text">{zh.dialog.cpOutOfGamut}</span>
          <span className="cpw-fix">{zh.dialog.cpFixGamut}</span>
        </button>
      )}
      {!w.webSafe && (
        <button
          type="button"
          className="cpw-item"
          title={zh.dialog.cpFixWebSafe}
          onClick={() => onFix(w.nearestWebSafe)}
        >
          <span className="cpw-icon" aria-hidden="true">!</span>
          <span className="cpw-text">{zh.dialog.cpNotWebSafe}</span>
          <span className="cpw-fix">{zh.dialog.cpFixWebSafe}</span>
        </button>
      )}
    </div>
  );
}

export function HexBox({ hex, onHex }: { hex: string; onHex: (hex: string) => void }) {
  const short = hex.replace("#", "").toUpperCase();
  const [draft, setDraft] = useState(short);
  useEffect(() => setDraft(short), [short]);

  /** 尝试把当前草稿提交成颜色；合法返回 true，非法返回 false。 */
  const tryCommit = (value: string): boolean => {
    const ok = normalizeHex(value);
    if (!ok) return false;
    onHex(ok);
    return true;
  };

  return (
    <input
      className="cp-hex"
      value={draft}
      spellCheck={false}
      maxLength={7}
      aria-label={zh.options.colorHex}
      onChange={(e) => {
        setDraft(e.target.value);
        tryCommit(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          if (tryCommit(draft)) setDraft(normalizeHex(draft)!.replace("#", "").toUpperCase());
        }
      }}
      onBlur={() => {
        if (!tryCommit(draft)) setDraft(short);
      }}
    />
  );
}
