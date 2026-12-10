/**
 * 图层 > 智能滤镜 > 混合选项。
 *
 * 之前这个菜单打开的是「图层样式」对话框（假入口）—— 智能滤镜栈里每一支
 * 滤镜都有自己的 blend / opacity / enabled，必须在这里单独编辑并真重渲染。
 */
import { useEffect, useState } from "react";
import { zh } from "../../i18n";
import type { StrataDoc } from "../../core/document";
import { BLEND_MODES, type BlendId } from "../../core/layer";
import DraggableModal from "./DraggableModal";
import "./ImageSizeDialog.css";

interface Props {
  doc: StrataDoc;
  /** 从图层面板具体某一行的「混合选项」点进来时，直接选中那一支滤镜 */
  initialIndex?: number;
  onApply: (index: number, opts: { blend: BlendId; opacity: number; enabled: boolean }) => void;
  onClose: () => void;
}

export default function SmartFilterBlendDialog({ doc, initialIndex = 0, onApply, onClose }: Props) {
  const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
  const stack = layer?.smartFilters ?? [];
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(0, stack.length - 1)));
  const current = stack[index];
  const [blend, setBlend] = useState<BlendId>(current?.blend ?? "normal");
  const [opacity, setOpacity] = useState(String(Math.round((current?.opacity ?? 1) * 100)));
  const [enabled, setEnabled] = useState(current?.enabled ?? true);

  // 切换栈内滤镜时把表单换成那一支自己的值，不能拿上一支的设置去覆盖。
  useEffect(() => {
    const f = stack[index];
    if (!f) return;
    setBlend(f.blend ?? "normal");
    setOpacity(String(Math.round((f.opacity ?? 1) * 100)));
    setEnabled(f.enabled !== false);
  }, [index, stack]);

  if (stack.length === 0) {
    return (
      <DraggableModal id="smart-filter-blend" title={zh.dialog.smartFilterBlendTitle} onClose={onClose}>
        <p className="modal-lead">{zh.dialog.smartFilterBlendEmpty}</p>
        <div className="sz-actions">
          <button type="button" className="btn-primary" onClick={onClose}>{zh.dialog.confirm}</button>
        </div>
      </DraggableModal>
    );
  }

  const value = Math.max(0, Math.min(100, Number(opacity) || 0));

  return (
    <DraggableModal id="smart-filter-blend" title={zh.dialog.smartFilterBlendTitle} onClose={onClose}>
      <p className="modal-lead">{zh.dialog.smartFilterBlendLead}</p>
      <div className="sz-grid">
        <span className="sz-label">{zh.dialog.smartFilterBlendFilter}</span>
        <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
          {stack.map((f, i) => (
            <option key={f.id} value={i}>{`${i + 1}. ${f.id}`}</option>
          ))}
        </select>
        <span className="sz-label">{zh.dialog.smartFilterBlendMode}</span>
        <select value={blend} onChange={(e) => setBlend(e.target.value as BlendId)}>
          {BLEND_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <span className="sz-label">{zh.dialog.smartFilterBlendOpacity}</span>
        <input type="number" min={0} max={100} value={opacity}
          onChange={(e) => setOpacity(e.target.value)} />
        <span className="sz-label">{zh.dialog.smartFilterBlendEnabled}</span>
        <label className="cd-check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>{enabled ? zh.dialog.smartFilterBlendOn : zh.dialog.smartFilterBlendOff}</span>
        </label>
      </div>
      <div className="sz-actions">
        <button type="button" className="btn" onClick={onClose}>{zh.dialog.cancel}</button>
        <button type="button" className="btn-primary"
          onClick={() => {
            onApply(index, { blend, opacity: value / 100, enabled });
            onClose();
          }}>
          {zh.dialog.confirm}
        </button>
      </div>
    </DraggableModal>
  );
}
