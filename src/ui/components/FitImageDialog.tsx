/**
 * 文件 > 自动 > 适配图像（Fit Image）。
 *
 * PS 对话框给宽度/高度两个上限，但输出必须等比：取两个方向较小的缩放比。
 * 两个栏都预填当前尺寸，用户只改自己关心的那一边即可（另一边是上限）。
 */
import { useState } from "react";
import { zh } from "../../i18n";
import type { StrataDoc } from "../../core/document";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

interface Props {
  doc: StrataDoc;
  onApply: (maxWidth: number, maxHeight: number) => void;
  onClose: () => void;
}

export default function FitImageDialog({ doc, onApply, onClose }: Props) {
  const [w, setW] = useState(String(doc.width));
  const [h, setH] = useState(String(doc.height));
  const nw = Number.parseInt(w, 10);
  const nh = Number.parseInt(h, 10);
  const valid = (Number.isFinite(nw) && nw > 0) || (Number.isFinite(nh) && nh > 0);

  return (
    <DraggableModal id="fit-image" title={zh.dialog.fitImageTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.fitImageLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.fitImageWidth}</span>
        <input type="number" min={1} value={w} onChange={(e) => setW(e.target.value)} />
        <span className="sz-label">{zh.dialog.fitImageHeight}</span>
        <input type="number" min={1} value={h} onChange={(e) => setH(e.target.value)} />
        <span className="sz-label" />
        <p className="modal-hint">{zh.dialog.fitImageKeepAspect}</p>
      </div>
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>{zh.dialog.cancel}</button>
        <button
          type="button"
          className="btn-primary"
          disabled={!valid}
          onClick={() => onApply(Number.isFinite(nw) && nw > 0 ? nw : 0, Number.isFinite(nh) && nh > 0 ? nh : 0)}
        >
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
