/**
 * 调整边缘（选择并遮住）对话框。
 *
 * PS「选择 > 选择并遮住」：半径 / 移动边缘 / 对比度走 PhotoCraft guided filter
 * 抠图内核，平滑 / 羽化 / 扩展 / 收缩沿用既有 selection 管线；拖动预览每帧推给
 * onPreview（不进历史），确定才落一条记录 —— 与滤镜、通道弹窗同一套模型。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import DraggableModal from "./DraggableModal";
import { Slider } from "./controls";
import { composeDoc } from "../../engine/compositor";
import { createSurface, mustCtx, readPixels, writePixels } from "../../engine/surface";
import { zh } from "../../i18n";
import { activeLayer, type StrataDoc } from "../../core/document";
import { applyRefineOutput, type RefineOutputMode } from "../../core/refineOutput";
import {
  contractSelection,
  expandSelection,
  featherSelection,
  invertSelection,
  isSelectionEmpty,
  refineSelectionWithImage,
  smoothSelection,
  type SelectionMask,
} from "../../core/selection";
import "./ChannelDialogs.css";

interface Props {
  doc: StrataDoc;
  onPreview: (next: StrataDoc) => void;
  onApply: (next: StrataDoc) => void;
  onClose: () => void;
}

export type EdgePreviewMode = "red" | "mask" | "original";

/**
 * 边缘预览视图（PS「选择并遮住」的查看模式）：
 *  · 红底：选区外盖半透明红，选区内显示原图 —— 看边缘抠得干不干净最直观；
 *  · 黑白：选区白、背景黑 —— 直接看蒙版形状；
 *  · 原图：不做叠加（主画布已在实时预览，这里给用户一个对照）。
 * 缩到 320px 内嵌，成本封顶；只用于观察，不参与落库。
 */
function EdgePreview({
  doc,
  mask,
  mode,
}: {
  doc: StrataDoc;
  mask: HTMLCanvasElement | null;
  mode: EdgePreviewMode;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // 原图合成只跟 doc 走（参数变化不改画面本身），缓存下来避免每帧全文档合成
  const composedRef = useRef<HTMLCanvasElement | null>(null);
  if (!composedRef.current) composedRef.current = composeDoc(doc, createSurface(1, 1));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const k = Math.min(1, 320 / Math.max(doc.width, doc.height));
    const w = Math.max(1, Math.round(doc.width * k));
    const h = Math.max(1, Math.round(doc.height * k));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (mode === "original" || !mask) {
      const composed = composedRef.current!;
      ctx.drawImage(composed, 0, 0, w, h);
      return;
    }

    // 原图打底
    const composed = composedRef.current!;
    ctx.drawImage(composed, 0, 0, w, h);

    // 蒙版缩到同尺寸，读 alpha 当选区权重
    const smallMask = createSurface(w, h);
    mustCtx(smallMask).drawImage(mask, 0, 0, w, h);
    const a = readPixels(smallMask).data;

    if (mode === "red") {
      // 选区外（alpha 小）盖红：红量 = 1 - alpha
      const img = ctx.getImageData(0, 0, w, h);
      const d = img.data;
      for (let i = 0; i < w * h; i += 1) {
        const cover = 1 - a[i * 4 + 3] / 255;
        if (cover <= 0) continue;
        const o = i * 4;
        d[o] = d[o] * (1 - cover) + 220 * cover;
        d[o + 1] = d[o + 1] * (1 - cover) + 38 * cover;
        d[o + 2] = d[o + 2] * (1 - cover) + 38 * cover;
      }
      ctx.putImageData(img, 0, 0);
    } else {
      // 黑白：选区权重作灰度
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < w * h; i += 1) {
        const v = a[i * 4 + 3];
        const o = i * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
        img.data[o + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
  }, [doc, mask, mode]);

  return <canvas ref={ref} className="re-preview-canvas" />;
}

/** 平滑 → 羽化 → 扩展/收缩，一条管线算到底（顺序与 PS 的结算一致）。 */
export function refineSelection(
  mask: SelectionMask,
  smooth: number,
  feather: number,
  grow: number,
): SelectionMask {
  let m = mask;
  if (smooth > 0) m = smoothSelection(m, Math.round(smooth));
  if (feather > 0) m = featherSelection(m, feather);
  if (grow > 0) m = expandSelection(m, Math.round(grow));
  else if (grow < 0) m = contractSelection(m, Math.round(-grow));
  return m;
}

/** 单像素的画笔混合（纯函数）：paint=0 保留原值，paint=1 完全用目标值。 */
export function mixAlphaByBrush(
  baseAlpha: number,
  refinedAlpha: number,
  paintAlpha: number,
  subtract: boolean,
): number {
  const paint = Math.max(0, Math.min(1, paintAlpha / 255));
  const from = subtract ? 0 : refinedAlpha;
  return Math.round(baseAlpha * (1 - paint) + from * paint);
}

/**
 * 调整边缘画笔：只在刷过的地方用导引精修结果替换原选区（加刷），
 * 或从原选区里扣掉刷过的地方（减刷）。刷子之外一个像素都不动。
 */
export function applyEdgeBrush(
  baseMask: SelectionMask,
  refinedMask: SelectionMask,
  paintMask: HTMLCanvasElement,
  subtract: boolean,
): SelectionMask {
  const { width, height } = baseMask;
  const out = createSurface(width, height);
  const a = readPixels(baseMask).data;
  const b = readPixels(refinedMask).data;
  const p = readPixels(paintMask).data;
  const dst = new Uint8ClampedArray(a.length);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    dst[o + 3] = mixAlphaByBrush(a[o + 3], b[o + 3], p[o + 3], subtract);
  }
  const img = mustCtx(out).createImageData(width, height);
  img.data.set(dst);
  writePixels(out, img);
  return out;
}

export default function RefineEdgeDialog({ doc, onPreview, onApply, onClose }: Props) {
  const base = useRef(doc).current;
  const hasSel = !!base.selection && !isSelectionEmpty(base.selection);

  const [radius, setRadius] = useState(0);
  // 智能半径：清晰边缘用小半径、模糊边缘自适应放大（PS 必勾项，缺省开）
  const [smartRadius, setSmartRadius] = useState(true);
  const [smooth, setSmooth] = useState(0);
  const [feather, setFeather] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [shiftEdge, setShiftEdge] = useState(0);
  const [grow, setGrow] = useState(0);
  const [invert, setInvert] = useState(false);
  // 净化颜色：输出时把边缘半透明像素的颜色向主体色拉回（去白边 / 色溢）
  const [decontaminate, setDecontaminate] = useState(0);
  const [viewMode, setViewMode] = useState<EdgePreviewMode>("red");
  const [outputMode, setOutputMode] = useState<RefineOutputMode>("selection");
  // 调整边缘画笔：只在刷过的地方替换 / 扣掉选区，未刷区域保持原样
  const [brushMode, setBrushMode] = useState<"off" | "add" | "subtract">("off");
  const [brushSize, setBrushSize] = useState(28);
  const [paintVersion, setPaintVersion] = useState(0);
  const paintRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);

  if (!paintRef.current) paintRef.current = createSurface(base.width, base.height);

  const paintAt = (clientX: number, clientY: number) => {
    const el = overlayRef.current;
    const paint = paintRef.current;
    if (!el || !paint) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((clientX - rect.left) / rect.width) * base.width;
    const y = ((clientY - rect.top) / rect.height) * base.height;
    const r = Math.max(2, brushSize);
    for (const [cv, color] of [
      [paint, "rgba(255,255,255,0.65)"],
      [el, brushMode === "subtract" ? "rgba(255,80,80,0.45)" : "rgba(80,170,255,0.45)"],
    ] as const) {
      const ctx = mustCtx(cv);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const preview = useMemo(() => {
    if (!base.selection) return null;
    let m = base.selection;
    const usesImage = radius > 0 || contrast !== 0 || shiftEdge !== 0;
    const layer = activeLayer(base);
    if (usesImage && layer?.kind === "pixel") {
      m = refineSelectionWithImage(m, layer.surface, {
        radius,
        smooth: 0,
        feather: 0,
        contrast,
        shiftEdge,
        smartRadius,
      });
    }
    // 图像导引已吃掉 smooth/feather 时不要重复做一遍；grow 仍按 PS 顺序最后结算。
    m = usesImage && layer?.kind === "pixel"
      ? m
      : refineSelection(m, smooth, feather, 0);
    if (grow > 0) m = expandSelection(m, Math.round(grow));
    else if (grow < 0) m = contractSelection(m, Math.round(-grow));
    if (invert) m = invertSelection(m);
    // 边缘画笔最后叠加：刷过的地方才替换成导引精修结果，没刷的地方保持原选区。
    if (base.selection && paintRef.current) {
      const p = readPixels(paintRef.current).data;
      let touched = false;
      for (let i = 3; i < p.length; i += 4) {
        if (p[i] > 0) { touched = true; break; }
      }
      if (touched) m = applyEdgeBrush(base.selection, m, paintRef.current, brushMode === "subtract");
    }
    return m;
  }, [base, radius, smartRadius, smooth, feather, contrast, shiftEdge, grow, invert, paintVersion]);

  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const closedRef = useRef(false);
  useEffect(() => {
    if (closedRef.current) return;
    previewRef.current(hasSel ? { ...base, selection: preview } : base);
  }, [preview, base, hasSel]);

  const cancel = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    previewRef.current(base);
    onClose();
  };
  const apply = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    onApply(applyRefineOutput(base, outputMode, preview, decontaminate));
  };

  return (
    <DraggableModal
      id="refineEdge"
      title={zh.dialog.refineEdgeTitle}
      badge="选区"
      onClose={cancel}
      width={480}
      height={600}
      minWidth={400}
      minHeight={480}
      footer={
        <>
          <span className="cd-note">{hasSel ? zh.dialog.refineEdgeHint : zh.dialog.refineEdgeEmpty}</span>
          <span className="fg-foot-spacer" />
          <button type="button" className="btn-ghost" onClick={cancel}>
            {zh.dialog.cancel}
          </button>
          <button type="button" className="btn-primary" onClick={apply} disabled={!hasSel}>
            {zh.dialog.confirm}
          </button>
        </>
      }
    >
      <div className="cd">
        <div className="re-view">
          <div className="re-view-head">
            <span className="re-view-title">边缘预览</span>
            <div className="re-view-modes">
              {([["red", "红底"], ["mask", "黑白"], ["original", "原图"]] as const).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={`re-view-mode${viewMode === m ? " is-active" : ""}`}
                  onClick={() => setViewMode(m)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="re-view-stage">
            <EdgePreview doc={base} mask={preview} mode={viewMode} />
            <canvas
              ref={overlayRef}
              className={brushMode === "off" ? "re-brush-overlay is-off" : "re-brush-overlay"}
              width={base.width}
              height={base.height}
              onPointerDown={(e) => {
                if (brushMode === "off") return;
                e.currentTarget.setPointerCapture(e.pointerId);
                paintingRef.current = true;
                paintAt(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!paintingRef.current || brushMode === "off") return;
                paintAt(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                if (!paintingRef.current) return;
                paintingRef.current = false;
                setPaintVersion((v) => v + 1);
              }}
              onPointerCancel={() => {
                paintingRef.current = false;
                setPaintVersion((v) => v + 1);
              }}
            />
          </div>
          <div className="re-brush-row">
            <button
              type="button"
              className={brushMode === "off" ? "re-view-mode is-active" : "re-view-mode"}
              onClick={() => setBrushMode("off")}
            >
              {zh.dialog.edgeBrushOff}
            </button>
            <button
              type="button"
              className={brushMode === "add" ? "re-view-mode is-active" : "re-view-mode"}
              onClick={() => setBrushMode("add")}
            >
              {zh.dialog.edgeBrushAdd}
            </button>
            <button
              type="button"
              className={brushMode === "subtract" ? "re-view-mode is-active" : "re-view-mode"}
              onClick={() => setBrushMode("subtract")}
            >
              {zh.dialog.edgeBrushSubtract}
            </button>
            <button
              type="button"
              className="re-view-mode"
              onClick={() => {
                if (paintRef.current) mustCtx(paintRef.current).clearRect(0, 0, base.width, base.height);
                if (overlayRef.current) mustCtx(overlayRef.current).clearRect(0, 0, base.width, base.height);
                setPaintVersion((v) => v + 1);
              }}
            >
              {zh.dialog.edgeBrushClear}
            </button>
          </div>
          <Slider
            label={zh.dialog.edgeBrushSize}
            min={4}
            max={200}
            value={brushSize}
            onChange={setBrushSize}
            suffix=" px"
          />
        </div>
        <Slider label={zh.dialog.refineRadius} min={0} max={64} value={radius} onChange={setRadius} suffix=" px" />
        <label className="cd-check">
          <input
            type="checkbox"
            checked={smartRadius}
            onChange={(e) => setSmartRadius(e.target.checked)}
          />
          <span>{zh.dialog.refineSmartRadius}</span>
        </label>
        <Slider label={zh.dialog.refineShiftEdge} min={-100} max={100} value={shiftEdge} onChange={setShiftEdge} suffix="%" />
        <Slider label={zh.dialog.refineContrast} min={0} max={100} value={contrast} onChange={setContrast} suffix="%" />
        <Slider label={zh.dialog.refineSmooth} min={0} max={40} value={smooth} onChange={setSmooth} suffix=" px" />
        <Slider label={zh.dialog.refineFeather} min={0} max={100} value={feather} onChange={setFeather} suffix=" px" />
        <Slider label={zh.dialog.refineGrow} min={-40} max={40} value={grow} onChange={setGrow} suffix=" px" />
        <label className="cd-check">
          <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />
          <span>{zh.dialog.refineInvert}</span>
        </label>
        <Slider
          label={zh.dialog.refineDecontaminate}
          min={0}
          max={100}
          value={decontaminate}
          onChange={setDecontaminate}
          suffix="%"
        />
        <div className="re-brush-row">
          <span className="cd-field-label">{zh.dialog.refineOutput}</span>
          {([
            ["selection", zh.dialog.refineOutputSelection],
            ["layerMask", zh.dialog.refineOutputMask],
            ["newLayer", zh.dialog.refineOutputNewLayerOnly],
            ["newLayerWithMask", zh.dialog.refineOutputNewLayer],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={outputMode === mode ? "re-view-mode is-active" : "re-view-mode"}
              onClick={() => setOutputMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </DraggableModal>
  );
}
