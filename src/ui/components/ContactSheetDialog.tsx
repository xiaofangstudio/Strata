/**
 * 文件 > 自动 > 联系表 II。
 *
 * PS 对话框截图里的参数：源图像、列数/行数、自动间距、缩略图大小、
 * 使用文件名作为标题、放置顺序、背景色。这里源图像已由「选择文件」对话框拿到，
 * 本窗口只负责版式参数；确定后按同一份参数一次性栅格化进当前文档。
 */
import { useState } from "react";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

export interface ContactSheetOptions {
  columns: number;
  rows: number;
  cell: number;
  gap: number;
  autoSpacing: boolean;
  caption: boolean;
  background: string;
  order: "across" | "down";
}

interface Props {
  count: number;
  onApply: (opts: ContactSheetOptions) => void;
  onClose: () => void;
}

export default function ContactSheetDialog({ count, onApply, onClose }: Props) {
  const [columns, setColumns] = useState(4);
  const [rows, setRows] = useState(0);
  const [cell, setCell] = useState(160);
  const [gap, setGap] = useState(8);
  const [autoSpacing, setAutoSpacing] = useState(true);
  const [caption, setCaption] = useState(true);
  const [background, setBackground] = useState("#ffffff");
  const [order, setOrder] = useState<"across" | "down">("across");

  const actualRows = rows > 0 ? rows : Math.max(1, Math.ceil(count / Math.max(1, columns)));

  return (
    <DraggableModal id="contact-sheet" title={zh.dialog.contactSheetTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.contactSheetLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.contactSheetColumns}</span>
        <input type="number" min={1} max={20} value={columns}
          onChange={(e) => setColumns(Math.max(1, Number(e.target.value) || 1))} />
        <span className="sz-label">{zh.dialog.contactSheetRows}</span>
        <input type="number" min={0} max={20} value={rows}
          onChange={(e) => setRows(Math.max(0, Number(e.target.value) || 0))} />
        <span className="sz-label" />
        <p className="modal-hint">
          {count} {zh.dialog.contactSheetCount}
          {rows > 0 ? ` · ${columns * actualRows} ≥ ${count} ? ${columns * actualRows >= count ? "✓" : "✗"}` : ""}
        </p>

        <span className="sz-label">{zh.dialog.contactSheetOrder}</span>
        <div className="sz-radio-col">
          <label className="cd-check">
            <input type="radio" name="cs-order" checked={order === "across"}
              onChange={() => setOrder("across")} />
            <span>{zh.dialog.contactSheetOrderAcross}</span>
          </label>
          <label className="cd-check">
            <input type="radio" name="cs-order" checked={order === "down"}
              onChange={() => setOrder("down")} />
            <span>{zh.dialog.contactSheetOrderDown}</span>
          </label>
        </div>

        <span className="sz-label">{zh.dialog.contactSheetAutoSpacing}</span>
        <label className="cd-check">
          <input type="checkbox" checked={autoSpacing}
            onChange={(e) => setAutoSpacing(e.target.checked)} />
          <span>{zh.dialog.contactSheetAutoSpacingHint}</span>
        </label>
        <span className="sz-label">{zh.dialog.contactSheetCell}</span>
        <input type="number" min={24} max={2000} disabled={autoSpacing} value={cell}
          onChange={(e) => setCell(Math.max(24, Number(e.target.value) || 24))} />
        <span className="sz-label">{zh.dialog.contactSheetGap}</span>
        <input type="number" min={0} max={200} disabled={autoSpacing} value={gap}
          onChange={(e) => setGap(Math.max(0, Number(e.target.value) || 0))} />

        <span className="sz-label">{zh.dialog.contactSheetCaption}</span>
        <label className="cd-check">
          <input type="checkbox" checked={caption} onChange={(e) => setCaption(e.target.checked)} />
          <span>{zh.dialog.contactSheetCaptionHint}</span>
        </label>
        <span className="sz-label">{zh.dialog.contactSheetBackground}</span>
        <input type="color" value={background} onChange={(e) => setBackground(e.target.value)} />
      </div>
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>{zh.dialog.cancel}</button>
        <button type="button" className="btn-primary"
          onClick={() => onApply({ columns, rows, cell, gap, autoSpacing, caption, background, order })}>
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
