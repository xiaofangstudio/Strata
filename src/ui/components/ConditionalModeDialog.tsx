/**
 * 文件 > 自动 > 条件模式更改。
 *
 * 按 PS 对话框截图：上方「如果文档为」八种源模式多选（全部 / 无），
 * 下方「更改为」单选目标模式；目标模式带自己的转换选项。
 * 当前模式没被勾选时确定会明确提示「未转换」，而不是假装成功。
 */
import { useState } from "react";
import { zh } from "../../i18n";
import type { StrataDoc } from "../../core/document";
import type { ColorModeId, ColorModeOptions } from "../../core/imageOps";
import {
  CONDITIONAL_MODES,
  conditionalModeLabelKey,
} from "../../core/conditionalMode";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

interface Props {
  doc: StrataDoc;
  onApply: (sources: ColorModeId[], target: ColorModeId, opts: ColorModeOptions) => void;
  onClose: () => void;
}

function modeLabel(mode: ColorModeId): string {
  const table = zh.dialog as unknown as Record<string, string>;
  return table[conditionalModeLabelKey(mode)] ?? mode;
}

/** 目标模式自己的转换选项，缺省值与 ImageOpsDialog 保持一致。 */
function TargetOptions({
  target,
  opts,
  set,
}: {
  target: ColorModeId;
  opts: ColorModeOptions;
  set: (patch: Partial<ColorModeOptions>) => void;
}) {
  if (target === "bitmap") {
    return (
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.cmThreshold}</span>
        <input type="number" min={0} max={255} value={opts.threshold ?? 128}
          onChange={(e) => set({ threshold: Number(e.target.value) })} />
        <span className="sz-label">{zh.dialog.cmHalftone}</span>
        <input type="number" min={0} max={32} value={opts.halftone ?? 0}
          onChange={(e) => set({ halftone: Number(e.target.value) })} />
      </div>
    );
  }
  if (target === "duotone") {
    return (
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.cmDark}</span>
        <input type="color" value={opts.dark ?? "#1b2a4a"}
          onChange={(e) => set({ dark: e.target.value })} />
        <span className="sz-label">{zh.dialog.cmLight}</span>
        <input type="color" value={opts.light ?? "#f2d9a0"}
          onChange={(e) => set({ light: e.target.value })} />
        <span className="sz-label">{zh.dialog.cmStrength}</span>
        <input type="number" min={0} max={100} value={opts.strength ?? 100}
          onChange={(e) => set({ strength: Number(e.target.value) })} />
      </div>
    );
  }
  if (target === "indexed") {
    return (
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.cmColors}</span>
        <input type="number" min={2} max={256} value={opts.colors ?? 64}
          onChange={(e) => set({ colors: Number(e.target.value) })} />
        <span className="sz-label">{zh.dialog.cmDither}</span>
        <select value={String(opts.dither ?? "diffusion")}
          onChange={(e) => set({ dither: e.target.value as ColorModeOptions["dither"] })}>
          {([
            ["diffusion", zh.dialog.cmDitherDiffusion],
            ["none", zh.dialog.cmDitherNone],
            ["pattern", zh.dialog.cmDitherPattern],
            ["noise", zh.dialog.cmDitherNoise],
          ] as const).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </div>
    );
  }
  if (target === "cmyk") {
    return (
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.cmInkLimit}</span>
        <input type="number" min={100} max={400} value={opts.inkLimit ?? 300}
          onChange={(e) => set({ inkLimit: Number(e.target.value) })} />
        <span className="sz-label">{zh.dialog.cmUcr}</span>
        <input type="number" min={0} max={100} value={opts.ucr ?? 40}
          onChange={(e) => set({ ucr: Number(e.target.value) })} />
      </div>
    );
  }
  if (target === "lab") {
    return (
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.cmChroma}</span>
        <input type="number" min={0} max={200} value={opts.chroma ?? 110}
          onChange={(e) => set({ chroma: Number(e.target.value) })} />
      </div>
    );
  }
  return null;
}

export default function ConditionalModeDialog({ doc, onApply, onClose }: Props) {
  const [sources, setSources] = useState<ColorModeId[]>(() =>
    doc.colorMode ? [doc.colorMode] : ["rgb"],
  );
  const [target, setTarget] = useState<ColorModeId>("rgb");
  const [opts, setOpts] = useState<ColorModeOptions>({});

  const toggle = (mode: ColorModeId) => {
    setSources((prev) =>
      prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode],
    );
  };
  const patch = (p: Partial<ColorModeOptions>) => setOpts((prev) => ({ ...prev, ...p }));

  return (
    <DraggableModal id="conditional-mode" title={zh.dialog.conditionalModeTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.conditionalModeLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.conditionalModeSources}</span>
        <div className="sz-radio-col">
          {CONDITIONAL_MODES.map((m) => (
            <label key={m} className="cd-check">
              <input type="checkbox" checked={sources.includes(m)} onChange={() => toggle(m)} />
              <span>{modeLabel(m)}</span>
            </label>
          ))}
        </div>
        <div className="sz-label" />
        <div className="sz-check-row">
          <button type="button" className="btn" onClick={() => setSources([...CONDITIONAL_MODES])}>
            {zh.dialog.conditionalModeAll}
          </button>
          <button type="button" className="btn" onClick={() => setSources([])}>
            {zh.dialog.conditionalModeNone}
          </button>
        </div>
        <span className="sz-label">{zh.dialog.conditionalModeTarget}</span>
        <select value={target} onChange={(e) => setTarget(e.target.value as ColorModeId)}>
          {CONDITIONAL_MODES.map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}
        </select>
        <span className="sz-label" />
        <p className="modal-hint">
          {zh.dialog.conditionalModeCurrent} {modeLabel(doc.colorMode ?? "rgb")}
        </p>
      </div>
      <p className="modal-lead">{zh.dialog.conditionalModeOpts}</p>
      <TargetOptions target={target} opts={opts} set={patch} />
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>{zh.dialog.cancel}</button>
        <button type="button" className="btn-primary" onClick={() => onApply(sources, target, opts)}>
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
