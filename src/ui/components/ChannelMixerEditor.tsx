/**
 * 「通道混合器」专用编辑器，按 PS 截图：输出通道下拉、源通道三滑块、
 * 常数、单色复选、预设下拉、总计 > 100% 警告。
 *
 * 参数键仍是 12 个扁平滑杆（rr/rg/rb/rc…），内核 adjustFilter 直接读，
 * 单色时三行共用红行权重，所见即所得。
 */
import { zh } from "../../i18n";
import type { AdjustState } from "../../core/layer";
import {
  MIXER_KEYS,
  MIXER_PRESETS,
  mixerHasClipping,
  mixerMonoPatch,
  mixerOutputPatch,
  mixerPreset,
  mixerTotal,
} from "../../core/channelMixerPresets";
import RangeInput from "./RangeInput";
import "./ChannelMixerEditor.css";

export default function ChannelMixerEditor({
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
  const output = Math.max(0, Math.min(2, Math.round(p.output ?? 0)));
  const mono = (p.mono ?? 0) > 0.5;
  const outKey = MIXER_KEYS[output];
  const preset = Math.max(0, Math.min(MIXER_PRESETS.length - 1, Math.round(p.preset ?? 0)));
  const srcKeys = mono ? ["r", "g", "b"] : [outKey];
  const total = mono ? mixerTotal(p, "r") : mixerTotal(p, outKey);
  const clipped = mixerHasClipping(p);
  const labels: Record<string, string> = {
    r: zh.dialog.cmRed, g: zh.dialog.cmGreen, b: zh.dialog.cmBlue,
  };

  const applyPreset = (idx: number) => {
    const presetItem = mixerPreset(MIXER_PRESETS[idx].id);
    setParams({ preset: idx, mono: 1, ...mixerMonoPatch(presetItem.weights, presetItem.constant) });
    commit();
  };
  const onOutput = (idx: number) => {
    setParams({ output: idx, ...mixerOutputPatch(idx, typeof p[`${outKey}c`] === "number" ? (p[`${outKey}c`] as number) : 0) });
    commit();
  };

  return (
    <div className="cm-editor">
      <div className="cm-row">
        <label className="cm-label">{zh.dialog.cmPreset}</label>
        <select
          className="cm-select"
          value={preset}
          onChange={(e) => applyPreset(Number(e.target.value))}
        >
          <option value={0}>{zh.dialog.cmCustom}</option>
          {MIXER_PRESETS.map((presetItem, i) => (
            <option key={presetItem.id} value={i + 1}>{presetItem.label}</option>
          ))}
        </select>
      </div>
      <div className="cm-row">
        <label className="cm-label">{zh.dialog.cmOutput}</label>
        <select className="cm-select" value={output} onChange={(e) => onOutput(Number(e.target.value))}>
          <option value={0}>{zh.dialog.cmRed}</option>
          <option value={1}>{zh.dialog.cmGreen}</option>
          <option value={2}>{zh.dialog.cmBlue}</option>
        </select>
      </div>
      <label className="cm-check">
        <input
          type="checkbox"
          checked={mono}
          onChange={(e) => {
            setParam("mono", e.target.checked ? 1 : 0);
            commit();
          }}
        />
        {zh.dialog.cmMono}
      </label>
      <div className="cm-src">
        <div className="cm-src-head">{zh.dialog.cmSources}</div>
        {srcKeys.map((srcKey) => {
          const key = `${outKey}${srcKey}`;
          const v = typeof p[key] === "number" ? (p[key] as number) : 0;
          return (
            <div className="cm-row" key={key}>
              <label className="cm-label">{labels[srcKey]}</label>
              <RangeInput
                className="cm-range"
                min={-200}
                max={200}
                step={1}
                value={v}
                aria-label={key}
                onChange={(nv) => {
                  if (mono) {
                    // 单色：三行同步写同一个源通道
                    const patch: Record<string, number> = {};
                    for (const k of MIXER_KEYS) patch[`${k}${srcKey}`] = nv;
                    setParams(patch);
                  } else setParam(key, nv);
                }}
                onDragEnd={commit}
              />
              <span className="cm-val">{v.toFixed(0)}%</span>
            </div>
          );
        })}
        <div className="cm-row">
          <label className="cm-label">{zh.dialog.cmConstant}</label>
          <RangeInput
            className="cm-range"
            min={-200}
            max={200}
            step={1}
            value={typeof p[`${outKey}c`] === "number" ? (p[`${outKey}c`] as number) : 0}
            aria-label="constant"
            onChange={(nv) => {
              if (mono) {
                const patch: Record<string, number> = {};
                for (const k of MIXER_KEYS) patch[`${k}c`] = nv;
                setParams(patch);
              } else setParam(`${outKey}c`, nv);
            }}
            onDragEnd={commit}
          />
          <span className="cm-val">{(p[`${outKey}c`] ?? 0).toFixed(0)}%</span>
        </div>
      </div>
      <div className={`cm-total ${clipped ? "warn" : ""}`}>
        {zh.dialog.cmTotal}: {total.toFixed(0)}%
        {clipped && <span className="cm-warn">⚠ {zh.dialog.cmClipping}</span>}
      </div>
    </div>
  );
}
