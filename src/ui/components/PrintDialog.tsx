/**
 * 文件 > 打印（Ctrl+P）对话框 —— PS 打印窗的对应物。
 *
 * 左边是真实版式预览（纸张、图像、出血线、裁切/套准标记、页脚说明全都画进去），
 * 右边是参数：纸张 / 方向 / 缩放 / 页边距 / 出血 / 标记 / 输出 dpi。
 * 「打印」走隐藏 iframe 的 @page，纸上只有这张页面图；「存储 PDF」复用
 * core/pdf.ts 写一页 1.4。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFileBytes } from "../../engine/image";
import { encodeCanvas } from "../../engine/exportImage";
import { buildPdf } from "../../core/pdf";
import NumericField from "./NumericField";
import DraggableModal from "./DraggableModal";
import {
  DEFAULT_PRINT,
  PAPERS,
  PRINT_RENDER_DPIS,
  captionFor,
  computeLayout,
  naturalSize,
  pagePixels,
  printViaIframe,
  renderPrintPage,
  type Orientation,
  type PrintSettings,
  type ScaleMode,
} from "../../engine/printSheet";
import "./PrintDialog.css";

interface Props {
  docName: string;
  width: number;
  height: number;
  docDpi?: number;
  /** 已拼合的整幅画面 */
  source: HTMLCanvasElement;
  onClose: () => void;
  onDone: (msg: string) => void;
}

const SCALE_MODES: readonly { id: ScaleMode; label: string; hint: string }[] = [
  { id: "fit", label: "适合介质", hint: "按纸张可印区域等比缩放到最大" },
  { id: "custom", label: "自定比例", hint: "按百分比缩放" },
  { id: "dpi", label: "按目标分辨率", hint: "重采样到指定打印 dpi，物理尺寸随之变化" },
];

export default function PrintDialog({ docName, width, height, docDpi, source, onClose, onDone }: Props) {
  const [s, setS] = useState<PrintSettings>({ ...DEFAULT_PRINT });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const natural = useMemo(() => naturalSize(width, height, docDpi), [width, height, docDpi]);
  const layout = useMemo(() => computeLayout(s, natural.w, natural.h, docDpi), [s, natural, docDpi]);
  const effectiveDpi = s.renderDpi;

  /** 预览：按 110dpi 渲染整页，够看清标记又不至于每次调参都卡。 */
  useEffect(() => {
    const target = previewRef.current;
    if (!target) return;
    const previewDpi = 110;
    const page = renderPrintPage({
      layout,
      source,
      dpi: previewDpi,
      bleedMm: s.bleedMm,
      marks: s.marks,
      registration: s.registration,
      captionText: s.caption ? captionFor(docName, layout, effectiveDpi, docDpi) : undefined,
    });
    target.width = page.width;
    target.height = page.height;
    const ctx = target.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(page, 0, 0);
  }, [layout, source, s.bleedMm, s.marks, s.registration, s.caption, docName, docDpi, effectiveDpi]);

  const patch = (p: Partial<PrintSettings>): void => setS((prev) => ({ ...prev, ...p }));

  const renderPage = (): HTMLCanvasElement =>
    renderPrintPage({
      layout,
      source,
      dpi: effectiveDpi,
      bleedMm: s.bleedMm,
      marks: s.marks,
      registration: s.registration,
      captionText: s.caption ? captionFor(docName, layout, effectiveDpi, docDpi) : undefined,
    });

  const doPrint = (): void => {
    try {
      setErr(null);
      const page = renderPage();
      printViaIframe(page.toDataURL("image/jpeg", 0.95), layout.pageW, layout.pageH);
      onDone(`已送系统打印框 · ${layout.pageW.toFixed(0)}×${layout.pageH.toFixed(0)}mm @${effectiveDpi}dpi`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doPdf = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const page = renderPage();
      const jpeg = await encodeCanvas(page, "jpeg", 92);
      const bytes = buildPdf([{ jpeg, width: page.width, height: page.height, dpi: effectiveDpi }]);
      const base = docName.replace(/\.[^.]+$/, "");
      const target = await save({
        title: "存储打印 PDF",
        defaultPath: `${base}_打印.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!target) {
        setBusy(false);
        return;
      }
      await writeFileBytes(target, bytes);
      onDone("已存储打印 PDF（一页，按纸张尺寸）");
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const px = pagePixels(layout, effectiveDpi);
  const outSize = `${px.w} × ${px.h} px`;

  return (
    <DraggableModal
      id="print-sheet"
      title="打印"
      onClose={onClose}
      width={860}
      height={600}
      footer={
        <>
          <span className="pr-foot-note">
            纸面 {layout.pageW.toFixed(1)} × {layout.pageH.toFixed(1)} mm · 图像{" "}
            {layout.imgW.toFixed(1)} × {layout.imgH.toFixed(1)} mm · {Math.round(layout.scale * 100)}%
          </span>
          <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void doPdf()} disabled={busy}>
            {busy ? "写入中…" : "存储 PDF…"}
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={doPrint}>
            打印…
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
            {outSize} · {effectiveDpi} dpi
          </div>
        </div>

        <div className="pr-side">
          <section className="pr-group">
            <h4>纸张</h4>
            <div className="pr-row">
              <span className="pr-label">大小</span>
              <select
                className="pr-select"
                value={s.paperId}
                onChange={(e) => patch({ paperId: e.target.value })}
              >
                {PAPERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.id === "custom" ? "" : `（${p.w}×${p.h}mm）`}
                  </option>
                ))}
              </select>
            </div>
            {s.paperId === "custom" && (
              <div className="pr-row">
                <span className="pr-label">自定</span>
                <div className="pr-nums">
                  <NumericField label="宽" value={s.customW} min={10} max={2000} dec={1} unit="mm" onChange={(v) => patch({ customW: v })} />
                  <NumericField label="高" value={s.customH} min={10} max={2000} dec={1} unit="mm" onChange={(v) => patch({ customH: v })} />
                </div>
              </div>
            )}
            <div className="pr-row">
              <span className="pr-label">方向</span>
              <div className="pr-seg">
                {([
                  { id: "portrait", label: "纵向" },
                  { id: "landscape", label: "横向" },
                ] as const).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    className={s.orientation === o.id ? "is-on" : ""}
                    onClick={() => patch({ orientation: o.id as Orientation })}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="pr-group">
            <h4>缩放</h4>
            <div className="pr-radios">
              {SCALE_MODES.map((m) => (
                <label key={m.id} className="pr-radio" title={m.hint}>
                  <input
                    type="radio"
                    name="pr-scale"
                    checked={s.scaleMode === m.id}
                    onChange={() => patch({ scaleMode: m.id })}
                  />
                  <span>{m.label}</span>
                </label>
              ))}
            </div>
            <div className="pr-row">
              <span className="pr-label">数值</span>
              <div className="pr-nums">
                {s.scaleMode === "custom" && (
                  <NumericField label="比例" value={s.scalePct} min={1} max={4000} dec={1} unit="%" onChange={(v) => patch({ scalePct: v })} />
                )}
                {s.scaleMode === "dpi" && (
                  <NumericField label="目标" value={s.targetDpi} min={36} max={2400} dec={0} unit="dpi" onChange={(v) => patch({ targetDpi: v })} />
                )}
                {s.scaleMode === "fit" && <span className="pr-hint">按纸张可印区域自动取最大</span>}
              </div>
            </div>
            <div className="pr-row">
              <span className="pr-label">页边距</span>
              <NumericField label="边距" value={s.marginMm} min={0} max={80} dec={1} unit="mm" onChange={(v) => patch({ marginMm: v })} />
            </div>
          </section>

          <section className="pr-group">
            <h4>标记与输出</h4>
            <div className="pr-row">
              <span className="pr-label">出血</span>
              <NumericField label="出血" value={s.bleedMm} min={0} max={30} dec={1} unit="mm" onChange={(v) => patch({ bleedMm: v })} />
            </div>
            <label className="pr-check">
              <input type="checkbox" checked={s.marks} onChange={(e) => patch({ marks: e.target.checked })} />
              <span>裁切标记</span>
            </label>
            <label className="pr-check">
              <input type="checkbox" checked={s.registration} onChange={(e) => patch({ registration: e.target.checked })} />
              <span>套准标记</span>
            </label>
            <label className="pr-check">
              <input type="checkbox" checked={s.caption} onChange={(e) => patch({ caption: e.target.checked })} />
              <span>印刷说明（页脚）</span>
            </label>
            <div className="pr-row">
              <span className="pr-label">输出</span>
              <div className="pr-seg">
                {PRINT_RENDER_DPIS.map((d) => (
                  <button key={d} type="button" className={s.renderDpi === d ? "is-on" : ""} onClick={() => patch({ renderDpi: d })}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {err && <p className="pr-err">{err}</p>}
        </div>
      </div>
    </DraggableModal>
  );
}
