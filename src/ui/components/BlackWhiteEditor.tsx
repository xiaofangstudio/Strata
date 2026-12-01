/**
 * Photoshop「黑白」调整对话框：预设下拉 + 自动 + 色调复选 + 拾色器 +
 * 六色域权重滑块 + 重置。截图里露出的控件全部对账实现。
 *
 * 「自动」从合成预览图统计六个色域的像素数，调 autoBwWeights 得权重；
 * 预设走 bwPreset 真值表；色调颜色以 0xRRGGBB 打包进 params.tintColor，
 * 内核 applyPixelAdjust 的 blackwhite 分支直接读它，无转译。
 */
import { useEffect, useMemo } from "react";
import { zh } from "../../i18n";
import type { AdjustState } from "../../core/layer";
import {
  BW_PRESETS,
  BW_WEIGHT_KEYS,
  autoBwWeights,
  bwPreset,
  bwWeightPatch,
  rgbBwBucket,
} from "../../core/bwPresets";
import ColorChip from "./ColorChip";
import RangeInput from "./RangeInput";
import "./BlackWhiteEditor.css";

const DEFAULT_HEX = "#e8c890";

function packedToHex(v: number): string {
  if (!v || v < 0) return DEFAULT_HEX;
  const n = Math.max(0, Math.min(0xffffff, Math.round(v)));
  return `#${n.toString(16).padStart(6, "0")}`;
}
function hexToPacked(hex: string): number {
  return parseInt(hex.replace("#", ""), 16) || 0xe8c890;
}

export default function BlackWhiteEditor({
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
  const preset = Math.max(0, Math.min(BW_PRESETS.length - 1, Math.round(p.preset ?? 0)));
  const tintOn = (p.tint ?? 0) > 0.5;
  const tintHex = packedToHex(p.tintColor ?? 0xe8c890);

  // 预设一变，六权重走真值表（preset=0 是默认值，不是自定义）
  const applyPreset = (idx: number) => {
    setParams({ preset: idx, ...bwWeightPatch(bwPreset(BW_PRESETS[idx].id).weights) });
    commit();
  };
  const auto = () => {
    const counts = [0, 0, 0, 0, 0, 0];
    if (source) {
      try {
        const c = source.getContext("2d");
        if (c) {
          const w = Math.min(source.width, 160);
          const h = Math.min(source.height, 120);
          const data = c.getImageData(0, 0, w, h).data;
          for (let i = 0; i < data.length; i += 16) {
            if (data[i + 3] === 0) continue;
            const b = rgbBwBucket(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
            if (b >= 0) counts[b] += 1;
          }
        }
      } catch { /* 忽略取证失败，回退默认权重 */ }
    }
    setParams({ preset: 0, ...bwWeightPatch(autoBwWeights(counts)) });
    commit();
  };
  const reset = () => {
    setParams({ preset: 0, ...bwWeightPatch(bwPreset("default").weights) });
    commit();
  };

  // version 变化只用于让「自动」读到最新合成，避免闭包里的旧画布
  const versionRef = useMemo(() => version, [version]);
  useEffect(() => { void versionRef; }, [versionRef]);

  return (
    <div className="bw-editor">
      <div className="bw-row">
        <label className="bw-label">{zh.dialog.bwPreset}</label>
        <select
          className="bw-select"
          value={preset}
          onChange={(e) => applyPreset(Number(e.target.value))}
        >
          {BW_PRESETS.map((presetItem, i) => (
            <option key={presetItem.id} value={i}>{presetItem.label}</option>
          ))}
        </select>
      </div>
      <div className="bw-actions">
        <button type="button" className="btn-ghost" onClick={auto}>{zh.dialog.bwAuto}</button>
        <button type="button" className="btn-ghost" onClick={reset}>{zh.dialog.bwReset}</button>
      </div>
      <div className="bw-row bw-tint-row">
        <label className="bw-check">
          <input
            type="checkbox"
            checked={tintOn}
            onChange={(e) => {
              setParam("tint", e.target.checked ? 1 : 0);
              commit();
            }}
          />
          {zh.dialog.bwTint}
        </label>
        <ColorChip
          hex={tintHex}
          label={zh.dialog.bwTintColor}
          onChange={(hex) => setParam("tintColor", hexToPacked(hex))}
          onCommit={commit}
        />
      </div>
      <div className="bw-weights">
        {BW_WEIGHT_KEYS.map((key, i) => {
          const v = typeof p[key] === "number" ? (p[key] as number) : bwPreset("default").weights[i];
          const labels: Record<string, string> = {
            red: zh.dialog.bwChRed, yellow: zh.dialog.bwChYellow, green: zh.dialog.bwChGreen,
            cyan: zh.dialog.bwChCyan, blue: zh.dialog.bwChBlue, magenta: zh.dialog.bwChMagenta,
          };
          return (
            <div className="bw-row" key={key}>
              <label className="bw-label">{labels[key]}</label>
              <RangeInput
                className="bw-range"
                min={0}
                max={100}
                step={1}
                value={v}
                aria-label={key}
                onChange={(nv) => setParam(key, nv)}
                onDragEnd={commit}
              />
              <span className="bw-val">{v.toFixed(0)}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
