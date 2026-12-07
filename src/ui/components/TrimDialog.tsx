/**
 * 图像 > 裁切（Trim）对话框 —— 与「裁剪」不同：按透明像素或角像素颜色
 * 自动修掉四周，不依赖选区。PS 截图控件：基准三选一 + 顶/底/左/右勾选。
 */
import { useState } from "react";
import { zh } from "../../i18n";
import { TRIM_ALL_EDGES, type TrimBasedOn, type TrimEdges } from "../../core/layerOps";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

interface Props {
  onApply: (basedOn: TrimBasedOn, edges: TrimEdges) => void;
  onClose: () => void;
}

const BASE_OPTIONS: readonly { value: TrimBasedOn; label: string }[] = [
  { value: "transparent", label: "transparent" },
  { value: "topLeft", label: "topLeft" },
  { value: "bottomRight", label: "bottomRight" },
];

export default function TrimDialog({ onApply, onClose }: Props) {
  const [basedOn, setBasedOn] = useState<TrimBasedOn>("transparent");
  const [edges, setEdges] = useState<TrimEdges>({ ...TRIM_ALL_EDGES });

  return (
    <DraggableModal id="trim" title={zh.dialog.trimTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.trimLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.trimBasedOn}</span>
        <div className="sz-radio-col">
          {BASE_OPTIONS.map((o) => (
            <label key={o.value} className="cd-check">
              <input
                type="radio"
                name="trim-based"
                checked={basedOn === o.value}
                onChange={() => setBasedOn(o.value)}
              />
              <span>{zh.dialog[`trimBased${o.value.charAt(0).toUpperCase()}${o.value.slice(1)}` as keyof typeof zh.dialog] as string}</span>
            </label>
          ))}
        </div>
        <span className="sz-label">{zh.dialog.trimEdges}</span>
        <div className="sz-check-row">
          {(["top", "bottom", "left", "right"] as const).map((e) => (
            <label key={e} className="cd-check">
              <input
                type="checkbox"
                checked={edges[e]}
                onChange={(ev) => setEdges((prev) => ({ ...prev, [e]: ev.target.checked }))}
              />
              <span>{zh.dialog[`trimEdge${e.charAt(0).toUpperCase()}${e.slice(1)}` as keyof typeof zh.dialog] as string}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>
          {zh.dialog.cancel}
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={() => onApply(basedOn, edges)}
        >
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
