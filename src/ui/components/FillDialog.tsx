/**
 * 编辑 > 填充对话框（对齐 PS 的「内容 / 混合」两段式布局）。
 *
 * 截图验收：使用下拉必须给出前景色 / 背景色 / 图案 / 白色 / 黑色 / 50% 灰色；
 * 图案要能从自定义图案库里挑；混合区有模式、不透明度、保留透明区域。
 * 这里只管输入，真正的像素合成在 core/layerOps::fillSelection。
 */
import { BLEND_MODES, type BlendId } from "../../core/layer";
import { zh } from "../../i18n";
import ColorChip from "./ColorChip";
import PatternPresetPicker from "./PatternPresetPicker";
import { Check } from "./controls";
import DraggableModal from "./DraggableModal";
import "./FillDialog.css";

export type FillContent = "foreground" | "background" | "pattern" | "history" | "white" | "black" | "gray";

export interface FillDialogValue {
  content: FillContent;
  color: string;
  patternId: string;
  blend: BlendId;
  opacity: string;
  preserveTransparency: boolean;
}

const CONTENT_OPTIONS: readonly FillContent[] = [
  "foreground",
  "background",
  "pattern",
  "history",
  "white",
  "black",
  "gray",
];

const CONTENT_LABEL: Record<FillContent, string> = {
  foreground: zh.dialog.fillForeground,
  background: zh.dialog.fillBackground,
  pattern: zh.dialog.fillPattern,
  history: zh.dialog.fillHistory,
  white: zh.dialog.fillWhite,
  black: zh.dialog.fillBlack,
  gray: zh.dialog.fillGray,
};

interface Props {
  value: FillDialogValue;
  onChange: (value: FillDialogValue) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function FillDialog({ value, onChange, onCancel, onConfirm }: Props) {
  const patch = (next: Partial<FillDialogValue>) => onChange({ ...value, ...next });
  const needsColor = value.content === "foreground" || value.content === "background";

  return (
    <DraggableModal id="fill"
      title={zh.dialog.fillTitle}
      onClose={onCancel}
      width={430}
      footer={
        <>
          <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>
            {zh.dialog.cancel}
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={onConfirm}>
            {zh.dialog.confirm}
          </button>
        </>
      }
    >
      <p className="isz-hint">{zh.dialog.fillHint}</p>

      <fieldset className="fd-group">
        <legend>{zh.dialog.fillContentGroup}</legend>
        <label className="field-row">
          <span className="field">
            <span className="field-label">{zh.dialog.fillUse}</span>
            <span className="field-input">
              <select
                className="fd-select"
                value={value.content}
                onChange={(e) => patch({ content: e.target.value as FillContent })}
              >
                {CONTENT_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {CONTENT_LABEL[c]}
                  </option>
                ))}
              </select>
            </span>
          </span>
        </label>
        {needsColor && (
          <div className="field-row">
            <div className="field">
              <span className="field-label">{zh.dialog.fillColor}</span>
              <span className="field-input">
                <ColorChip
                  hex={value.color}
                  label={zh.dialog.fillColor}
                  onChange={(color) => patch({ color })}
                />
              </span>
            </div>
          </div>
        )}
        {value.content === "pattern" && (
          <div className="fd-pattern-row">
            <span className="field-label">{zh.dialog.fillPattern}</span>
            <PatternPresetPicker
              value={value.patternId}
              onChange={(patternId) => patch({ patternId })}
            />
          </div>
        )}
      </fieldset>

      <fieldset className="fd-group">
        <legend>{zh.dialog.fillBlendGroup}</legend>
        <div className="field-row">
          <label className="field">
            <span className="field-label">{zh.dialog.fillMode}</span>
            <span className="field-input">
              <select
                className="fd-select"
                value={value.blend}
                onChange={(e) => patch({ blend: e.target.value as BlendId })}
              >
                {BLEND_MODES.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field">
            <span className="field-label">{zh.dialog.fillOpacity}</span>
            <span className="field-input">
              <input
                type="number"
                min={1}
                max={100}
                value={value.opacity}
                onChange={(e) => patch({ opacity: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && onConfirm()}
              />
              <span className="field-unit">%</span>
            </span>
          </label>
        </div>
        <Check
          label={zh.dialog.fillPreserve}
          on={value.preserveTransparency}
          onChange={(preserveTransparency) => patch({ preserveTransparency })}
          hint={zh.dialog.fillPreserveHint}
        />
      </fieldset>
    </DraggableModal>
  );
}
