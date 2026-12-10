/**
 * 图层 > 视频图层 > 解释素材：设置帧序列播放帧率。
 * 之前用 window.prompt 一问一答，换成可拖动浮窗，且明确校验 1–60。
 */
import { useState } from "react";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

interface Props {
  fps: number;
  onApply: (fps: number) => void;
  onClose: () => void;
}

export default function InterpretFootageDialog({ fps, onApply, onClose }: Props) {
  const [value, setValue] = useState(String(fps));
  const n = Number.parseFloat(value);
  const valid = Number.isFinite(n) && n >= 1 && n <= 60;

  return (
    <DraggableModal id="interpret-footage" title={zh.dialog.interpretFootageTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.interpretFootageLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.interpretFootageFps}</span>
        <input type="number" min={1} max={60} step={0.5} value={value}
          onChange={(e) => setValue(e.target.value)} />
      </div>
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>{zh.dialog.cancel}</button>
        <button type="button" className="btn-primary" disabled={!valid} onClick={() => onApply(n)}>
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
