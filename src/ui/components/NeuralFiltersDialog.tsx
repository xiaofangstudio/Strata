/**
 * 滤镜 > 神经滤镜…（Neural Filters）。
 *
 * 左侧滤镜清单，中间实时预览，右侧参数。所有效果都在本地算，不联网。
 * 应用后生成一个新层，原层保留。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_NEURAL,
  NEURAL_FILTERS,
  NEURAL_PALETTES,
  neuralPreview,
  runNeural,
  type NeuralFilterId,
  type NeuralSettings,
} from "../../engine/neuralFilters";
import NumericField from "./NumericField";
import DraggableModal from "./DraggableModal";
import "./PrintDialog.css";
import "./NeuralFiltersDialog.css";

interface Props {
  object: HTMLCanvasElement;
  layerName: string;
  onApply: (result: HTMLCanvasElement, label: string) => void;
  onClose: () => void;
}

export default function NeuralFiltersDialog({ object, layerName, onApply, onClose }: Props) {
  const [id, setId] = useState<NeuralFilterId>("skinSmooth");
  const [s, setS] = useState<NeuralSettings>({ ...DEFAULT_NEURAL });
  const [busy, setBusy] = useState(false);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const patch = (p: Partial<NeuralSettings>): void => setS((prev) => ({ ...prev, ...p }));

  const current = useMemo(() => NEURAL_FILTERS.find((f) => f.id === id) ?? NEURAL_FILTERS[0], [id]);

  useEffect(() => {
    const target = previewRef.current;
    if (!target) return;
    let alive = true;
    setBusy(true);
    const timer = window.setTimeout(() => {
      if (!alive) return;
      const res = neuralPreview(id, object, s, 400);
      target.width = res.width;
      target.height = res.height;
      const ctx = target.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, res.width, res.height);
        ctx.drawImage(res, 0, 0);
      }
      setBusy(false);
    }, 40);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id, object, s]);

  return (
    <DraggableModal
      id="neural-filters"
      title="神经滤镜"
      onClose={onClose}
      width={960}
      height={640}
      footer={
        <>
          <span className="pr-foot-note">
            目标层「{layerName}」· 本地运算，不上传图片 · 应用后生成新层
          </span>
          <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => onApply(runNeural(id, object, s), `神经滤镜 · ${current.label}`)}
          >
            应用
          </button>
        </>
      }
    >
      <div className="nfd">
        <aside className="nfd-list">
          <div className="nfd-list-head">智能滤镜</div>
          {NEURAL_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={f.id === id ? "nfd-item is-on" : "nfd-item"}
              onClick={() => setId(f.id)}
            >
              <span className="nfd-item-name">{f.label}</span>
            </button>
          ))}
          <div className="nfd-list-note">效果在本机计算，可随时换参数预览</div>
        </aside>

        <div className="nfd-stage">
          <div className="pr-preview">
            <canvas ref={previewRef} className="pr-canvas" />
          </div>
          <div className="pr-preview-meta">
            {current.desc} · {busy ? "计算中…" : "预览按最长边 400 计算"}
          </div>
        </div>

        <div className="pr-side">
          <section className="pr-group">
            <h4>{current.label}</h4>

            {id === "colorize" && (
              <div className="pr-sky-grid">
                {NEURAL_PALETTES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={s.palette === p.id ? "is-on" : ""}
                    onClick={() => patch({ palette: p.id })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            {id === "superZoom" && (
              <div className="pr-row">
                <NumericField label="倍数" value={s.scale} min={1} max={4} dec={0} unit="×" onChange={(v) => patch({ scale: v })} />
              </div>
            )}

            {id !== "superZoom" && (
              <div className="pr-row">
                <NumericField label="强度" value={s.amount} min={0} max={100} dec={0} unit="%" onChange={(v) => patch({ amount: v })} />
              </div>
            )}

            {(id === "skinSmooth" || id === "jpegClean") && (
              <div className="pr-row">
                <NumericField label="细节保留" value={s.detail} min={0} max={100} dec={0} unit="%" onChange={(v) => patch({ detail: v })} />
              </div>
            )}

            {(id === "skinSmooth" || id === "depthBlur" || id === "jpegClean") && (
              <div className="pr-row">
                <NumericField
                  label="半径"
                  value={s.radius}
                  min={1}
                  max={60}
                  dec={0}
                  unit="px"
                  onChange={(v) => patch({ radius: v })}
                />
              </div>
            )}

            {id === "depthBlur" && (
              <>
                <div className="pr-row">
                  <NumericField label="焦点位置" value={s.focus} min={0} max={100} dec={0} unit="%" onChange={(v) => patch({ focus: v })} />
                </div>
                <div className="pr-row">
                  <NumericField label="清晰范围" value={s.range} min={4} max={90} dec={0} unit="%" onChange={(v) => patch({ range: v })} />
                </div>
              </>
            )}
          </section>

          <section className="pr-group nf-tip">
            <h4>说明</h4>
            <p>{current.desc}</p>
            <p className="nfd-dim">原层不会被修改；不满意可直接删掉生成的图层。</p>
          </section>
        </div>
      </div>
    </DraggableModal>
  );
}
