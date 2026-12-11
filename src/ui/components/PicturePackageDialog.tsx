/**
 * 文件 > 自动 > 图片包（Picture Package）对话框。
 *
 * 左边整页预览（格子、细裁切线、页脚），右边版式与纸张参数。
 * 打印 / 存储 PDF 都复用 PrintDialog 用的那条链路（隐藏 iframe、core/pdf）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFileBytes } from "../../engine/image";
import { encodeCanvas } from "../../engine/exportImage";
import { buildPdf } from "../../core/pdf";
import { printViaIframe } from "../../engine/printSheet";
import {
  DEFAULT_PACKAGE,
  PACKAGE_PRESETS,
  PACKAGE_PAPERS,
  computePackageGrid,
  renderPackagePage,
  type PackageSettings,
} from "../../engine/picturePackage";
import NumericField from "./NumericField";
import DraggableModal from "./DraggableModal";
import "./PrintDialog.css";

interface Props {
  docName: string;
  source: HTMLCanvasElement;
  onClose: () => void;
  onDone: (msg: string) => void;
}

export default function PicturePackageDialog({ docName, source, onClose, onDone }: Props) {
  const [s, setS] = useState<PackageSettings>({ ...DEFAULT_PACKAGE });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const grid = useMemo(() => computePackageGrid(s), [s]);

  useEffect(() => {
    const target = canvasRef.current;
    if (!target) return;
    const page = renderPackagePage(source, { ...s, dpi: 110 });
    target.width = page.width;
    target.height = page.height;
    const ctx = target.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(page, 0, 0);
  }, [s, source]);

  const patch = (p: Partial<PackageSettings>): void => setS((prev) => ({ ...prev, ...p }));

  const pickPreset = (id: string): void => {
    const preset = PACKAGE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    patch({ presetId: id, rows: preset.rows, cols: preset.cols });
  };

  const render = (): HTMLCanvasElement => renderPackagePage(source, s);

  const doPrint = (): void => {
    try {
      setErr(null);
      const page = render();
      printViaIframe(page.toDataURL("image/jpeg", 0.95), grid.pageW, grid.pageH);
      onDone(`图片包已送系统打印框 · ${grid.cells.length} 张/页`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doPdf = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const page = render();
      const jpeg = await encodeCanvas(page, "jpeg", 92);
      const bytes = buildPdf([{ jpeg, width: page.width, height: page.height, dpi: s.dpi }]);
      const target = await save({
        title: "存储图片包 PDF",
        defaultPath: `${docName.replace(/\.[^.]+$/, "")}_图片包.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!target) {
        setBusy(false);
        return;
      }
      await writeFileBytes(target, bytes);
      onDone("图片包已存储为 PDF");
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const count = grid.cells.length;
  const cellText = `${grid.cellW.toFixed(1)} × ${grid.cellH.toFixed(1)} mm`;

  return (
    <DraggableModal
      id="picture-package"
      title="图片包"
      onClose={onClose}
      width={860}
      height={620}
      footer={
        <>
          <span className="pr-foot-note">
            {count} 张 / 页 · 每格 {cellText} · 纸面 {grid.pageW.toFixed(0)}×{grid.pageH.toFixed(0)}mm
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
            <canvas ref={canvasRef} className="pr-canvas" />
          </div>
          <div className="pr-preview-meta">
            同一张图铺满整页 · 每格等比装下（不裁切）
          </div>
        </div>

        <div className="pr-side">
          <section className="pr-group">
            <h4>版式</h4>
            <div className="pr-row">
              <span className="pr-label">张数</span>
              <select className="pr-select" value={s.presetId} onChange={(e) => pickPreset(e.target.value)}>
                {PACKAGE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="pr-row">
              <span className="pr-label">行 × 列</span>
              <div className="pr-nums">
                <NumericField label="行" value={s.rows} min={1} max={12} onChange={(v) => patch({ rows: v, presetId: "custom" })} />
                <NumericField label="列" value={s.cols} min={1} max={12} onChange={(v) => patch({ cols: v, presetId: "custom" })} />
              </div>
            </div>
          </section>

          <section className="pr-group">
            <h4>纸张</h4>
            <div className="pr-row">
              <span className="pr-label">大小</span>
              <select className="pr-select" value={s.paperId} onChange={(e) => patch({ paperId: e.target.value })}>
                {PACKAGE_PAPERS.map((p) => (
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
                  <button key={o.id} type="button" className={s.orientation === o.id ? "is-on" : ""} onClick={() => patch({ orientation: o.id })}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="pr-group">
            <h4>间距与输出</h4>
            <div className="pr-row">
              <span className="pr-label">页边距</span>
              <NumericField label="边距" value={s.marginMm} min={0} max={60} dec={1} unit="mm" onChange={(v) => patch({ marginMm: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">格间距</span>
              <NumericField label="间距" value={s.gapMm} min={0} max={40} dec={1} unit="mm" onChange={(v) => patch({ gapMm: v })} />
            </div>
            <div className="pr-row">
              <span className="pr-label">格内留白</span>
              <NumericField label="留白" value={s.insetMm} min={0} max={30} dec={1} unit="mm" onChange={(v) => patch({ insetMm: v })} />
            </div>
            <label className="pr-check">
              <input type="checkbox" checked={s.cutLines} onChange={(e) => patch({ cutLines: e.target.checked })} />
              <span>细裁切线</span>
            </label>
            <label className="pr-check">
              <input type="checkbox" checked={s.caption} onChange={(e) => patch({ caption: e.target.checked })} />
              <span>页脚说明</span>
            </label>
            <div className="pr-row">
              <span className="pr-label">输出</span>
              <div className="pr-seg">
                {[150, 300, 600].map((d) => (
                  <button key={d} type="button" className={s.dpi === d ? "is-on" : ""} onClick={() => patch({ dpi: d })}>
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
