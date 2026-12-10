/**
 * Photoshop「变化」命令的缩略图矩阵编辑器。
 *
 * 截图里的控件一个不少：原稿 / 当前挑选双缩略图、阴影 / 中间调 / 高光 /
 * 饱和度四档、精细—粗糙、六色缩略图、较亮 / 渐暗、显示剪贴板、保存 / 载入。
 * 每一格都是拿真实像素内核算出来的缩略图，点一下就把对应参数 +1，
 * 主画布、窗口预览、九宫格三处共用同一段算法，绝无「假预览」。
 */
import { useEffect, useMemo, useRef } from "react";
import { zh } from "../../i18n";
import {
  VARIATION_COLORS,
  applyVariationsPixel,
  variationStep,
  type VariationTarget,
} from "../../core/variations";
import type { AdjustState } from "../../core/layer";
import RangeInput from "./RangeInput";
import "./VariationsEditor.css";

const TW = 104;
const TH = 78;
const PRESET_KEY = "strata.variations.presets";

interface ThumbSpec {
  key: string;
  label: string;
  /** 这一格相对当前参数额外叠加的键 */
  bump?: string;
}

const TARGETS: { label: string; value: number }[] = [
  { label: "阴影", value: 0 },
  { label: "中间调", value: 1 },
  { label: "高光", value: 2 },
  { label: "饱和度", value: 3 },
];

/** 从源画布缩采样一张缩略图，应用给定参数后写到目标 canvas。 */
function paintThumb(
  src: HTMLCanvasElement | null | undefined,
  dst: HTMLCanvasElement | null,
  params: Record<string, number>,
  showClipping: boolean,
): void {
  if (!dst) return;
  const c = dst.getContext("2d");
  if (!c) return;
  if (!src) {
    c.clearRect(0, 0, TW, TH);
    return;
  }
  try {
    c.clearRect(0, 0, TW, TH);
    c.drawImage(src, 0, 0, TW, TH);
    const data = c.getImageData(0, 0, TW, TH);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const res = applyVariationsPixel(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, params);
      if (showClipping && res.clipped) {
        d[i] = 255;
        d[i + 1] = 0;
        d[i + 2] = 255;
      } else {
        d[i] = Math.round(res.rgb[0] * 255);
        d[i + 1] = Math.round(res.rgb[1] * 255);
        d[i + 2] = Math.round(res.rgb[2] * 255);
      }
    }
    c.putImageData(data, 0, 0);
  } catch {
    // 源画布跨域 / 尚未就绪时保留空白，不影响参数操作
  }
}

function readPresets(): Record<string, Record<string, number>> {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Record<string, number>>) : {};
  } catch {
    return {};
  }
}

function writePresets(p: Record<string, Record<string, number>>): void {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(p));
  } catch {
    /* 隐私模式下忽略 */
  }
}

export default function VariationsEditor({
  st,
  source,
  version,
  setParam,
  setParams,
  commit,
}: {
  st: AdjustState;
  source: HTMLCanvasElement | null | undefined;
  version: number;
  setParam: (id: string, value: number) => void;
  setParams: (patch: Record<string, number>) => void;
  commit: () => void;
}) {
  const p = st.params;
  const targetVal = Math.round(typeof p.target === "number" ? p.target : 1);
  const target: VariationTarget = (["shadows", "midtones", "highlights", "saturation"] as const)[
    targetVal
  ] ?? "midtones";
  const coarse = Math.round(typeof p.coarse === "number" ? p.coarse : 2);
  const showClipping = (p.showClipping ?? 0) > 0.5;
  const n = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : 0);

  const originalRef = useRef<HTMLCanvasElement>(null);
  const currentRef = useRef<HTMLCanvasElement>(null);
  const cellRefs = useRef<(HTMLCanvasElement | null)[]>([]);

  const cells: ThumbSpec[] = useMemo(() => {
    if (target === "saturation") {
      return [
        { key: "satUp", label: "高饱和度", bump: "satUp" },
        { key: "center", label: "当前挑选" },
        { key: "satDown", label: "低饱和度", bump: "satDown" },
      ];
    }
    return [
      ...VARIATION_COLORS.map((c) => ({ key: c.key, label: c.label, bump: c.key })),
      { key: "center", label: "当前挑选" },
      { key: "brighter", label: "较亮", bump: "brighter" },
      { key: "darker", label: "渐暗", bump: "darker" },
    ];
  }, [target]);

  // 每格用「当前参数 + 这一下」渲染；原稿用空参数，当前挑选用当前参数。
  useEffect(() => {
    paintThumb(source, originalRef.current, {}, false);
    paintThumb(source, currentRef.current, p, showClipping);
    cells.forEach((cell, i) => {
      const bumped = cell.bump ? { ...p, [cell.bump]: n(cell.bump) + 1 } : { ...p };
      paintThumb(source, cellRefs.current[i], bumped, showClipping);
    });
    // version 变化代表合成画布换了新帧，必须重画缩略图
  }, [source, version, JSON.stringify(p), showClipping, cells]);

  const bump = (key: string) => {
    setParam(key, n(key) + 1);
    commit();
  };
  const reset = () => {
    const clean: Record<string, number> = { target: targetVal, coarse, showClipping: 0 };
    for (const c of VARIATION_COLORS) clean[c.key] = 0;
    for (const k of ["brighter", "darker", "satUp", "satDown"]) clean[k] = 0;
    setParams(clean);
    commit();
  };
  const savePreset = () => {
    const name = globalThis.prompt?.(zh.dialog.varPresetName, "自定义")?.trim();
    if (!name) return;
    const all = readPresets();
    all[name] = { ...p };
    writePresets(all);
  };
  const loadPreset = () => {
    const all = readPresets();
    const names = Object.keys(all);
    if (!names.length) {
      globalThis.alert?.(zh.dialog.varPresetNone);
      return;
    }
    const name = globalThis.prompt?.(zh.dialog.varPresetPick, names.join(" / "))?.trim();
    const chosen = name && all[name] ? all[name] : null;
    if (!chosen) return;
    setParams({ ...chosen });
    commit();
  };

  const gridCls = target === "saturation" ? "va-grid va-grid-sat" : "va-grid";

  return (
    <div className="va-editor">
      <div className="va-top">
        <div className="va-thumb-pair">
          <canvas ref={originalRef} width={TW} height={TH} className="va-thumb" />
          <span>{zh.dialog.varOriginal}</span>
        </div>
        <button type="button" className="va-thumb-pair va-thumb-btn" onClick={reset} title={zh.dialog.varResetHint}>
          <canvas ref={currentRef} width={TW} height={TH} className="va-thumb" />
          <span>{zh.dialog.varCurrent}</span>
        </button>
      </div>

      <div className="va-row">
        <span className="va-label">{zh.dialog.varTarget}</span>
        <div className="va-targets">
          {TARGETS.map((t) => (
            <button
              type="button"
              key={t.value}
              className={`va-target ${targetVal === t.value ? "on" : ""}`}
              onClick={() => {
                setParam("target", t.value);
                commit();
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="va-row">
        <span className="va-label">{zh.dialog.varCoarse}</span>
        <RangeInput
          className="va-range"
          min={0}
          max={8}
          step={1}
          value={coarse}
          aria-label={zh.dialog.varCoarse}
          onChange={(v) => setParam("coarse", v)}
          onDragEnd={commit}
        />
        <span className="va-step">{((variationStep(coarse) * 100) | 0)}%</span>
      </div>

      <div className={gridCls}>
        {cells.map((cell, i) => (
          <button
            type="button"
            key={cell.key}
            className={`va-cell ${cell.key === "center" ? "va-cell-center" : ""}`}
            onClick={() => cell.bump && bump(cell.bump)}
            disabled={!cell.bump}
          >
            <canvas
              ref={(el) => {
                cellRefs.current[i] = el;
              }}
              width={TW}
              height={TH}
              className="va-thumb"
            />
            <span>{cell.label}</span>
          </button>
        ))}
      </div>

      <div className="va-bottom">
        <label className="va-check">
          <input
            type="checkbox"
            checked={showClipping}
            onChange={(e) => {
              setParam("showClipping", e.target.checked ? 1 : 0);
              commit();
            }}
          />
          {zh.dialog.varShowClipping}
        </label>
        <span className="va-spacer" />
        <button type="button" className="btn-ghost" onClick={savePreset}>{zh.dialog.varSave}</button>
        <button type="button" className="btn-ghost" onClick={loadPreset}>{zh.dialog.varLoad}</button>
      </div>
    </div>
  );
}
