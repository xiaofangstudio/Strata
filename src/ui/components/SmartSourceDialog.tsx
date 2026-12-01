/**
 * 智能对象「编辑源内容」窗口。
 *
 * PS 里双击智能对象缩略图会打开源内容，改完保存后所有实例同步。这里把源
 * 画布装进一份临时 StrataDoc，复用 rotateDocument / flipDocument 等真像素
 * 操作，保存时把结果 data URL + 源画布通过 updateSmartSource 广播到同 id
 * 的所有实例 —— 不是「只有当前这一层变了」的假同步。
 */
import { useMemo, useRef, useState } from "react";
import type { StrataDoc } from "../../core/document";
import { docFromBlank } from "../../core/document";
import { flipDocument, rotateDocument } from "../../core/transform";
import { cloneSurface, mustCtx } from "../../engine/surface";
import { updateSmartSource } from "../../core/smartObjects";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import "./SmartSourceDialog.css";

interface Props {
  doc: StrataDoc;
  instanceId: string;
  layerName: string;
  source: HTMLCanvasElement;
  onApply: (next: StrataDoc) => void;
  onClose: () => void;
}

export default function SmartSourceDialog({
  doc, instanceId, layerName, source, onApply, onClose,
}: Props) {
  const base = useMemo(() => {
    const d = docFromBlank(source.width, source.height, layerName, "transparent");
    const layer = d.layers[0];
    const surface = cloneSurface(layer.surface);
    mustCtx(surface).drawImage(source, 0, 0);
    return { ...d, layers: [{ ...layer, surface }] };
  }, [source, layerName]);
  const [work, setWork] = useState<StrataDoc>(base);
  const viewRef = useRef<HTMLCanvasElement>(null);

  // 每次改动都把当前工作文档画到预览画布（所见即所得）
  const repaint = (d: StrataDoc) => {
    setWork(d);
    const cv = viewRef.current;
    const l = d.layers[0];
    if (!cv || !l) return;
    cv.width = l.surface.width;
    cv.height = l.surface.height;
    mustCtx(cv).drawImage(l.surface, 0, 0);
  };

  const save = () => {
    const layer = work.layers[0];
    if (!layer) return;
    const surface = cloneSurface(layer.surface);
    let dataUrl: string;
    try {
      dataUrl = surface.toDataURL("image/png");
    } catch {
      dataUrl = "data:,";
    }
    onApply(updateSmartSource(doc, instanceId, surface, dataUrl));
  };

  return (
    <DraggableModal
      id="smart-source"
      title={`${zh.dialog.soEditSource} · ${layerName}`}
      badge="智能对象"
      onClose={onClose}
      width={640}
      height={520}
      minWidth={420}
      minHeight={360}
      footer={
        <>
          <span className="ad-note">{zh.dialog.soSyncHint}</span>
          <span className="ad-spacer" />
          <button className="btn-ghost" onClick={onClose}>{zh.dialog.cancel}</button>
          <button className="btn-primary" onClick={save}>{zh.dialog.soSaveSync}</button>
        </>
      }
    >
      <div className="so-editor">
        <div className="so-ops">
          <button type="button" className="btn-ghost btn-sm" onClick={() => repaint(rotateDocument(work, 90))}>
            {zh.dialog.soRotate90}
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => repaint(rotateDocument(work, 270))}>
            {zh.dialog.soRotate270}
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => repaint(flipDocument(work, "h"))}>
            {zh.dialog.soFlipH}
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => repaint(flipDocument(work, "v"))}>
            {zh.dialog.soFlipV}
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => repaint(base)}>
            {zh.dialog.soReset}
          </button>
        </div>
        <div className="so-canvas-wrap">
          <canvas ref={viewRef} className="so-canvas" />
        </div>
        <p className="so-hint">{zh.dialog.soHint}</p>
      </div>
    </DraggableModal>
  );
}
