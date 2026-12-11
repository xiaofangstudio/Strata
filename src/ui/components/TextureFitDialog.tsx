/**
 * 图层 > 纹理贴合…（Texture Fit）。
 *
 * 一个窗同时干完 PS 的四步：剪贴范围（物体 alpha）、纹理缩放旋转、
 * 跟着褶皱的置换、叠加/柔光把光影压回来。左边是真实预览，右边是参数。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readFileBytes } from "../../engine/image";
import {
  DEFAULT_TEXTURE_FIT,
  TEXTURE_PRESETS,
  texturePreset,
  fitTexture,
  fitTexturePreview,
  type TextureBlend,
  type TextureFitSettings,
} from "../../engine/textureFit";
import NumericField from "./NumericField";
import DraggableModal from "./DraggableModal";
import "./PrintDialog.css";

interface Props {
  /** 目标图层的像素（通常是抠好的沙发/物体） */
  object: HTMLCanvasElement;
  layerName: string;
  onApply: (result: HTMLCanvasElement, label: string) => void;
  onClose: () => void;
}

const BLENDS: readonly { id: TextureBlend; label: string }[] = [
  { id: "overlay", label: "叠加" },
  { id: "softlight", label: "柔光" },
  { id: "multiply", label: "正片叠底" },
  { id: "normal", label: "正常" },
];

export default function TextureFitDialog({ object, layerName, onApply, onClose }: Props) {
  const [s, setS] = useState<TextureFitSettings>({ ...DEFAULT_TEXTURE_FIT });
  const [texture, setTexture] = useState<HTMLCanvasElement>(() => texturePreset("fabric"));
  const [textureName, setTextureName] = useState("细布纹");
  const [err, setErr] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const patch = (p: Partial<TextureFitSettings>): void => setS((prev) => ({ ...prev, ...p }));

  /** 预览：按最长边 380 重算，参数拖动也跟得上。 */
  useEffect(() => {
    const target = previewRef.current;
    if (!target) return;
    const page = fitTexturePreview(object, texture, s, 380);
    target.width = page.width;
    target.height = page.height;
    const ctx = target.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(page, 0, 0);
  }, [object, texture, s]);

  const pickTexture = async (): Promise<void> => {
    try {
      setErr(null);
      const path = await open({
        title: "选择纹理图片",
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }],
      });
      if (typeof path !== "string") return;
      const bytes = await readFileBytes(path);
      const blob = new Blob([new Uint8Array(bytes)]);
      const bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d")?.drawImage(bmp, 0, 0);
      bmp.close();
      setTexture(c);
      setTextureName(path.split(/[\\/]/).pop() ?? "纹理");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const sizeText = useMemo(() => `${object.width} × ${object.height} px`, [object]);

  return (
    <DraggableModal
      id="texture-fit"
      title="纹理贴合"
      onClose={onClose}
      width={820}
      height={620}
      footer={
        <>
          <span className="pr-foot-note">
            目标层「{layerName}」· {sizeText} · 只落在物体不透明区域
          </span>
          <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => onApply(fitTexture(object, texture, s), `纹理贴合 · ${textureName}`)}
          >
            应用
          </button>
        </>
      }
    >
      <div className="pr">
        <div className="pr-preview-wrap">
          <div className="pr-preview">
            <canvas ref={previewRef} className="pr-canvas" />
          </div>
          <div className="pr-preview-meta">纹理：{textureName} · 预览按最长边 380 计算</div>
        </div>

        <div className="pr-side">
          <section className="pr-group">
            <h4>纹理</h4>
            <div className="pr-sky-grid">
              {TEXTURE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={textureName === p.label ? "is-on" : ""}
                  onClick={() => {
                    setTexture(texturePreset(p.id));
                    setTextureName(p.label);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void pickTexture()}>
              选择图片…
            </button>
            <label className="pr-check">
              <input type="checkbox" checked={s.tile} onChange={(e) => patch({ tile: e.target.checked })} />
              <span>平铺（无缝细纹理）</span>
            </label>
          </section>

          <section className="pr-group">
            <h4>纹理变换</h4>
            <div className="pr-row">
              <span className="pr-label">缩放</span>
              <NumericField label="缩放" value={s.scale} min={1} max={2000} dec={1} unit="%" onChange={(v) => patch({ scale: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">旋转</span>
              <NumericField label="旋转" value={s.rotate} min={-180} max={180} dec={0} unit="°" onChange={(v) => patch({ rotate: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">位移</span>
              <div className="pr-nums">
                <NumericField label="X" value={s.offsetX} min={-4000} max={4000} unit="px" onChange={(v) => patch({ offsetX: v })} />
                <NumericField label="Y" value={s.offsetY} min={-4000} max={4000} unit="px" onChange={(v) => patch({ offsetY: v })} />
              </div>
            </div>
          </section>

          <section className="pr-group">
            <h4>贴合</h4>
            <div className="pr-row">
              <span className="pr-label">褶皱</span>
              <NumericField label="褶皱" value={s.fold} min={0} max={100} dec={0} unit="%" onChange={(v) => patch({ fold: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">起伏半径</span>
              <NumericField label="半径" value={s.relief} min={1} max={60} dec={0} unit="px" onChange={(v) => patch({ relief: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">混合</span>
              <div className="pr-seg">
                {BLENDS.map((b) => (
                  <button key={b.id} type="button" className={s.blend === b.id ? "is-on" : ""} onClick={() => patch({ blend: b.id })}>
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pr-row">
              <span className="pr-label">不透明度</span>
              <NumericField label="不透明" value={s.opacity} min={0} max={100} dec={0} unit="%" onChange={(v) => patch({ opacity: v })} />
            </div>
          </section>

          {err && <p className="pr-err">{err}</p>}
        </div>
      </div>
    </DraggableModal>
  );
}
