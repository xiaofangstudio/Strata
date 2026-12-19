/**
 * 导出对话框：选格式 + 调质量，再交给保存框。
 *
 * 为什么单独做一个窗而不是直接弹系统保存框：
 * 系统框只能选文件名和扩展名，选完就定了；而"存 JPG 用什么质量"这种事
 * 必须在编码之前决定 —— 所以在自己的窗里先定参数，确定后才弹系统框。
 */
import { useState } from "react";
import DraggableModal from "./DraggableModal";
import RangeInput from "./RangeInput";
import { EXPORT_FORMATS, formatSpec, type ExportFormat } from "../../engine/exportImage";
import "./ExportDialog.css";

interface Props {
  /** 文档名（用来显示建议文件名） */
  docName: string;
  /** 文档尺寸，显示在摘要里 */
  width: number;
  height: number;
  /** 默认选中的格式：16bit 源文档默认走 TIFF 16bit，位深不在导出环节悄悄掉回 8 */
  defaultFormat?: ExportFormat;
  /** 默认导出质量（10–100，JPG / WebP 有效） */
  defaultQuality?: number;
  /** 文档标记的源位深（bitsPerChannel），用于提示 */
  docDepth?: 8 | 16 | 32;
  onCancel: () => void;
  onExport: (format: ExportFormat, quality: number) => void;
}

export default function ExportDialog({
  docName,
  width,
  height,
  defaultFormat,
  defaultQuality,
  docDepth,
  onCancel,
  onExport,
}: Props) {
  const [format, setFormat] = useState<ExportFormat>(defaultFormat ?? "png");
  const [quality, setQuality] = useState(() => Math.min(100, Math.max(10, Math.round(defaultQuality ?? 92))));
  const spec = formatSpec(format);
  /** 16bit 源但没选 16bit 导出：明确提醒，不做静默降级 */
  const depthLost = docDepth === 16 && format !== "tiff16";

  return (
    <DraggableModal id="export-image"
      title="导出图片"
      onClose={onCancel}
      width={420}
      footer={
        <>
          <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => onExport(format, quality)}
          >
            导出
          </button>
        </>
      }
    >
      <div className="ex">
        <div className="ex-row">
          <span className="u-micro">格式</span>
          <div className="ex-formats" role="tablist" aria-label="导出格式">
            {EXPORT_FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={f.id === format}
                className={`ex-format${f.id === format ? " is-on" : ""}`}
                onClick={() => setFormat(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <p className="ex-note">{spec.note}</p>

        {spec.lossy && (
          <div className="ex-quality">
            <div className="ex-quality-head">
              <span className="u-micro">质量</span>
              <b className="u-num">{quality}</b>
            </div>
            <RangeInput
              className="ex-range"
              min={1}
              max={100}
              value={quality}
              aria-label="导出质量"
              onChange={(v) => setQuality(Math.round(v))}
            />
            <div className="ex-quality-scale">
              <span>更小</span>
              <span>更好</span>
            </div>
          </div>
        )}

        <div className="ex-summary">
          <div className="ex-kv">
            <span>尺寸</span>
            <b className="u-num">
              {width} × {height}
            </b>
          </div>
          <div className="ex-kv">
            <span>文件名</span>
            <b className="ex-name">
              {docName.replace(/\.(png|jpe?g|webp|gif|bmp|tiff?|psd|strata)$/i, "")}.{spec.ext}
            </b>
          </div>
        </div>

        {format === "jpeg" && (
          <p className="ex-warn">
            JPEG 不支持透明，透明区域会自动铺白底。要保留透明请选 PNG 或 WebP。
          </p>
        )}
        {depthLost && (
          <p className="ex-warn">
            这份文档来自 16bit 源：当前格式会按 8bit/通道 写出。要保留位深请选 TIFF 16bit。
          </p>
        )}
        {format === "tiff16" && (
          <p className="ex-warn">
            16bit/通道 无压缩 TIFF：每样本从 8bit 升到 16bit（×257 精确映射），文件体积约为 PNG 的数倍。
          </p>
        )}
      </div>
    </DraggableModal>
  );
}
