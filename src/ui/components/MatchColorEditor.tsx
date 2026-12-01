/**
 * 「匹配颜色」专用编辑器：源文档 / 源图层下拉 + 「使用选区计算」+
 * 明亮度 / 颜色强度 / 渐隐 / 中和。选源时从源图层 surface 现算统计，
 * 存进 AdjustState.matchSource（纯数字，可落盘、可深拷贝），
 * 内核 applyMatchColorWithStats 直接读它 —— 真跨文档匹配，不是假下拉。
 */
import { useMemo } from "react";
import type { StrataDoc } from "../../core/document";
import type { AdjustState } from "../../core/layer";
import { readPixels } from "../../engine/surface";
import { matchStatsFromImage } from "../../core/matchColor";
import { selectionBounds } from "../../core/selection";
import { zh } from "../../i18n";
import RangeInput from "./RangeInput";
import "./MatchColorEditor.css";

const NO_SOURCE = "__none__";

export default function MatchColorEditor({
  doc,
  docs,
  st,
  setParam,
  setAdjustPatch,
  commit,
}: {
  doc: StrataDoc;
  docs?: StrataDoc[];
  st: AdjustState;
  setParam: (id: string, value: number) => void;
  setAdjustPatch: (patch: Partial<AdjustState>) => void;
  commit: () => void;
}) {
  const p = st.params;
  const allDocs = useMemo(() => (docs && docs.length ? docs : [doc]), [docs, doc]);
  const sourceKey = st.matchSourceLabel ?? NO_SOURCE;

  // 每个文档里可选的像素层（surface 是真画布，能取像素）
  const options = allDocs.flatMap((d) =>
    d.layers
      .filter((l) => l.kind === "pixel" && l.visible)
      .map((l) => ({ value: `${d.id}::${l.id}`, label: `${d.name} / ${l.name}` })),
  );

  const useSelection = (p.useSelection ?? 0) > 0.5;

  const onSource = (value: string) => {
    if (value === NO_SOURCE) {
      setAdjustPatch({ matchSource: undefined, matchSourceLabel: undefined });
      commit();
      return;
    }
    const [docId, layerId] = value.split("::");
    const srcDoc = allDocs.find((d) => d.id === docId);
    const layer = srcDoc?.layers.find((l) => l.id === layerId);
    if (!srcDoc || !layer || layer.kind !== "pixel") return;
    try {
      const img = readPixels(layer.surface);
      // 选区计算：PS 里「使用选区计算」对源/目标都按选区统计；这里按目标文档
      // 的选区矩形对源同坐标取样（跨文档尺寸不同时退化为全图，避免越界）。
      const sel = doc.selection;
      const rect = useSelection && sel && srcDoc.width === doc.width && srcDoc.height === doc.height
        ? selectionBounds(sel) ?? undefined
        : undefined;
      const stats = matchStatsFromImage(img, rect);
      if (!stats) return;
      const label = `${srcDoc.name} / ${layer.name}`;
      setAdjustPatch({ matchSource: stats, matchSourceLabel: label });
      commit();
    } catch {
      /* 源画布不可读时保留原统计 */
    }
  };

  return (
    <div className="mc-editor">
      <div className="mc-row">
        <label className="mc-label">{zh.dialog.mcSourceDoc}</label>
        <select className="mc-select" value={sourceKey} onChange={(e) => onSource(e.target.value)}>
          <option value={NO_SOURCE}>{zh.dialog.mcNone}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
      <label className="mc-check">
        <input
          type="checkbox"
          checked={useSelection}
          onChange={(e) => { setParam("useSelection", e.target.checked ? 1 : 0); commit(); }}
        />
        {zh.dialog.mcUseSelection}
      </label>
      <div className="mc-sliders">
        {([
          ["luminance", zh.dialog.mcLuminance, 0, 200],
          ["intensity", zh.dialog.mcIntensity, 0, 200],
          ["fade", zh.dialog.mcFade, 0, 100],
        ] as const).map(([key, label, min, max]) => (
          <div className="mc-row" key={key}>
            <label className="mc-label">{label}</label>
            <RangeInput
              className="mc-range"
              min={min}
              max={max}
              step={1}
              value={typeof p[key] === "number" ? (p[key] as number) : 100}
              aria-label={label}
              onChange={(nv) => setParam(key, nv)}
              onDragEnd={commit}
            />
            <span className="mc-val">{(p[key] ?? 100).toFixed(0)}%</span>
          </div>
        ))}
      </div>
      <label className="mc-check">
        <input
          type="checkbox"
          checked={(p.neutralize ?? 0) > 0.5}
          onChange={(e) => { setParam("neutralize", e.target.checked ? 1 : 0); commit(); }}
        />
        {zh.dialog.mcNeutralize}
      </label>
      <p className="mc-note">
        {st.matchSourceLabel
          ? `${zh.dialog.mcSourceLabel}: ${st.matchSourceLabel}`
          : zh.dialog.mcSelfHint}
      </p>
    </div>
  );
}
