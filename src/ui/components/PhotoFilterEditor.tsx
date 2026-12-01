/**
 * 「照片滤镜」专用编辑器：预设下拉 + 自定拾色器 + 浓度 + 保留明度复选。
 * 颜色以 0xRRGGBB 存进 params.filterColor，内核 adjustFilter 直接读，
 * 浓度 / 保留明度沿用既有算法。
 */
import { zh } from "../../i18n";
import type { AdjustState } from "../../core/layer";
import { PHOTO_FILTER_PRESETS, photoFilterPreset, photoFilterPatch } from "../../core/photoFilterPresets";
import ColorChip from "./ColorChip";
import RangeInput from "./RangeInput";
import "./PhotoFilterEditor.css";

function packedToHex(v: number): string {
  if (!v || v < 0) return "#e8c890";
  return `#${Math.max(0, Math.min(0xffffff, Math.round(v))).toString(16).padStart(6, "0")}`;
}
function hexToPacked(hex: string): number {
  return parseInt(hex.replace("#", ""), 16) || 0;
}

export default function PhotoFilterEditor({
  st,
  setParam,
  setParams,
  commit,
}: {
  st: AdjustState;
  setParam: (id: string, value: number) => void;
  setParams: (patch: Record<string, number>) => void;
  commit: () => void;
}) {
  const p = st.params;
  const filterColor = typeof p.filterColor === "number" ? p.filterColor : 0;
  const matchedIdx = PHOTO_FILTER_PRESETS.findIndex((x) => x.color === filterColor);
  const presetIdx = matchedIdx >= 0 ? matchedIdx : 0;
  const tintHex = filterColor > 0 ? packedToHex(filterColor) : packedToHex(0xffb35c);

  const applyPreset = (idx: number) => {
    const item = PHOTO_FILTER_PRESETS[idx];
    setParams({ preset: idx, ...photoFilterPatch(photoFilterPreset(item.id)) });
    commit();
  };
  const presetLabels: Record<string, string> = {
    custom: zh.dialog.pfPreCustom, warming: zh.dialog.pfPreWarming, cooling: zh.dialog.pfPreCooling,
    red: zh.dialog.pfPreRed, orange: zh.dialog.pfPreOrange, yellow: zh.dialog.pfPreYellow,
    green: zh.dialog.pfPreGreen, cyan: zh.dialog.pfPreCyan, blue: zh.dialog.pfPreBlue,
    magenta: zh.dialog.pfPreMagenta,
  };

  return (
    <div className="pf-editor">
      <div className="pf-row">
        <label className="pf-label">{zh.dialog.pfPreset}</label>
        <select
          className="pf-select"
          value={presetIdx}
          onChange={(e) => applyPreset(Number(e.target.value))}
        >
          {PHOTO_FILTER_PRESETS.map((item, i) => (
            <option key={item.id} value={i}>{presetLabels[item.id] ?? item.label}</option>
          ))}
        </select>
      </div>
      <div className="pf-row">
        <label className="pf-label">{zh.dialog.pfColor}</label>
        <ColorChip
          hex={tintHex}
          label={zh.dialog.pfColor}
          onChange={(hex) => setParams({ preset: 0, filterColor: hexToPacked(hex) })}
          onCommit={commit}
        />
        <span className="pf-hint">{zh.dialog.pfColorHint}</span>
      </div>
      <div className="pf-row">
        <label className="pf-label">{zh.dialog.pfStrength}</label>
        <RangeInput
          className="pf-range"
          min={0}
          max={100}
          step={1}
          value={typeof p.strength === "number" ? p.strength : 0}
          aria-label={zh.dialog.pfStrength}
          onChange={(nv) => setParam("strength", nv)}
          onDragEnd={commit}
        />
        <span className="pf-val">{(p.strength ?? 0).toFixed(0)}%</span>
      </div>
      <label className="pf-check">
        <input
          type="checkbox"
          checked={(p.preserve ?? 100) > 0.5}
          onChange={(e) => {
            setParam("preserve", e.target.checked ? 100 : 0);
            commit();
          }}
        />
        {zh.dialog.pfPreserve}
      </label>
      <p className="pf-note">{zh.dialog.pfHint}</p>
    </div>
  );
}
