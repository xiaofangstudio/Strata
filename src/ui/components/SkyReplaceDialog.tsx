/**
 * 编辑 > 天空替换…（Sky Replacement）。
 *
 * 左侧预览、右侧天空与参数：天空可自选图片，也可先用程序生成的正午/黄金/阴天/夜幕。
 * 应用后把结果写回一个「天空替换」新层，原层保留，随时可对比。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readFileBytes } from "../../engine/image";
import {
  DEFAULT_SKY,
  presetSky,
  replaceSky,
  replaceSkyPreview,
  type SkySettings,
} from "../../engine/skyReplace";
import NumericField from "./NumericField";
import DraggableModal from "./DraggableModal";
import "./PrintDialog.css";

interface Props {
  object: HTMLCanvasElement;
  layerName: string;
  onApply: (result: HTMLCanvasElement, label: string) => void;
  onClose: () => void;
}

const PRESETS = [
  { id: "noon", label: "正午蓝天" },
  { id: "golden", label: "黄金时刻" },
  { id: "overcast", label: "阴天" },
  { id: "night", label: "夜幕" },
] as const;

export default function SkyReplaceDialog({ object, layerName, onApply, onClose }: Props) {
  const [s, setS] = useState<SkySettings>({ ...DEFAULT_SKY });
  const [sky, setSky] = useState<HTMLCanvasElement>(() => presetSky("noon"));
  const [skyName, setSkyName] = useState("正午蓝天");
  const [preset, setPreset] = useState<string>("noon");
  const [coverage, setCoverage] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const patch = (p: Partial<SkySettings>): void => setS((prev) => ({ ...prev, ...p }));

  useEffect(() => {
    const target = previewRef.current;
    if (!target) return;
    const res = replaceSkyPreview(object, sky, s, 420);
    setCoverage(res.coverage);
    target.width = res.canvas.width;
    target.height = res.canvas.height;
    const ctx = target.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(res.canvas, 0, 0);
  }, [object, sky, s]);

  const pickSky = async (): Promise<void> => {
    try {
      setErr(null);
      const path = await open({
        title: "选择天空图片",
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
      });
      if (typeof path !== "string") return;
      const bytes = await readFileBytes(path);
      const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d")?.drawImage(bmp, 0, 0);
      bmp.close();
      setSky(c);
      setSkyName(path.split(/[\\/]/).pop() ?? "天空");
      setPreset("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const coverText = useMemo(() => `${Math.round(coverage * 100)}% 画面被替换`, [coverage]);

  return (
    <DraggableModal
      id="sky-replace"
      title="天空替换"
      onClose={onClose}
      width={820}
      height={620}
      footer={
        <>
          <span className="pr-foot-note">
            目标层「{layerName}」· {coverText} · 容差越大替换范围越大
          </span>
          <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => onApply(replaceSky(object, sky, s).canvas, `天空替换 · ${skyName}`)}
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
          <div className="pr-preview-meta">
            天空：{skyName} · {coverText}
          </div>
        </div>

        <div className="pr-side">
          <section className="pr-group">
            <h4>天空</h4>
            <div className="pr-sky-grid">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={preset === p.id ? "is-on" : ""}
                  onClick={() => {
                    setPreset(p.id);
                    setSky(presetSky(p.id));
                    setSkyName(p.label);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void pickSky()}>
              选择图片…
            </button>
          </section>

          <section className="pr-group">
            <h4>识别</h4>
            <div className="pr-row">
              <span className="pr-label">容差</span>
              <NumericField label="容差" value={s.tolerance} min={1} max={100} onChange={(v) => patch({ tolerance: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">羽化</span>
              <NumericField label="羽化" value={s.feather} min={0} max={80} unit="px" onChange={(v) => patch({ feather: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">取样带</span>
              <NumericField label="取样带" value={s.seedBand} min={1} max={40} unit="%" onChange={(v) => patch({ seedBand: v })} />
            </div>
          </section>

          <section className="pr-group">
            <h4>天空位置</h4>
            <div className="pr-row">
              <span className="pr-label">缩放</span>
              <NumericField label="缩放" value={s.scale} min={20} max={400} unit="%" onChange={(v) => patch({ scale: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">位移</span>
              <div className="pr-nums">
                <NumericField label="X" value={s.offsetX} min={-4000} max={4000} unit="px" onChange={(v) => patch({ offsetX: v })} />
                <NumericField label="Y" value={s.offsetY} min={-4000} max={4000} unit="px" onChange={(v) => patch({ offsetY: v })} />
              </div>
            </div>
          </section>

          {err && <p className="pr-err">{err}</p>}
        </div>
      </div>
    </DraggableModal>
  );
}
