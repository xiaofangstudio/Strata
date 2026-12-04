/**
 * Camera Raw 专用工作窗口 —— 全局七页签 + 局部蒙版工作区 + 预设分组。
 *
 * 为什么单独做，而不是继续用 460px 的 AdjustDialog：
 * PhotoCraft 的 Camera Raw 是 7 页签 + 直方图的大工作窗（清单 G7），18 个参数
 * 平铺在窄弹窗里又长又难找。现在按语义拆成 Light / Color / Effects / Curve /
 * Color Mixer / Color Grading / Detail / Masking 八页，左边一张从工作文档实时合成的预览 +
 * 直方图 —— 拖参数时看预览就知道效果，不用在主画布和长列表之间来回找。
 *
 * 局部蒙版按 Adobe Camera Raw 14 的真实截图验收：选择主体 / 天空 / 画笔 /
 * 线性渐变 / 径向渐变 / 颜色范围 / 明亮度范围；蒙版行有眼睛、添加、减去、
 * 反转、叠加显示与三点菜单（重命名 / 交叉 / 复制 / 隐藏 / 删除 / 重置 / 删除所有）。
 * 每个蒙版在文档里落成一个带蒙版的 cameraraw 调整层，参数仍走唯一真源
 * `adjustPixels.ts::applyCameraRaw`，不重造第二套调色算法。
 *
 * 预览范式与 AdjustDialog 完全一致（两条铁律不变）：
 *   ① 绝不改 activeLayerId —— 用 withTempLayer 插临时层，但保留 base 的活动层；
 *   ② 预览与结果同源 —— 工作文档就是最终落库的那份，取消则把 base 推回去。
 * 预览只走 ref / 局部 state，拖参数不进历史，确定才 onApply 落一条。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  adjustDef,
  createAdjustLayer,
  newAdjustState,
  type StrataLayer,
} from "../../core/layer";
import type { StrataDoc } from "../../core/document";
import { composeDoc } from "../../engine/compositor";
import {
  createSurface,
  mustCtx,
  readPixels,
  surfaceFromBitmap,
} from "../../engine/surface";
import { developRawBitmap } from "../../engine/image";
import { defaultRawUiParams, uiToRawDevelop, type RawDevelopState } from "../../core/rawDevelopParams";
import {
  BUILTIN_PRESETS,
  blendParams,
  deleteUserPreset,
  loadFavoriteNames,
  loadUserPresets,
  saveFavoriteNames,
  saveUserPreset,
  type RawPreset,
} from "../../core/cameraRawPresets";
import {
  composeRawMaskAlpha,
  hexRgb,
  rawMaskCanvas,
  tintMaskAlpha,
  type RawMaskKind,
  type RawMaskPart,
  type RawMaskState,
} from "../../core/rawMasks";
import {
  newPointColorSample,
  pointColorFromField,
  pointColorFromLumBar,
  pointColorMaskAlpha,
  type PointColorSample,
} from "../../engine/algos/pointColor";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import RangeInput from "./RangeInput";
import MiniHistogram from "./MiniHistogram";
import HistogramPanel from "./HistogramPanel";
import "./CameraRawDialog.css";

interface Props {
  doc: StrataDoc;
  /** 拖动参数时的即时预览（不进历史） */
  onPreview: (next: StrataDoc) => void;
  onApply: (next: StrataDoc) => void;
  onClose: () => void;
}

/** 八页签定义：id → 页签名 + 该页包含的参数 id（对应 cameraraw 的 18 参数，无遗漏无重复）。 */
type TabId =
  | "light" | "color" | "effects" | "curve" | "mixer" | "grading" | "detail" | "masking";
const TABS: { id: TabId; params: string[] }[] = [
  { id: "light", params: [
    "exposure", "contrast", "highlights", "shadows", "whites", "blacks",
  ] },
  { id: "color", params: [
    "temperature", "tint", "vibrance", "saturation",
  ] },
  { id: "effects", params: [
    "vignette", "vignetteStyle", "vignetteMidpoint", "vignetteRoundness",
    "vignetteFeather", "vignetteHighlights",
    "grain", "grainSize", "grainRoughness",
  ] },
  { id: "curve", params: [
    "curve", "curveHighlights", "curveLights", "curveDarks", "curveShadows",
    "curveSplit1", "curveSplit2", "curveSplit3", "refineSaturation",
  ] },
  { id: "mixer", params: [
    "mixerPreset", "mixerColor", "mixerHue", "mixerSat", "mixerLum",
  ] },
  { id: "grading", params: [
    "shadowHue", "shadowAmount", "midHue", "midAmount",
    "highlightHue", "highlightAmount", "gradingBlending", "toneBalance",
  ] },
  { id: "detail", params: [
    "texture", "clarity", "dehaze",
    "sharpenAmount", "sharpenRadius", "sharpenDetail", "sharpenMasking",
    "noiseLuminance", "noiseLuminanceDetail",
    "noiseColor", "noiseColorDetail", "noiseSmoothness",
  ] },
  { id: "masking", params: [] },
];

/** 页签名走 i18n（六语言），渲染时读取当前字典。 */
const TAB_LABEL: Record<TabId, keyof typeof zh.dialog> = {
  light: "crTabLight",
  color: "crTabColor",
  effects: "crTabEffects",
  curve: "crTabCurve",
  mixer: "crTabMixer",
  grading: "crTabGrading",
  detail: "crTabDetail",
  masking: "crTabMask",
};

const MASK_KINDS: RawMaskKind[] = [
  "subject", "sky", "brush", "linear", "radial", "colorRange", "luminance",
];
const MASK_LABEL: Record<RawMaskKind, keyof typeof zh.dialog> = {
  subject: "crMaskSubject",
  sky: "crMaskSky",
  brush: "crMaskBrush",
  linear: "crMaskLinear",
  radial: "crMaskRadial",
  colorRange: "crMaskColorRange",
  luminance: "crMaskLuminance",
  alpha: "crMaskIntersect",
};
const OVERLAY_COLORS = ["#ff4040", "#40c4ff", "#66d47a", "#ffd24a", "#ffffff"];

/** 局部调整页展示的滑块：与截图「光 / 颜色 / 效果」区一致。 */
const LOCAL_PARAMS = [
  "exposure", "contrast", "highlights", "shadows", "whites", "blacks",
  "temperature", "tint", "clarity", "texture", "dehaze", "vibrance", "saturation",
  "sharpenAmount", "sharpenRadius", "sharpenDetail", "sharpenMasking",
  "noiseLuminance", "noiseColor",
];

const VIGNETTE_STYLES = [
  "crVigHighlight",
  "crVigColor",
  "crVigPaint",
] as const;

const MIXER_COLORS = [
  "crMixRed", "crMixOrange", "crMixYellow", "crMixGreen",
  "crMixAqua", "crMixBlue", "crMixPurple", "crMixMagenta",
] as const;

/** 参数 display 元信息：label / 范围 / 步长 / 小数位 / 单位，取自 cameraraw 的定义。 */
const CAMERA_DEF = adjustDef("cameraraw");
const PARAM_INFO = new Map(CAMERA_DEF.params.map((p) => [p.id, p]));

let maskSeq = 0;
function nextMaskId(kind: string): string {
  maskSeq += 1;
  return `rawmask-${kind}-${Date.now().toString(36)}-${maskSeq}`;
}

/** 在活动层上方插临时调整层 —— 与 layerOps.spliceAbove 位置规则一致。 */
function withTempLayer(
  base: StrataDoc,
  params?: Record<string, number>,
): { doc: StrataDoc; layerId: string } {
  const state = newAdjustState("cameraraw");
  if (params) state.params = { ...state.params, ...params };
  const layer = createAdjustLayer("Camera Raw", state);
  const at = base.layers.findIndex((l) => l.id === base.activeLayerId);
  const cur = at >= 0 ? base.layers[at] : null;
  const parent = cur ? (cur.kind === "group" ? cur.id : (cur.parent ?? null)) : null;
  const placed: StrataLayer = { ...layer, parent };
  const where = cur?.kind === "group" ? at : at < 0 ? base.layers.length : at + 1;
  const layers = [...base.layers];
  layers.splice(where, 0, placed);
  return { doc: { ...base, layers, dirty: true }, layerId: placed.id };
}

/** 蒙版缩略图：白 alpha 画在深底上，眼睛关掉的蒙版压暗。 */
function MaskThumb({ alpha, visible }: { alpha?: Uint8ClampedArray; visible: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !alpha) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = visible ? "#20222a" : "#15161b";
    ctx.fillRect(0, 0, c.width, c.height);
    const img = ctx.createImageData(c.width, c.height);
    const n = c.width * c.height;
    const step = Math.max(1, Math.floor(alpha.length / 4 / n));
    for (let p = 0; p < n; p += 1) {
      const a = alpha[Math.min(alpha.length - 1, p * step * 4 + 3)] / 255;
      const i = p * 4;
      img.data[i] = 245;
      img.data[i + 1] = 245;
      img.data[i + 2] = 250;
      img.data[i + 3] = Math.round(a * (visible ? 255 : 90));
    }
    ctx.putImageData(img, 0, 0);
  }, [alpha, visible]);
  return <canvas ref={ref} width={44} height={30} className="cr-mask-thumb" />;
}

export default function CameraRawDialog({ doc, onPreview, onApply, onClose }: Props) {
  const base = useRef(doc).current;
  const rawState = useRef<RawDevelopState | null>(base.rawDevelop ?? null).current;
  const temp = useMemo(
    () => withTempLayer(base, rawState?.ui ?? defaultRawUiParams()),
    [base, rawState],
  );
  const [work, setWork] = useState<StrataDoc>(temp.doc);
  const layer = work.layers.find((l) => l.id === temp.layerId) ?? null;
  const st = layer?.adjust ?? null;
  const paramsKey = st ? JSON.stringify(st.params) : "";
  const [tab, setTab] = useState<TabId>("light");
  const [rawError, setRawError] = useState("");
  const [developing, setDeveloping] = useState(false);

  // 局部蒙版状态
  const [masks, setMasks] = useState<RawMaskState[]>([]);
  const masksRef = useRef(masks);
  masksRef.current = masks;
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<RawMaskKind | null>(null);
  const [nextOp, setNextOp] = useState<"add" | "subtract">("add");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [showClipping, setShowClipping] = useState(true);

  // 点颜色（截图：吸管 + 8 色板 + 色域窗格 + 变量/范围）
  const [pcPicker, setPcPicker] = useState(false);
  const [pcIndex, setPcIndex] = useState(0);
  const [pcVisual, setPcVisual] = useState(false);
  // 参数曲线目标调整工具：T 类工具，拖画面改对应亮度带
  const [curveTat, setCurveTat] = useState(false);
  const curveTatRef = useRef<{ band: string; start: number; y: number } | null>(null);
  const dragRef = useRef<{ kind: RawMaskKind; id: string; last?: { x: number; y: number } } | null>(null);
  /** 点颜色色域窗格 / 明亮度条：按下后捕获指针，拖动全程连续跟手。 */
  const pcDragRef = useRef<"field" | "lum" | null>(null);
  const rebuildFrame = useRef<number | null>(null);
  const rebuildPending = useRef<{ id: string; parts: RawMaskPart[] } | null>(null);

  // 预设状态
  const [userPresets, setUserPresets] = useState<RawPreset[]>(() => loadUserPresets());
  const [favorites, setFavorites] = useState<string[]>(() => loadFavoriteNames());
  const [presetName, setPresetName] = useState("");
  const [presetMsg, setPresetMsg] = useState("");
  const [presetAmount, setPresetAmount] = useState(100);

  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const closedRef = useRef(false);

  /** 蒙版取样用的原始源图：从 base 合成一次，不跟临时调整层走。 */
  const sourceCanvas = useMemo(() => {
    const cv = createSurface(1, 1);
    composeDoc(base, cv);
    return cv;
  }, [base]);

  /** RAW 图走「参数回炉 Rust 线性显影」，局部蒙版调整层在返回文档里保留。 */
  const rawTargetId = useRef(
    base.layers.find((l) => l.id === base.activeLayerId && l.kind === "pixel")?.id ??
      base.layers.find((l) => l.kind === "pixel")?.id ??
      base.activeLayerId,
  ).current;

  const buildRawDoc = useCallback(async (params: Record<string, number>): Promise<StrataDoc> => {
    if (!rawState) throw new Error("这份文档没有 RAW 源，无法线性显影");
    const linear = uiToRawDevelop(params, rawState.meta);
    const bitmap = await developRawBitmap(rawState.path, linear, 8);
    const surface = surfaceFromBitmap(bitmap);
    bitmap.close();
    const localIds = new Set(masksRef.current.map((m) => m.layerId).filter(Boolean) as string[]);
    const localLayers = work.layers.filter((l) => localIds.has(l.id));
    return {
      ...base,
      layers: base.layers
        .map((l) => (l.id === rawTargetId ? { ...l, surface } : l))
        .concat(localLayers),
      rawDevelop: { ...rawState, params: linear, ui: { ...params } },
      dirty: true,
    };
  }, [base, rawState, rawTargetId, work]);

  // 主画布预览推送：尾随节流（每 60ms 强制推一帧最新值），拖动中持续刷新。
  const pushTimer = useRef<number | null>(null);
  const lastPush = useRef(0);
  const pushPending = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (rawState) return;
    pushPending.current = () => {
      if (closedRef.current) return;
      previewRef.current(work);
    };
    const elapsed = Date.now() - lastPush.current;
    if (elapsed >= 60) {
      lastPush.current = Date.now();
      pushPending.current();
      return;
    }
    if (pushTimer.current !== null) return;
    pushTimer.current = window.setTimeout(() => {
      pushTimer.current = null;
      lastPush.current = Date.now();
      pushPending.current?.();
    }, 60 - elapsed);
  }, [work, rawState]);
  useEffect(() => () => {
    if (pushTimer.current !== null) window.clearTimeout(pushTimer.current);
    if (rebuildFrame.current !== null) window.cancelAnimationFrame(rebuildFrame.current);
  }, []);

  /** 工作文档一变就合成一张预览画布（供左侧缩略图 + 直方图用）。 */
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const previewElRef = useRef<HTMLCanvasElement | null>(null);
  const previewTransform = useRef({ scale: 1, offsetX: 0, offsetY: 0 });
  useEffect(() => {
    if (rawState) return;
    const t = window.setTimeout(() => {
      const cv = createSurface(1, 1);
      composeDoc(work, cv);
      setPreviewCanvas(cv);
      setPreviewVersion((v) => v + 1);
    }, 24);
    return () => window.clearTimeout(t);
  }, [work, rawState]);

  /** 预览画布 + 蒙版叠加染色。 */
  useEffect(() => {
    const el = previewElRef.current;
    if (!el || !previewCanvas) return;
    const repaint = () => {
      const ctx = el.getContext("2d");
      if (!ctx) return;
      const box = el.parentElement?.getBoundingClientRect();
      const boxW = Math.max(1, Math.floor(box?.width ?? 400));
      const boxH = Math.max(1, Math.floor(box?.height ?? 400));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.round(boxW * dpr);
      const ph = Math.round(boxH * dpr);
      if (el.width !== pw) el.width = pw;
      if (el.height !== ph) el.height = ph;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.width, el.height);
      const k = Math.min(el.width / previewCanvas.width, el.height / previewCanvas.height);
      const w = previewCanvas.width * k;
      const h = previewCanvas.height * k;
      const ox = (el.width - w) / 2;
      const oy = (el.height - h) / 2;
      previewTransform.current = { scale: k, offsetX: ox, offsetY: oy };
      ctx.drawImage(previewCanvas, ox, oy, w, h);

      for (const m of masksRef.current) {
        if (!m.visible || !m.overlayVisible || !m.alpha) continue;
        const tint = tintMaskAlpha(m.alpha, hexRgb(m.overlayColor), 0.32);
        const layerCv = createSurface(previewCanvas.width, previewCanvas.height);
        const layerCtx = mustCtx(layerCv);
        const img = layerCtx.createImageData(previewCanvas.width, previewCanvas.height);
        img.data.set(tint);
        layerCtx.putImageData(img, 0, 0);
        ctx.drawImage(layerCv, ox, oy, w, h);
      }

      // 点颜色「范围叠加」：只染出当前样本影响的像素
      const pc = st?.pointColors?.[pcIndex];
      if (pcVisual && pc && sourceCanvas.width) {
        const alpha = pointColorMaskAlpha(
          previewCanvas.width,
          previewCanvas.height,
          { data: mustCtx(previewCanvas).getImageData(0, 0, previewCanvas.width, previewCanvas.height).data },
          pc,
        );
        const tint = tintMaskAlpha(alpha, hexRgb("#40c4ff"), 0.5);
        const layerCv = createSurface(previewCanvas.width, previewCanvas.height);
        const layerCtx = mustCtx(layerCv);
        const img = layerCtx.createImageData(previewCanvas.width, previewCanvas.height);
        img.data.set(tint);
        layerCtx.putImageData(img, 0, 0);
        ctx.drawImage(layerCv, ox, oy, w, h);
      }
    };
    repaint();
    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(repaint)
      : null;
    if (ro && el.parentElement) ro.observe(el.parentElement);
    return () => ro?.disconnect();
  }, [previewCanvas, previewVersion, masks, pcVisual, pcIndex, st?.pointColors, sourceCanvas]);

  /**
   * RAW 预览：尾随节流 60ms，参数直接回炉 Rust 线性显影。
   * 每次请求带序号，旧结果回来时直接丢弃，避免拖动滑杆时画面倒退。
   */
  const rawReqRef = useRef(0);
  useEffect(() => {
    if (!rawState || !st) return;
    const seq = ++rawReqRef.current;
    const params = { ...st.params };
    const t = window.setTimeout(() => {
      void buildRawDoc(params)
        .then((next) => {
          if (closedRef.current || seq !== rawReqRef.current) return;
          const surface = next.layers.find((l) => l.id === rawTargetId)?.surface;
          if (surface) setPreviewCanvas(surface);
          setPreviewVersion((v) => v + 1);
          setRawError("");
          previewRef.current(next);
        })
        .catch((e) => {
          if (closedRef.current || seq !== rawReqRef.current) return;
          setRawError(e instanceof Error ? e.message : String(e));
        });
    }, 60);
    return () => window.clearTimeout(t);
  }, [paramsKey, rawState, st, buildRawDoc, rawTargetId]);

  // 高频拖动必须用函数式 setWork：同一帧里连发多个 pointermove 也不会互相覆盖。
  const setParam = useCallback((id: string, value: number) => {
    if (!layer) return;
    setWork((prev) => {
      const cur = prev.layers.find((l) => l.id === layer.id)?.adjust;
      if (!cur) return prev;
      return setDocAdjust(prev, layer.id, { ...cur, params: { ...cur.params, [id]: value } });
    });
  }, [layer]);

  const pcSamples: PointColorSample[] = st?.pointColors ?? [];
  const setPointColors = useCallback((next: PointColorSample[]) => {
    if (!layer) return;
    const clean = next.slice(0, 8);
    setWork((prev) => {
      const cur = prev.layers.find((l) => l.id === layer.id)?.adjust;
      if (!cur) return prev;
      return setDocAdjust(prev, layer.id, { ...cur, pointColors: clean });
    });
  }, [layer]);
  const patchPointColor = useCallback((index: number, patch: Partial<PointColorSample>) => {
    if (!layer) return;
    setWork((prev) => {
      const target = prev.layers.find((l) => l.id === layer.id);
      const cur = target?.adjust;
      if (!cur?.pointColors?.[index]) return prev;
      const next = cur.pointColors.map((s, i) => (i === index ? { ...s, ...patch } : s));
      return setDocAdjust(prev, layer.id, { ...cur, pointColors: next.slice(0, 8) });
    });
  }, [layer]);

  const applyPcDrag = useCallback((kind: "field" | "lum", e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    patchPointColor(pcIndex, kind === "field" ? pointColorFromField(nx, ny) : pointColorFromLumBar(ny));
  }, [patchPointColor, pcIndex]);

  const beginPcDrag = useCallback((kind: "field" | "lum", e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pcSamples[pcIndex]) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pcDragRef.current = kind;
    applyPcDrag(kind, e);
  }, [pcSamples, pcIndex, applyPcDrag]);

  const movePcDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pcDragRef.current) return;
    e.preventDefault();
    applyPcDrag(pcDragRef.current, e);
  }, [applyPcDrag]);

  const endPcDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pcDragRef.current) return;
    pcDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  /** 把调整层的参数写回工作文档（不另造 setAdjust 依赖，避免状态引用漂移）。 */
  function setDocAdjust(d: StrataDoc, layerId: string, adjust: NonNullable<StrataLayer["adjust"]>): StrataDoc {
    return {
      ...d,
      layers: d.layers.map((l) => (l.id === layerId ? { ...l, adjust } : l)),
      dirty: true,
    };
  }

  /** 重算某个蒙版的 alpha，并换一张新画布挂到对应调整层。 */
  const rebuildMask = useCallback((id: string, patch: Partial<RawMaskState> = {}) => {
    const cur = masksRef.current.find((m) => m.id === id);
    if (!cur) return;
    const next: RawMaskState = { ...cur, ...patch };
    const src = readPixels(sourceCanvas);
    const alpha = composeRawMaskAlpha(next, src.data, sourceCanvas.width, sourceCanvas.height);
    const cv = rawMaskCanvas(alpha, sourceCanvas.width, sourceCanvas.height);
    const withAlpha = { ...next, alpha };
    setMasks((prev) => prev.map((m) => (m.id === id ? withAlpha : m)));
    setWork((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === next.layerId
        ? {
            ...l,
            mask: cv,
            maskActive: true,
            visible: next.visible,
            adjust: {
              ...(l.adjust ?? newAdjustState("cameraraw")),
              params: { ...next.params },
            },
          }
        : l)),
      dirty: true,
    }));
  }, [sourceCanvas]);

  const queueRebuild = useCallback((id: string, parts: RawMaskPart[]) => {
    rebuildPending.current = { id, parts };
    if (rebuildFrame.current !== null) return;
    rebuildFrame.current = window.requestAnimationFrame(() => {
      rebuildFrame.current = null;
      const pending = rebuildPending.current;
      rebuildPending.current = null;
      if (pending) rebuildMask(pending.id, { parts: pending.parts });
    });
  }, [rebuildMask]);

  /** 新建蒙版组件；立即落成一个带蒙版的 cameraraw 调整层。 */
  const createMask = useCallback((kind: RawMaskKind) => {
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    if (!srcW || !srcH) return;
    const part: RawMaskPart = {
      id: nextMaskId("part"),
      kind,
      op: nextOp,
      ...(kind === "linear" ? { x0: 0, y0: 0, x1: 1, y1: 0, feather: 0.2 } : {}),
      ...(kind === "radial" ? { x0: 0.5, y0: 0.5, x1: 1, y1: 0.5, feather: 0.25 } : {}),
      ...(kind === "luminance" ? { low: 0.25, high: 0.85, feather: 0.08 } : {}),
      ...(kind === "colorRange" ? { samples: [], tolerance: 40 } : {}),
      ...(kind === "brush" ? { points: [] } : {}),
    };
    const n = masksRef.current.length + 1;
    const state: RawMaskState = {
      id: nextMaskId(kind),
      name: `${(zh.dialog as Record<string, string>)[MASK_LABEL[kind]]} ${n}`,
      visible: true,
      invert: false,
      overlayVisible: true,
      overlayColor: OVERLAY_COLORS[0],
      params: newAdjustState("cameraraw").params,
      parts: [part],
    };
    const alpha = composeRawMaskAlpha(state, readPixels(sourceCanvas).data, srcW, srcH);
    const cv = rawMaskCanvas(alpha, srcW, srcH);
    const adj = newAdjustState("cameraraw");
    const adjLayer = createAdjustLayer(`Camera Raw · ${state.name}`, adj);
    adjLayer.mask = cv;
    adjLayer.maskActive = true;
    const at = work.layers.findIndex((l) => l.id === temp.layerId);
    const layers = [...work.layers];
    layers.splice(Math.max(0, at + 1), 0, adjLayer);
    const saved: RawMaskState = { ...state, alpha, layerId: adjLayer.id };
    setMasks((prev) => [...prev, saved]);
    setWork({ ...work, layers, dirty: true });
    setSelectedMaskId(saved.id);
    setTab("masking");
    setActiveTool(kind);
    setMenuFor(null);
  }, [sourceCanvas, nextOp, work, temp.layerId]);

  const patchMask = useCallback((id: string, patch: Partial<RawMaskState>, rebuild = false) => {
    if (rebuild) {
      rebuildMask(id, patch);
      return;
    }
    setMasks((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    if (patch.visible !== undefined || patch.params !== undefined) {
      const cur = masksRef.current.find((m) => m.id === id);
      if (!cur?.layerId) return;
      setWork((prev) => ({
        ...prev,
        layers: prev.layers.map((l) => (l.id === cur.layerId
          ? {
              ...l,
              visible: patch.visible ?? l.visible,
              adjust: {
                ...(l.adjust ?? newAdjustState("cameraraw")),
                params: { ...(patch.params ?? cur.params) },
              },
            }
          : l)),
        dirty: true,
      }));
    }
  }, [rebuildMask]);

  const setMaskParam = useCallback((id: string, key: string, value: number) => {
    const cur = masksRef.current.find((m) => m.id === id);
    if (!cur) return;
    patchMask(id, { params: { ...cur.params, [key]: value } });
  }, [patchMask]);

  const updateLastPart = useCallback((patch: Partial<RawMaskPart>) => {
    const id = selectedMaskId;
    if (!id) return;
    const cur = masksRef.current.find((m) => m.id === id);
    if (!cur || !cur.parts.length) return;
    const parts = cur.parts.slice();
    parts[parts.length - 1] = { ...parts[parts.length - 1], ...patch };
    setMasks((prev) => prev.map((m) => (m.id === id ? { ...m, parts } : m)));
    queueRebuild(id, parts);
  }, [selectedMaskId, queueRebuild]);

  const deleteMask = useCallback((id: string) => {
    const cur = masksRef.current.find((m) => m.id === id);
    setMasks((prev) => prev.filter((m) => m.id !== id));
    if (cur?.layerId) {
      setWork((prev) => ({
        ...prev,
        layers: prev.layers.filter((l) => l.id !== cur.layerId),
        dirty: true,
      }));
    }
    if (selectedMaskId === id) setSelectedMaskId(null);
    setMenuFor(null);
  }, [selectedMaskId]);

  const duplicateMask = useCallback((id: string) => {
    const cur = masksRef.current.find((m) => m.id === id);
    if (!cur) return;
    const copy: RawMaskState = {
      ...cur,
      id: nextMaskId("copy"),
      name: `${cur.name} 副本`,
      parts: cur.parts.map((p) => ({ ...p, id: nextMaskId("part") })),
      params: { ...cur.params },
      alpha: cur.alpha?.slice(),
      layerId: undefined,
    };
    const adj = { ...newAdjustState("cameraraw"), params: { ...copy.params } };
    const adjLayer = createAdjustLayer(`Camera Raw · ${copy.name}`, adj);
    adjLayer.mask = cur.alpha && sourceCanvas.width
      ? rawMaskCanvas(copy.alpha ?? new Uint8ClampedArray(sourceCanvas.width * sourceCanvas.height * 4), sourceCanvas.width, sourceCanvas.height)
      : null;
    adjLayer.maskActive = true;
    const at = work.layers.findIndex((l) => l.id === cur.layerId);
    const layers = [...work.layers];
    layers.splice(Math.max(0, at + 1), 0, adjLayer);
    setMasks((prev) => [...prev, { ...copy, layerId: adjLayer.id }]);
    setWork({ ...work, layers, dirty: true });
    setSelectedMaskId(copy.id);
    setMenuFor(null);
  }, [sourceCanvas, work]);

  const intersectMask = useCallback((id: string, otherId: string) => {
    const cur = masksRef.current.find((m) => m.id === id);
    const other = masksRef.current.find((m) => m.id === otherId);
    if (!cur || !other || !cur.alpha || !other.alpha) return;
    const alpha = new Uint8ClampedArray(cur.alpha.length);
    for (let i = 3; i < alpha.length; i += 4) {
      alpha[i] = Math.min(cur.alpha[i], other.alpha[i]);
    }
    // 交叉结果是现成的 alpha 面：作为 alpha 组件加入，后续反转 / 叠加仍能重算。
    const part: RawMaskPart = {
      id: nextMaskId("intersect"),
      kind: "alpha",
      op: "add",
      alpha: alpha.slice(),
    };
    const nextParts = [part];
    const cv = rawMaskCanvas(alpha, sourceCanvas.width, sourceCanvas.height);
    setMasks((prev) => prev.map((m) => (m.id === id ? { ...m, alpha, parts: nextParts } : m)));
    setWork((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === cur.layerId ? { ...l, mask: cv, maskActive: true } : l)),
      dirty: true,
    }));
    setMenuFor(null);
  }, [sourceCanvas]);

  const deleteAllMasks = useCallback(() => {
    const ids = new Set(masksRef.current.map((m) => m.layerId).filter(Boolean) as string[]);
    setMasks([]);
    setSelectedMaskId(null);
    setActiveTool(null);
    setWork((prev) => ({ ...prev, layers: prev.layers.filter((l) => !ids.has(l.id)), dirty: true }));
    setMenuFor(null);
  }, []);

  /** 预览画布坐标 → 源图像素坐标 / 归一化坐标。 */
  const toSourcePoint = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const el = previewElRef.current;
    if (!el || !sourceCanvas.width) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = (e.clientX - r.left) * (el.width / r.width);
    const py = (e.clientY - r.top) * (el.height / r.height);
    const t = previewTransform.current;
    const x = Math.max(0, Math.min(sourceCanvas.width - 1, (px - t.offsetX) / t.scale));
    const y = Math.max(0, Math.min(sourceCanvas.height - 1, (py - t.offsetY) / t.scale));
    return { x, y, nx: x / sourceCanvas.width, ny: y / sourceCanvas.height };
  }, [sourceCanvas]);

  const onPreviewPointerDown = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const id = selectedMaskId;
    const tool = activeTool;
    const pt = toSourcePoint(e);

    // 点颜色吸管：取样后直接建一个色板（最多 8 个，满了覆盖当前）
    if (tab === "mixer" && pcPicker && pt) {
      e.preventDefault();
      const data = readPixels(sourceCanvas).data;
      const i = (Math.floor(pt.y) * sourceCanvas.width + Math.floor(pt.x)) * 4;
      const rgb: [number, number, number] = [data[i], data[i + 1], data[i + 2]];
      const cur = st?.pointColors ?? [];
      const sample = newPointColorSample(rgb);
      const next = cur.length < 8 ? [...cur, sample] : cur.map((s, k) => (k === pcIndex ? sample : s));
      setPointColors(next);
      setPcIndex(Math.min(7, Math.max(0, next.length - 1)));
      setPcPicker(false);
      return;
    }

    // 参数曲线目标调整工具：按取样亮度选区域，上下拖动改对应滑杆
    if (tab === "curve" && curveTat && pt && st) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const data = readPixels(sourceCanvas).data;
      const i = (Math.floor(pt.y) * sourceCanvas.width + Math.floor(pt.x)) * 4;
      const y = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      const s1 = (st.params.curveSplit1 ?? 25) / 100;
      const s2 = (st.params.curveSplit2 ?? 50) / 100;
      const s3 = (st.params.curveSplit3 ?? 75) / 100;
      const band = y < s1 ? "curveShadows" : y < s2 ? "curveDarks" : y < s3 ? "curveLights" : "curveHighlights";
      curveTatRef.current = { band, start: st.params[band] ?? 0, y: e.clientY };
      return;
    }

    if (!id || !tool || !pt) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { kind: tool, id };
    if (tool === "brush") {
      const cur = masksRef.current.find((m) => m.id === id);
      const last = cur?.parts[cur.parts.length - 1];
      const point = { x: pt.nx, y: pt.ny, radius: last?.points?.[0]?.radius ?? 0.03, hardness: 0.65 };
      updateLastPart({ points: [...(last?.points ?? []), point] });
      dragRef.current.last = { x: pt.nx, y: pt.ny };
      return;
    }
    if (tool === "linear" || tool === "radial") {
      updateLastPart({ x0: pt.nx, y0: pt.ny, x1: pt.nx, y1: pt.ny });
      return;
    }
    if (tool === "colorRange") {
      const data = readPixels(sourceCanvas).data;
      const i = (Math.floor(pt.y) * sourceCanvas.width + Math.floor(pt.x)) * 4;
      const rgb: [number, number, number] = [data[i], data[i + 1], data[i + 2]];
      const cur = masksRef.current.find((m) => m.id === id);
      const last = cur?.parts[cur.parts.length - 1];
      const samples = [...(last?.samples ?? []), { rgb, op: e.shiftKey ? "add" : e.altKey ? "subtract" : "add" } as const];
      updateLastPart({ samples });
    }
  }, [selectedMaskId, activeTool, toSourcePoint, sourceCanvas, updateLastPart,
    tab, pcPicker, st, pcIndex, setPointColors, curveTat]);

  const onPreviewPointerMove = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const tat = curveTatRef.current;
    if (tat) {
      e.preventDefault();
      const v = Math.max(-100, Math.min(100, tat.start + (tat.y - e.clientY) * 0.5));
      setParam(tat.band, Math.round(v));
      return;
    }
    const drag = dragRef.current;
    const pt = toSourcePoint(e);
    if (!drag || !pt) return;
    e.preventDefault();
    if (drag.kind === "brush") {
      const last = drag.last ?? { x: pt.nx, y: pt.ny };
      if (Math.hypot(pt.nx - last.x, pt.ny - last.y) < 0.006) return;
      drag.last = { x: pt.nx, y: pt.ny };
      const cur = masksRef.current.find((m) => m.id === drag.id);
      const part = cur?.parts[cur.parts.length - 1];
      const point = { x: pt.nx, y: pt.ny, radius: part?.points?.[0]?.radius ?? 0.03, hardness: 0.65 };
      updateLastPart({ points: [...(part?.points ?? []), point] });
      return;
    }
    if (drag.kind === "linear" || drag.kind === "radial") {
      updateLastPart({ x1: pt.nx, y1: pt.ny });
    }
  }, [toSourcePoint, updateLastPart, setParam]);

  const onPreviewPointerUp = useCallback(() => {
    if (curveTatRef.current) {
      curveTatRef.current = null;
      return;
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const cur = masksRef.current.find((m) => m.id === drag.id);
    if (cur) rebuildMask(cur.id, { parts: cur.parts });
  }, [rebuildMask]);

  /** 内置预设显示名走 i18n；用户预设直接显示保存时的名字。 */
  const presetLabel = useCallback(
    (p: RawPreset): string =>
      p.nameKey ? ((zh.dialog as Record<string, string>)[p.nameKey] ?? p.name) : p.name,
    [],
  );

  const allPresets = useMemo(
    () => [...BUILTIN_PRESETS, ...userPresets].map((p) => ({
      ...p,
      favorite: favorites.includes(p.name),
    })),
    [userPresets, favorites],
  );

  const applyPreset = useCallback((preset: RawPreset) => {
    if (!st || !layer) return;
    const next = blendParams(st.params, preset.params, presetAmount);
    setWork(setDocAdjust(work, layer.id, { id: "cameraraw", params: next }));
    setPresetMsg(zh.dialog.crApplied.replace("{name}", presetLabel(preset)));
  }, [work, layer, st, presetAmount, presetLabel]);

  const toggleFavorite = useCallback((name: string) => {
    const next = favorites.includes(name)
      ? favorites.filter((n) => n !== name)
      : [...favorites, name];
    setFavorites(next);
    saveFavoriteNames(next);
  }, [favorites]);

  const doSave = useCallback(() => {
    const name = presetName.trim();
    if (!name || !st) {
      setPresetMsg(zh.dialog.crNeedName);
      return;
    }
    const ok = saveUserPreset({ name, params: st.params, amount: presetAmount }, userPresets);
    setUserPresets(loadUserPresets());
    setPresetMsg(ok ? zh.dialog.crSaved.replace("{name}", name) : zh.dialog.crSaveFailed);
    if (ok) setPresetName("");
  }, [presetName, st, userPresets, presetAmount]);

  const doDelete = useCallback((name: string) => {
    deleteUserPreset(name, userPresets);
    setUserPresets(loadUserPresets());
    setPresetMsg(zh.dialog.crDeleted.replace("{name}", name));
  }, [userPresets]);

  const neutral = !masks.length && st
    ? JSON.stringify(st) === JSON.stringify(newAdjustState("cameraraw"))
    : masks.length === 0;

  const cancel = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    previewRef.current(base);
    onClose();
  }, [base, onClose]);

  const apply = useCallback(async () => {
    if (closedRef.current || neutral || developing) return;
    if (rawState && st) {
      setDeveloping(true);
      try {
        const next = await buildRawDoc({ ...st.params });
        if (closedRef.current) return;
        closedRef.current = true;
        onApply(next);
      } catch (e) {
        setRawError(e instanceof Error ? e.message : String(e));
      } finally {
        setDeveloping(false);
      }
      return;
    }
    closedRef.current = true;
    onApply(work);
  }, [work, neutral, onApply, rawState, st, buildRawDoc, developing]);

  const curTab = TABS.find((t) => t.id === tab) ?? TABS[0];
  const selectedMask = masks.find((m) => m.id === selectedMaskId) ?? null;
  const selectedPart = selectedMask?.parts[selectedMask.parts.length - 1] ?? null;
  const presetGroups = useMemo(() => {
    const m = new Map<string, RawPreset[]>();
    for (const p of allPresets) {
      const k = p.category || "我的预设";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(p);
    }
    return Array.from(m.entries());
  }, [allPresets]);

  const renderParam = (id: string, value: number, onChange: (v: number) => void) => {
    const info = PARAM_INFO.get(id);
    if (!info || id === "vignetteStyle" || id === "effectsEnabled" || id === "mixerColor") return null;
    return (
      <div className="cr-param" key={id}>
        <div className="cr-param-head">
          <span className="cr-param-label">{info.label}</span>
          <span className="cr-param-value">
            {Number.isInteger(info.step) ? Math.round(value) : value.toFixed(info.dec ?? 2)}{info.unit ?? ""}
          </span>
        </div>
        <RangeInput
          value={value}
          min={info.min}
          max={info.max}
          step={info.step}
          onChange={onChange}
        />
      </div>
    );
  };

  const effectsOn = (st?.params.effectsEnabled ?? 1) !== 0;
  const renderEnum = (id: string, value: number, onChange: (v: number) => void) => {
    const info = PARAM_INFO.get(id);
    if (!info) return null;
    const keys = id === "mixerColor" ? MIXER_COLORS : VIGNETTE_STYLES;
    return (
      <div className="cr-param" key={id}>
        <div className="cr-param-head">
          <span className="cr-param-label">{info.label}</span>
          <select
            className="cr-param-select"
            value={Math.round(value)}
            onChange={(e) => onChange(Number(e.target.value))}
          >
            {keys.map((key, i) => (
              <option key={key} value={i}>{(zh.dialog as Record<string, string>)[key]}</option>
            ))}
          </select>
        </div>
      </div>
    );
  };

  return (
    <DraggableModal
      id="cameraRaw"
      title="Camera Raw"
      badge="RAW"
      onClose={cancel}
      width={1060}
      height={700}
      minWidth={860}
      minHeight={560}
      footer={
        <>
          <span className="cr-note">
            {rawError ? `${zh.dialog.crRawFailed}${rawError}` : neutral ? zh.dialog.crNeutralHint : zh.dialog.crTunedHint}
          </span>
          <span className="cr-spacer" />
          <button className="btn-ghost" onClick={cancel}>{zh.dialog.cancel}</button>
          <button className="btn-primary" onClick={() => void apply()} disabled={neutral || developing}>
            {developing ? zh.dialog.crDeveloping : zh.dialog.confirm}
          </button>
        </>
      }
    >
      <div className="cr">
        {/* 左：实时预览 + 直方图 + 预设分组 */}
        <div className="cr-left">
          <div className="cr-preview">
            {previewCanvas && (
              <canvas
                ref={previewElRef}
                onPointerDown={onPreviewPointerDown}
                onPointerMove={onPreviewPointerMove}
                onPointerUp={onPreviewPointerUp}
                onPointerCancel={onPreviewPointerUp}
              />
            )}
          </div>
          <MiniHistogram
            source={previewCanvas}
            version={previewVersion}
            height={64}
            showClipping={showClipping}
            onToggleClipping={() => setShowClipping((v) => !v)}
          />
          <div className="cr-presets">
            <div className="cr-presets-head">{zh.dialog.crPresets}</div>
            <div className="cr-preset-groups">
              {presetGroups.map(([category, list]) => (
                <details className="cr-preset-group" key={category} open>
                  <summary>{category}</summary>
                  <div className="cr-presets-list">
                    {list.map((p) => (
                      <span className={`cr-preset${p.builtin ? " is-builtin" : ""}`} key={`${p.builtin ? "b" : "u"}-${p.name}`}>
                        <button
                          className={`cr-preset-star${p.favorite ? " is-on" : ""}`}
                          onClick={() => toggleFavorite(p.name)}
                          title={zh.dialog.crFavTitle}
                        >★</button>
                        <button className="cr-preset-name" onClick={() => applyPreset(p)} title={zh.dialog.crApplyTitle}>{presetLabel(p)}</button>
                        {!p.builtin && (
                          <button className="cr-preset-del" onClick={() => doDelete(p.name)} title={zh.dialog.crDelTitle}>×</button>
                        )}
                      </span>
                    ))}
                  </div>
                </details>
              ))}
            </div>
            <div className="cr-preset-amount">
              <span>{zh.dialog.crPresetAmount}</span>
              <RangeInput value={presetAmount} min={0} max={100} step={1} onChange={setPresetAmount} />
              <span className="cr-param-value">{presetAmount}%</span>
            </div>
            <div className="cr-presets-save">
              <input
                className="cr-preset-input"
                value={presetName}
                placeholder={zh.dialog.crSaveAs}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") doSave(); }}
              />
              <button className="btn-ghost" onClick={doSave}>{zh.dialog.crSave}</button>
            </div>
            {presetMsg && <div className="cr-preset-msg">{presetMsg}</div>}
          </div>
        </div>

        {/* 右：八页签 + 参数滑杆 / 局部蒙版工作区 */}
        <div className="cr-right">
          <div className="cr-tabs" role="tablist">
            {TABS.map((t) => {
              const label = zh.dialog[TAB_LABEL[t.id]];
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={t.id === tab}
                  className={`cr-tab${t.id === tab ? " is-active" : ""}`}
                  onClick={() => setTab(t.id)}
                  title={label}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="cr-params">
            {tab !== "masking" && st && (
              <>
                {tab === "effects" && (
                  <div className="cr-effects-head">
                    <span>{zh.dialog.crEffectsPanel}</span>
                    <button
                      className="cr-mask-eye"
                      title={effectsOn ? zh.dialog.crEffectsOff : zh.dialog.crEffectsOn}
                      onClick={() => setParam("effectsEnabled", effectsOn ? 0 : 1)}
                    >{effectsOn ? "◉" : "○"}</button>
                  </div>
                )}
                {curTab.params.map((id) => {
                  const v = st.params[id] ?? PARAM_INFO.get(id)?.def ?? 0;
                  if (id === "vignetteStyle" || id === "mixerColor") return renderEnum(id, v, (next) => setParam(id, next));
                  return renderParam(id, v, (next) => setParam(id, next));
                })}
              </>
            )}
            {tab === "curve" && (
              <>
                <div className="cr-curve-tools">
                  <span className="cr-curve-channel-label">{zh.dialog.crPcChannel}</span>
                  {[zh.dialog.crPcMaster, "R", "G", "B"].map((label, i) => (
                    <button
                      key={label}
                      className={`cr-curve-channel${(st?.params.curveChannel ?? 3) === i ? " is-active" : ""}`}
                      onClick={() => setParam("curveChannel", i)}
                    >{label}</button>
                  ))}
                  <button
                    className={`cr-curve-tat${curveTat ? " is-active" : ""}`}
                    title={zh.dialog.crPcCurveTat}
                    onClick={() => setCurveTat((v) => !v)}
                  >T</button>
                  <button
                    className="cr-mask-eye"
                    title={(st?.params.curveEnabled ?? 1) !== 0 ? zh.dialog.crEffectsOff : zh.dialog.crEffectsOn}
                    onClick={() => setParam("curveEnabled", (st?.params.curveEnabled ?? 1) !== 0 ? 0 : 1)}
                  >{(st?.params.curveEnabled ?? 1) !== 0 ? "◉" : "○"}</button>
                </div>
                <p className="cr-tab-hint">{curveTat ? zh.dialog.crPcCurveTatHint : zh.dialog.crCurveHint}</p>
              </>
            )}
            {tab === "mixer" && (
              <>
                <p className="cr-tab-hint">{zh.dialog.crMixerHint}</p>
                <div className="cr-pc-head">
                  <span>{zh.dialog.crPointColor}</span>
                  <button
                    className={`cr-pc-picker${pcPicker ? " is-active" : ""}`}
                    aria-pressed={pcPicker}
                    title={pcPicker ? zh.dialog.crPcPickCancel : zh.dialog.crPcPick}
                    onClick={() => setPcPicker((v) => !v)}
                  >⌖</button>
                  {pcSamples.map((s, i) => (
                    <button
                      key={i}
                      className={`cr-pc-swatch${pcIndex === i ? " is-active" : ""}`}
                      style={{ background: `rgb(${s.rgb[0]},${s.rgb[1]},${s.rgb[2]})` }}
                      title={zh.dialog.crPcSelect}
                      onClick={() => setPcIndex(i)}
                      onContextMenu={(e) => { e.preventDefault(); setPointColors(pcSamples.filter((_, k) => k !== i)); }}
                    />
                  ))}
                </div>
                {pcSamples[pcIndex] ? (
                  <div className="cr-pc-body">
                    <div className="cr-pc-field-row">
                      <div
                        className="cr-pc-field"
                        onPointerDown={(e) => beginPcDrag("field", e)}
                        onPointerMove={movePcDrag}
                        onPointerUp={endPcDrag}
                        onPointerCancel={endPcDrag}
                        onLostPointerCapture={endPcDrag}
                      >
                        <span
                          className="cr-pc-dot"
                          style={{
                            left: `${50 + pcSamples[pcIndex].hue / 3.6}%`,
                            top: `${100 - pcSamples[pcIndex].saturation}%`,
                          }}
                        />
                      </div>
                      <div
                        className="cr-pc-lum"
                        onPointerDown={(e) => beginPcDrag("lum", e)}
                        onPointerMove={movePcDrag}
                        onPointerUp={endPcDrag}
                        onPointerCancel={endPcDrag}
                        onLostPointerCapture={endPcDrag}
                      >
                        <span
                          className="cr-pc-lum-dot"
                          style={{ top: `${50 - pcSamples[pcIndex].luminance / 2}%` }}
                        />
                      </div>
                    </div>
                    {(["hue", "saturation", "luminance", "variance", "range"] as const).map((key) => {
                      const labels: Record<string, string> = {
                        hue: zh.dialog.crPcHue,
                        saturation: zh.dialog.crPcSat,
                        luminance: zh.dialog.crPcLum,
                        variance: zh.dialog.crPcVariance,
                        range: zh.dialog.crPcRange,
                      };
                      const min = key === "hue" ? -180 : key === "range" ? 0 : -100;
                      const max = key === "hue" ? 180 : key === "range" ? 100 : 100;
                      return (
                        <div className="cr-param" key={key}>
                          <div className="cr-param-head">
                            <span className="cr-param-label">{labels[key]}</span>
                            <span className="cr-param-value">{Math.round(pcSamples[pcIndex][key])}</span>
                          </div>
                          <RangeInput
                            value={pcSamples[pcIndex][key]}
                            min={min}
                            max={max}
                            step={1}
                            onChange={(v) => patchPointColor(pcIndex, { [key]: v })}
                          />
                        </div>
                      );
                    })}
                    <button
                      className={`cr-pc-visual${pcVisual ? " is-active" : ""}`}
                      onClick={() => setPcVisual((v) => !v)}
                    >{zh.dialog.crPcVisual}</button>
                  </div>
                ) : (
                  <p className="cr-tab-hint">{zh.dialog.crPcEmpty}</p>
                )}
              </>
            )}
            {tab === "grading" && previewCanvas && (
              <div className="cr-grading">
                <p className="cr-tab-hint">{zh.dialog.crGradingHint}</p>
                <HistogramPanel source={previewCanvas} version={previewVersion} />
              </div>
            )}

            {tab === "masking" && (
              <div className="cr-mask-work">
                <div className="cr-mask-create">
                  <div className="cr-mask-create-head">{zh.dialog.crMaskCreate}</div>
                  <div className="cr-mask-tools">
                    {MASK_KINDS.map((kind) => (
                      <button
                        className={`cr-mask-tool${activeTool === kind ? " is-active" : ""}`}
                        key={kind}
                        onClick={() => createMask(kind)}
                        title={(zh.dialog as Record<string, string>)[MASK_LABEL[kind]]}
                      >
                        {(zh.dialog as Record<string, string>)[MASK_LABEL[kind]]}
                      </button>
                    ))}
                  </div>
                  <p className="cr-tab-hint">{zh.dialog.crMaskHint}</p>
                </div>

                <div className="cr-mask-list">
                  {masks.length === 0 && <p className="cr-tab-hint">{zh.dialog.crMaskEmpty}</p>}
                  {masks.map((m) => (
                    <div
                      className={`cr-mask-row${m.id === selectedMaskId ? " is-active" : ""}`}
                      key={m.id}
                      onClick={() => {
                        setSelectedMaskId(m.id);
                        setActiveTool(m.parts[m.parts.length - 1]?.kind ?? null);
                      }}
                    >
                      <MaskThumb alpha={m.alpha} visible={m.visible} />
                      {renamingId === m.id ? (
                        <input
                          className="cr-mask-rename"
                          autoFocus
                          defaultValue={m.name}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={(e) => {
                            patchMask(m.id, { name: e.target.value.trim() || m.name });
                            setRenamingId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                        />
                      ) : (
                        <span className="cr-mask-name">{m.name}</span>
                      )}
                      <button
                        className="cr-mask-eye"
                        title={m.visible ? zh.dialog.crMaskHide : zh.dialog.crMaskShow}
                        onClick={(e) => { e.stopPropagation(); patchMask(m.id, { visible: !m.visible }); }}
                      >{m.visible ? "◉" : "○"}</button>
                      <button
                        className="cr-mask-more"
                        title={zh.dialog.crMaskMenu}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuFor(menuFor === m.id ? null : m.id);
                        }}
                      >⋯</button>
                      {menuFor === m.id && (
                        <div className="cr-mask-menu" onClick={(e) => e.stopPropagation()}>
                          <button onClick={() => { setRenamingId(m.id); setMenuFor(null); }}>{zh.dialog.crMaskRename}</button>
                          <div className="cr-mask-submenu">{zh.dialog.crMaskIntersect}
                            {masks.filter((o) => o.id !== m.id).map((o) => (
                              <button key={o.id} onClick={() => intersectMask(m.id, o.id)}>{o.name}</button>
                            ))}
                          </div>
                          <button onClick={() => duplicateMask(m.id)}>{zh.dialog.crMaskDuplicate}</button>
                          <button onClick={() => patchMask(m.id, { visible: !m.visible })}>
                            {m.visible ? zh.dialog.crMaskHide : zh.dialog.crMaskShow}
                          </button>
                          <button onClick={() => deleteMask(m.id)}>{zh.dialog.crMaskDelete}</button>
                          <button onClick={() => patchMask(m.id, { params: newAdjustState("cameraraw").params })}>
                            {zh.dialog.crMaskReset}
                          </button>
                          <button onClick={deleteAllMasks}>{zh.dialog.crMaskDeleteAll}</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {selectedMask && (
                  <div className="cr-mask-detail">
                    <div className="cr-mask-op-row">
                      <span>{zh.dialog.crMaskAddSubtract}</span>
                      <button
                        className={nextOp === "add" ? "is-active" : ""}
                        onClick={() => setNextOp("add")}
                      >{zh.dialog.crMaskAdd}</button>
                      <button
                        className={nextOp === "subtract" ? "is-active" : ""}
                        onClick={() => setNextOp("subtract")}
                      >{zh.dialog.crMaskSubtract}</button>
                      <button onClick={() => patchMask(selectedMask.id, { invert: !selectedMask.invert }, true)}>
                        {zh.dialog.crMaskInvert}
                      </button>
                    </div>
                    <div className="cr-mask-overlay-row">
                      <label>
                        <input
                          type="checkbox"
                          checked={selectedMask.overlayVisible}
                          onChange={(e) => patchMask(selectedMask.id, { overlayVisible: e.target.checked })}
                        />
                        {zh.dialog.crMaskShowOverlay}
                      </label>
                      <div className="cr-mask-swatches">
                        {OVERLAY_COLORS.map((c) => (
                          <button
                            key={c}
                            className={`cr-mask-swatch${selectedMask.overlayColor === c ? " is-active" : ""}`}
                            style={{ background: c }}
                            title={c}
                            onClick={() => patchMask(selectedMask.id, { overlayColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                    {selectedPart && (selectedPart.kind === "linear" || selectedPart.kind === "radial" || selectedPart.kind === "luminance") && (
                      <div className="cr-mask-part-params">
                        <span>{zh.dialog.crMaskFeather}</span>
                        <RangeInput
                          value={selectedPart.feather ?? 0.2}
                          min={0}
                          max={0.45}
                          step={0.01}
                          onChange={(v) => updateLastPart({ feather: v })}
                        />
                      </div>
                    )}
                    {selectedPart?.kind === "colorRange" && (
                      <div className="cr-mask-part-params">
                        <span>{zh.dialog.crMaskRange}</span>
                        <RangeInput
                          value={selectedPart.tolerance ?? 40}
                          min={0}
                          max={150}
                          step={1}
                          onChange={(v) => updateLastPart({ tolerance: v })}
                        />
                        <span className="cr-param-value">{selectedPart.tolerance ?? 40}</span>
                      </div>
                    )}
                    {selectedPart?.kind === "brush" && selectedPart.points?.length ? (
                      <div className="cr-mask-part-params">
                        <span>{zh.dialog.crMaskBrushSize}</span>
                        <RangeInput
                          value={selectedPart.points[0].radius}
                          min={0.005}
                          max={0.2}
                          step={0.005}
                          onChange={(v) => updateLastPart({
                            points: (selectedPart.points ?? []).map((p) => ({ ...p, radius: v })),
                          })}
                        />
                      </div>
                    ) : null}
                    <div className="cr-mask-local-head">{zh.dialog.crMaskLocalAdjust}</div>
                    <div className="cr-mask-local-grid">
                      {LOCAL_PARAMS.map((id) =>
                        renderParam(
                          id,
                          selectedMask.params[id] ?? PARAM_INFO.get(id)?.def ?? 0,
                          (v) => setMaskParam(selectedMask.id, id, v),
                        ),
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </DraggableModal>
  );
}
