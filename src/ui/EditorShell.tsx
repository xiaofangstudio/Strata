/**
 * 编辑壳（M1）。
 *
 * 四区布局：左侧工具轨（工具直接可见）、中间「选项栏 + 画布视口」、
 * 右侧单列面板（图层 / 通道 / 路径）、底部状态栏；顶部为多文档标签页。
 * 命令面板（Ctrl+K）覆盖全部工具与菜单命令。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { zh } from "../i18n";
import { useTuningState } from "./hooks/useTuningState";
import { currentPrefs } from "../stores/prefs";
import {
  alphaBounds,
  encodeTipMask,
  pixelsToTipMask,
} from "../core/brushImport";
import {
  IMAGE_EXTENSIONS,
  PSD_EXTENSIONS,
  encodePng,
  loadImage,
  decodeImage,
  extOf,
  readFileBytes,
  writeFileBytes,
} from "../engine/image";
import { deleteRecoverySession } from "../engine/sessionRecovery";
import { alignLayersByFeatures } from "../core/featureAlign";
import { mergeAndTone } from "../engine/algos/hdr";
import { seamLabels, multiband, type RoiImage } from "../engine/algos/panoramaBlend";
import { checkPlane, planeFocal, normalizePlane } from "../engine/algos/vanishing";
import { findPhotos } from "../engine/algos/scancrop";
import { subjectSaliencyHit } from "../engine/algos/subject";
import {
  INTENT_LABELS,
  convertDocumentBestEffort,
  iccSoftProofBestEffort,
  profileIdFromIccStructured,
  profileIdFromIcc,
  readEmbeddedProfile,
  type RenderingIntent,
} from "../engine/cms";
import { flattenImageBestEffort } from "../engine/gpuBridge";
import { scheduleGpuDisplay } from "../engine/gpuDisplay";
import {
  zoomSteps,
  startZoom,
  stepZoom,
  flickFromSamples,
  stepFlick,
  pinchMetrics,
  pinchDelta,
  stepHandleAnim,
  handleRadius,
  HANDLE_ANIM_INIT,
  type ZoomAnim,
  type PointerSample,
  type HandleAnim,
  type PinchMetrics,
} from "../engine/motion";
import { quitApp, type AppInfo } from "../core/appInfo";
import {
  activeLayer,
  baseName,
  cloneDoc,
  docFromBitmap,
  docFromBlank,
  nextDocId,
  type StrataDoc,
} from "../core/document";
import {
  addAdjustLayer,
  addLocalGradeLayer,
  applyGradientMask,
  selectLayer,
  applyGradeWindow,
  addFillLayer,
  addLayer,
  addLayerStyle,
  updateLayerStyleAt,
  toggleLayerStyleAt,
  removeLayerStyleAt,
  addMask,
  addMaskFromSelection,
  addMaskFromTransparency,
  setBlend,
  setOpacity,
  setFillOpacity,
  applyAdjustToLayer,
  applyMask,
  canShiftLayer,
  clearLayerStyle,
  clipHasContent,
  clipSize,
  copyLayerStyle,
  copyToClipboard,
  cropDocument,
  cutSelection,
  deleteHiddenLayers,
  deleteSelection,
  duplicateLayer,
  fillSelection,
  fillStrokeOpacity,
  type FillOptions,
  flattenImage,
  grayscaleDocument,
  groupLayers,
  hasStyle,
  invertMask,
  layerViaCopy,
  layerViaCut,
  mergeDown,
  mergeVisible,
  stampVisible,
  moveLayer,
  pasteFromClipboard,
  pasteLayerStyle,
  insertAboveActive,
  placeRaster,
  removeLayers,
  removeLayer,
  removeMask,
  renameLayer,
  resizeCanvas,
  resizeDocument,
  reverseLayerOrder,
  setSelection,
  strokeSelection,
  toggleClip,
  toggleMaskActive,
  translateLayer,
  trimDocumentEdges,
  type TrimBasedOn,
  type TrimEdges,
  ungroupLayers,
  updateLayer,
  addGradientFillLayer,
  addPatternFillLayer,
  applyGlobalLightToStyles,
  backgroundFromLayer,
  bakeStyledLayer,
  clearClipboard,
  colorDecontaminate,
  defringeLayer,
  layerFromBackground,
  layerToSelection,
  removeBlackMatte,
  removeWhiteMatte,
  warpActiveLayer,
  contentAwareScaleDocument,
  rectifyPerspectivePlane,
  convertToSmartObject,
  rasterizeSmartObject,
  newSmartObjectViaCopy,
  convertSmartObjectToLayers,
  replaceLayerSurface,
  replaceLayerMask,
  type StrokePosition,
} from "../core/layerOps";
import { setupRetouch } from "../core/retouchSetup";
import {
  applyFreeTransform,
  applyFreeTransformNumeric,
  flipDocument,
  flipLayer,
  freeTransformNumeric,
  freeTransformSurface,
  initialFreeTransform,
  repeatTransformStep,
  rotateDocument,
  rotateLayerHalf,
  rotateLayerQuarter,
  transformCorners,
  type FreeTransform,
  type FreeTransformNumeric,
} from "../core/transform";
import {
  focusMask,
  growByColor,
  selectionMaskFromHit,
  skyRobustMask,
} from "../core/smartSelect";
import {
  findLayers,
  isolateLayers,
  assignProfile,
  fadeDocument,
  revealAll,
  setColorMode,
  toRgbDocument,
  setLayerSelection,
  applyDataSet,
} from "../core/imageOps";
import ImageOpsDialog, { type ImageOpsKind } from "./components/ImageOpsDialog";
import TextPanel, { type TextPanelTab } from "./components/TextPanel";
import UtilityPanel, { type PanelKind } from "./components/UtilityPanel";
import CompareView, { type CompareLayout } from "./components/CompareView";
import GradePanel, { type GradeOverlayState } from "./components/GradePanel";
import GradeWindowOverlay from "./components/GradeWindowOverlay";
import CropOverlay, { setCropOverlayBox } from "./components/CropOverlay";
import { getCropRatio, setCropRatioDocAspect, subscribeCropRatio } from "./components/cropRatio";
import AdjustDialog from "./components/AdjustDialog";
import RotateCanvasDialog from "./components/RotateCanvasDialog";
import type { CanvasPickCallback, CanvasPickRequest } from "./components/LevelsEditor";
import ColorRangeDialog from "./components/ColorRangeDialog";
import CameraRawDialog from "./components/CameraRawDialog";
import { DEFAULT_FEATHER } from "../core/gradeWindow";
import BrowseDialog from "./components/BrowseDialog";
import ExrDialog from "./components/ExrDialog";
import { CreateDropletDialog, ScriptEventsDialog } from "./components/AutomationDialogs";
import FloatingDoc, { type FloatRect } from "./components/FloatingDoc";
import { applyStackModeToDoc, autoAlignLayers, autoBlendLayers } from "../core/stackOps";
import { applyStackMode, type StackMode } from "../core/stackModes";
import { contentBounds, rectifyQuadSurface } from "../engine/warp";
import { alignLayers, distributeLayers, type AlignEdge, type DistributeEdge } from "../core/arrange";
import { clearSmartFilters, deleteFilterMask, deleteSmartFilter, duplicateSmartFilter, setSmartFilterOptions, toggleFilterMask, toggleSmartFilters } from "../core/filterOps";
import { newSmartInstanceId, updateSmartSource } from "../core/smartObjects";
import { isBlurGallery, type BlurPin } from "../core/blurPins";
import { isArtboard, markArtboard, newArtboard, sliceFromLayer, type SliceRect } from "../core/artboard";
import {
  buildAdjustedDoc,
  cropToContent,
  deleteEmptyLayers,
  fitImageToBounds,
  flattenAllMasks,
  flattenAllStyles,
  placeAsSmart,
} from "../core/batchOps";
import { combineShapes, type CombineOp } from "../core/shapeCombine";
import {
  isLeafDrawable,
  pushLeafPoint,
  snapLeafEnd,
  type LeafPoint,
} from "../core/leafBrush";
import { radialConfigFrom, type RadialPoint } from "../core/radialSymmetry";
import {
  perspectiveFor,
  perspectiveSegments,
  perspectiveThreshold,
  snapToPerspective,
  type PerspectiveState,
} from "../core/perspective";
import { DEFAULT_ONION, onionGhosts, type OnionSettings } from "../core/onionSkin";
import {
  newRecording,
  normalizeRecording,
  pushStrokeEvent,
  recordingDuration,
  type StrokeEvent,
  type StrokeRecording,
} from "../core/strokeRecord";
import { renderRecording } from "../engine/strokeReplay";
import StrokePlaybackPanel from "./components/StrokePlaybackPanel";
import {
  activeVideoLayer,
  deleteFrame,
  duplicateFrame,
  insertBlankFrame,
  makeVideoLayer,
  rasterizeVideoLayer,
  reloadFrame,
  replaceFootage,
  restoreAllFrames,
  restoreFrame,
  setFrameRate,
  setShowAltered,
  isVideoLayer,
  videoSummary,
} from "../core/videoLayer";
import { PROFILE_LABELS } from "../core/colorProfile";
import { buildPdf } from "../core/pdf";
import { encodeGif } from "../engine/gif";
import { loopsToSvg, traceAlphaLoops } from "../core/tracePath";
import { openFileToDoc } from "../engine/openFile";
import { invoke } from "@tauri-apps/api/core";
import { findPhotoRegions } from "../core/photoCrop";
import { CUBE_SIZE, identityLut, lutToCube } from "../core/lut";
import { applyFixes, checkText, ISSUE_LABEL, type Issue } from "../core/proofread";
import { computeHistogram } from "./components/HistogramPanel";
import { schedulePanelTick } from "./panelTick";
import {
  DEFAULT_PROOF,
  applyProof,
  gamutWarning,
  type ProofKind,
  type ProofSettings,
} from "../core/proof";
import {
  activeTextLayer,
  hasText,
  makeTextLayer,
  rasterizeTextLayer,
  textLayerAt,
  textLayerName,
  textOutlineSurface,
  toParagraphText,
  toPointText,
  updateText,
  updateTextSettings,
} from "../core/textLayer";
import { defaultTextState, type TextLayerState } from "../engine/text";
import { definePattern, latestPattern, loadPatterns, patternById, patternList } from "../core/patterns";
import {
  BLEND_MODES,
  STYLE_DEFS,
  STROKE_POSITIONS,
  adjustDef,
  cloneStyle,
  newAdjustState,
  styleDef,
  type AdjustId,
  type AdjustState,
  type BlendId,
  type StrataLayer,
  type StyleId,
  createLayer,
  createGroupLayer,
  createMask,
} from "../core/layer";
import { CONTOUR_PRESETS, contourMapEx, isContourActive } from "../engine/contour";
import {
  deleteContourPreset,
  deleteStylePreset,
  loadContourPresets,
  loadStylePresets,
  saveContourPreset,
  saveStyleDefault,
  saveStylePreset,
  styleDefaultOf,
  type ContourPresetItem,
  type StylePreset,
} from "../core/stylePresets";
import { PATTERN_PRESETS } from "../core/patternPresets";
import { moveReadoutText } from "../core/moveReadout";
import {
  DEFAULT_ADJUST_BRUSH,
  adjustBrushEntry as adjustBrushEntryFor,
  adjustBrushFollowKind,
  adjustBrushRefused,
  adjustBrushTargetLayer,
  buildAdjustBrushDoc,
  type AdjustBrushKind,
  type AdjustBrushSettings,
} from "../core/adjustmentBrush";
import {
  borderSelection,
  cloneSelection,
  combineSelection,
  contractSelection,
  ellipseMask,
  expandSelection,
  featherSelection,
  invertSelection,
  isSelectionEmpty,
  lassoMask,
  rectMask,
  selectAllMask,
  applySelection,
  selectionBounds,
  smoothSelection,
  wandMask,
  type Point,
  type SelectionMask,
  type SelectionMode,
} from "../core/selection";
import {
  DEFAULT_CHANNEL_VIS,
  applyChannelView,
  applyAlphaChannelView,
  type ChannelId,
  type ChannelVis,
} from "../core/channels";
import { autoOn } from "../engine/auto";
import { composeDoc, flattenDoc } from "../engine/compositor";
import { printOneCopySheet } from "../engine/printSheet";
import type { InkOverlay } from "../engine/compositor";
import { composeForDisplay, shrinkSurfaceForDisplay } from "../engine/displayCompose";
import { asRaster } from "../engine/raster";
import { cloneSurface, createSurface, mustCtx, readPixels, writePixels } from "../engine/surface";
import {
  combinePaths,
  fillPathSurface,
  makeDocPath,
  nextPathName,
  pathToSelection,
  selectionToPath,
  strokePathSurface,
} from "../engine/paths";
import { patternTileFor } from "../engine/patternTiles";
import { gaussianBlur } from "../engine/filters/kernels";
import { samplePenPath, type PenPoint } from "../core/penPath";
import {
  newVectorMask,
  normalizeVectorMask,
  vectorMaskActive,
  splitLoopsForMask,
  hitVectorAnchor,
  insertAnchorAt,
} from "../core/vectorMask";
import { rasterizeVectorMask } from "../engine/vectorMask";
import { drawPenStroke } from "../engine/penStroke";
import { blendWithSelection, toBuffer } from "../core/filterOps";
import {
  DEFAULT_BRUSH,
  Stroke,
  floodFill,
  gradientFill,
  pickColor,
  pickColorArea,
  type BrushSettings,
  type GradientStyle,
} from "../engine/paint";
import { DEFAULT_MIXER, MixerStroke, type MixerSettings } from "../engine/mixerBrush";
import { penSampleOf, penPressureOf } from "../engine/pen";
import { curvePressure } from "../engine/input/pressureCurve";
import { penActionFor } from "../engine/input/penButtons";
import { getSampleSize } from "../engine/input/eyedropperSample";
import { perfFloor } from "../engine/input/perfMode";
import {
  velocityEnabled,
  velocityPressure,
  resetVelocityPressure,
  releaseVelocityPressure,
} from "../engine/input/mouseVelocity";
import {
  DEFAULT_RETOUCH,
  RetouchStroke,
  needsSample,
  type RetouchMode,
  type RetouchSettings,
} from "../engine/retouch";
import { SmudgeStroke } from "../engine/smudge";
import {
  DEFAULT_SHAPE,
  constrainEnd,
  drawShape,
  shapeBounds,
  type ShapeKind,
  type ShapePaint,
  type ShapeSettings,
} from "../engine/shapes";
import {
  DEFAULT_TEXT,
  TEXT_FAMILIES,
  WARP_STYLES,
  fontString,
  type TextSettings,
} from "../engine/text";
import {
  TOOL_GROUPS,
  baseTool,
  isAdjustmentBrushTool,
  isRetouchTool,
  isSelectionTool,
  isShapeTool,
  isSmudgeTool,
  isTextTool,
  toolByShortcut,
  toolsInGroup,
  usesBrush,
  type ToolGroupId,
  type ToolId,
} from "../tools/catalog";
import { THEMES, type ThemeMode, type ThemeSkin } from "../stores/theme";
import {
  addCustomBrush,
  normalizeBrush,
  setPrefs,
  toBrushPrefs,
  usePrefs,
  type BrushPrefs,
  type Prefs,
} from "../stores/prefs";
import { clearStoredRecent } from "../stores/recent";
import { useRecentFiles } from "../stores/recent";
import { openUrl } from "@tauri-apps/plugin-opener";
import { APP_VERSION } from "../core/appVersion";
import { fetchLatestRelease, isNewerVersion } from "../core/updateCheck";
import AppMenuBar, { type MenuEntry, type MenuGroup } from "./components/AppMenuBar";
import ContextMenu, { type ContextMenuState } from "./components/ContextMenu";
import {
  appendToGroup,
  buildMenuGroups,
  insertAfterId,
  type MenuResolver,
  type MenuState,
} from "./components/menuCatalog";
import { RAW as MENU_RAW } from "./components/menuCatalog.data";

/**
 * 菜单表里的 accelerator → 命令 id。
 *
 * 菜单右侧一直显示着「Ctrl+I」「Ctrl+L」这些提示，但键盘上按下去过去没有任何
 * 反应（提示是目录里抄来的，分发没人做）。这张表就是补上那根线：菜单里写了什么
 * 快捷键，键盘上就真的能按出什么。冲突按目录顺序先到先得。
 */
function normalizeAccel(text: string): string {
  if (!text) return "";
  const raw = text.replace(/\s+/g, "");
  if (!raw.includes("+")) {
    // 无修饰键：只接受功能键，避免和工具字母键抢
    return /^f\d{1,2}$/i.test(raw) ? raw.toLowerCase() : "";
  }
  let ctrl = false;
  let alt = false;
  let shift = false;
  let key = "";
  for (const part of raw.split("+")) {
    const lo = part.toLowerCase();
    if (lo === "ctrl" || lo === "cmd" || lo === "command" || lo === "⌘") ctrl = true;
    else if (lo === "alt" || lo === "option" || lo === "⌥") alt = true;
    else if (lo === "shift" || lo === "⇧") shift = true;
    else if (part) key = lo;
  }
  if (!key) return "";
  const out: string[] = [];
  if (ctrl) out.push("ctrl");
  if (alt) out.push("alt");
  if (shift) out.push("shift");
  out.push(key);
  return out.join("+");
}

const ACCEL_MAP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  /**
   * 目录里 Ctrl+Alt+P 被两条命令共用：File/Close Others 与 数位板诊断。
   * 前者一按就把其它文档全关掉，代价太大 —— 让给数位板诊断（它正是走这里的那条
   * 键盘专线，见 keydown 里的处理），关闭其它文档留在菜单里点。
   */
  const reserved = new Set(["ctrl+alt+p"]);
  for (const row of MENU_RAW) {
    const [, , shortcut, id] = row;
    if (!shortcut || !id || id === "---") continue;
    const k = normalizeAccel(shortcut);
    if (!k || reserved.has(k) || map.has(k)) continue;
    map.set(k, id);
  }
  return map;
})();

function eventAccel(e: KeyboardEvent): string {
  let key = e.key;
  if (!key || key === "Unidentified") key = e.code || "";
  const lo = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  if (!lo) return "";
  if (!(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)) {
    return /^f\d{1,2}$/.test(lo) ? lo : "";
  }
  const out: string[] = [];
  if (e.ctrlKey || e.metaKey) out.push("ctrl");
  if (e.altKey) out.push("alt");
  if (e.shiftKey) out.push("shift");
  out.push(lo);
  return out.join("+");
}
import {
  probeReelix,
  sendToReelix,
  type ReelixLinkState,
} from "../services/reelixLink";
import BrandMark from "./components/BrandMark";
import CommandPalette, { type Command } from "./components/CommandPalette";
import FilterGallery from "./components/FilterGallery";
import FilterFxDialog from "./components/FilterFxDialog";
import BlurGalleryDialog from "./components/BlurGalleryDialog";
import BlurGalleryOverlay from "./components/BlurGalleryOverlay";
import {
  LoadSelectionDialog,
  SaveSelectionDialog,
} from "./components/ChannelDialogs";
import CalculationsDialog from "./components/CalculationsDialog";
import ContentAwareFillDialog from "./components/ContentAwareFillDialog";
import NewDocumentDialog from "./components/NewDocumentDialog";
import type { NewDocSettings } from "../core/newDocSettings";
import RefineEdgeDialog from "./components/RefineEdgeDialog";
import TrimDialog from "./components/TrimDialog";
import ConditionalModeDialog from "./components/ConditionalModeDialog";
import FitImageDialog from "./components/FitImageDialog";
import ContactSheetDialog, { type ContactSheetOptions } from "./components/ContactSheetDialog";
import SmartFilterBlendDialog from "./components/SmartFilterBlendDialog";
import InterpretFootageDialog from "./components/InterpretFootageDialog";
import { applyConditionalMode } from "../core/conditionalMode";
import type { ColorModeId, ColorModeOptions } from "../core/imageOps";
import { filterDef } from "../engine/filters/defs";
import { alphaChannelsOf, updateAlphaChannelMask } from "../core/channelOps";
import InfoModals, { type InfoModalKind } from "./components/InfoModals";
import ImageSizeDialog from "./components/ImageSizeDialog";
import ExportDialog from "./components/ExportDialog";
import PrintDialog from "./components/PrintDialog";
import PicturePackageDialog from "./components/PicturePackageDialog";
import TextureFitDialog from "./components/TextureFitDialog";
import SkyReplaceDialog from "./components/SkyReplaceDialog";
import NeuralFiltersDialog from "./components/NeuralFiltersDialog";
import { encodeCanvas, formatSpec, suggestFileName, type ExportFormat } from "../engine/exportImage";
import { sendImageToGroma } from "../engine/handoff";
import DraggableModal from "./components/DraggableModal";
import NumericField from "./components/NumericField";
import StyleGradientEditor from "./components/StyleGradientEditor";
import ColorChip from "./components/ColorChip";
import FillDialog, { type FillDialogValue } from "./components/FillDialog";
import SmartSourceDialog from "./components/SmartSourceDialog";
import { Check } from "./components/controls";
import ColorPanel from "./components/ColorPanel";
import LiquifyDialog from "./components/LiquifyDialog";
import PuppetWarpDialog from "./components/PuppetWarpDialog";
import LayersPanel, { LayersFooter } from "./components/LayersPanel";
import HistoryPanel from "./components/HistoryPanel";
import HistogramPanel from "./components/HistogramPanel";
import ScopesPanel from "./components/ScopesPanel";
import NavigatorPanel from "./components/NavigatorPanel";
import PropertiesPanel from "./components/PropertiesPanel";
import RightDock, {
  isDockGroupId,
  loadDockLayout,
  type GroupId as DockGroupId,
  type DockFloatRect,
} from "./components/RightDock";
import OptionsBar from "./components/OptionsBar";
import BrushSettingsPanel from "./components/BrushSettingsPanel";
import { PenDiagnostics } from "./components/PenDiagnostics";
import GuidesPanel from "./components/GuidesPanel";
import BrushGallery from "./components/BrushGallery";
import InfoPanel, { type InfoSnapshot } from "./components/InfoPanel";
import Preferences, { type PrefPage } from "./components/Preferences";
import { parseManifest, type ParsedPlugin } from "../core/pluginHost";
import {
  pluginPermissionLabel,
  registerPlugin,
  unregisterPlugin,
  type LoadedPlugin,
} from "../core/pluginRegistry";
import { runPluginAction } from "../core/pluginRunner";
import { buildPluginMenuGroup } from "./pluginMenu";
import StatusBar from "./components/StatusBar";
import ToolFlyout from "./components/ToolFlyout";
import ToolRail from "./components/ToolRail";
import { capturePointer } from "./pointer";
import "./EditorShell.css";

/* ------------------------------------------------------ 自由变换的手柄几何 */

/**
 * 八个手柄在单位矩形里的位置：0-3 是四角，4-7 是四边中点。
 * 前四项顺序与 transformCorners 一致（左上 → 右上 → 右下 → 左下）。
 */
const FREE_HANDLE_LOCALS: readonly [number, number][] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** 八个手柄的文档坐标（跟着旋转角走）。 */
function freeHandles(t: FreeTransform): Point[] {
  const hw = t.w / 2;
  const hh = t.h / 2;
  const c = Math.cos(t.angle);
  const s = Math.sin(t.angle);
  return FREE_HANDLE_LOCALS.map(([lx, ly]) => ({
    x: t.cx + lx * hw * c - ly * hh * s,
    y: t.cy + lx * hw * s + ly * hh * c,
  }));
}

/** 旋转手柄的文档坐标：顶边中点沿法线朝外推固定屏幕距离。 */
function freeRotateHandle(t: FreeTransform, scale: number): Point {
  const cs = transformCorners(t);
  const midTop = { x: (cs[0].x + cs[1].x) / 2, y: (cs[0].y + cs[1].y) / 2 };
  const gap = FREE_ROTATE_GAP / scale;
  return {
    x: midTop.x + Math.sin(t.angle) * gap,
    y: midTop.y - Math.cos(t.angle) * gap,
  };
}

/** 把文档坐标换算到「以中心为原点、未旋转」的局部坐标。 */
function freeLocal(t: FreeTransform, p: Point): Point {
  const dx = p.x - t.cx;
  const dy = p.y - t.cy;
  const c = Math.cos(t.angle);
  const s = Math.sin(t.angle);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

/** 把局部坐标换算回文档坐标。 */
function freeWorld(t: FreeTransform, l: Point): Point {
  const c = Math.cos(t.angle);
  const s = Math.sin(t.angle);
  return { x: t.cx + l.x * c - l.y * s, y: t.cy + l.x * s + l.y * c };
}

/** 旋转手柄相对顶边中点的屏幕距离（像素） */
const FREE_ROTATE_GAP = 28;
/** 手柄的抓取半径与绘制边长（屏幕像素） */
const FREE_HANDLE_HIT = 12;
const FREE_HANDLE_SIZE = 7;

interface Props {
  /** 全部打开的文档，用于顶部标签页 */
  docs: StrataDoc[];
  /** 当前文档 */
  doc: StrataDoc;
  info: AppInfo | null;
  /** 当前皮肤 id（窗口 > 主题） */
  themeSkin: ThemeSkin;
  /** 选一套主题（皮肤 + 底色） */
  onSetThemeId: (id: ThemeSkin) => void;
  onSelectDoc: (id: string) => void;
  onCloseDoc: (id: string) => void;
  /** 一次关掉全部分档标签（关闭全部文档） */
  onCloseAll: () => void;
  /** 清空当前文档的历史记录（编辑 > 清理） */
  onClearHistory: (id: string) => void;
  /** 打开一份新文档（打开图片 / 打开工程都走这里） */
  onOpenDoc: (doc: StrataDoc) => void;
  /** 落一步可撤销的改动 */
  onCommit: (next: StrataDoc, label: string) => void;
  /** 只改画面、不入栈 */
  onPreview: (next: StrataDoc) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** 历史面板要列的步骤名（从最早到最新，下标与撤销栈一一对应） */
  historyLabels: string[];
  /** 当前停在第几步；-1 表示栈还没建起来 */
  historyIndex: number;
  /** 历史面板点击某一步：直接跳到那一刻 */
  onHistoryJump: (index: number) => void;
  /** 只读地取某个历史步骤的文档状态（编辑 > 渐隐 用） */
  onPeekHistory: (index: number) => StrataDoc | null;
  /** 撤销栈变更计数，仅用于驱动重渲染 */
  revision: number;
  /** 撤销栈当前占用的真实字节数（状态栏「内存」用） */
  historyBytes?: number;
}

type WorkspaceId = "essentials" | "photography" | "painting" | "pixelArt";

const PAD = 56;
const MIN_SCALE = 0.02;
const MAX_SCALE = 16;
const ZOOM_STEP = 1.25;
const MAX_BRUSH = 500;
/** 裁剪框最小边长（像素）；比这更小当作误触，不裁 */
const CROP_MIN = 4;
/** 网格间距（文档像素），与 .editor-grid 的 background-size 一致 */
const GRID_STEP = 64;

const GROUP_LABEL: Record<ToolGroupId, string> = {
  transform: zh.tools.groupTransform,
  select: zh.tools.groupSelect,
  shape: zh.tools.groupShape,
  text: zh.tools.groupText,
  paint: zh.tools.groupPaint,
  retouch: zh.tools.groupRetouch,
  sample: zh.tools.groupSample,
  crop: zh.tools.groupCrop,
  nav: zh.tools.groupNav,
};

/** 形状工具 id → 绘制种类。 */
const SHAPE_KIND: Record<string, ShapeKind> = {
  shapeRect: "rect",
  shapeEllipse: "ellipse",
  shapeLine: "line",
  shapeStar: "star",
  leafPen: "leaf",
  roundedRect: "roundedRect",
  polygon: "polygon",
  customShape: "heart",
  frame: "frame",
};

/**
 * 指针压感：笔用真实压力，鼠标 / 触摸退回 0.5，保证笔触粗细稳定。
 * `usePressure=false` 时一律 0.5 —— 选项条里关掉「压感」就是这条分支。
 */
function pressureFrom(
  ev: {
    pressure?: number;
    pointerType?: string;
    clientX?: number;
    clientY?: number;
    timeStamp?: number;
  },
  usePressure: boolean,
): number {
  /* 没有数位板时鼠标只有 0.5 一个压力值，线画出来是等宽的棍子。
     这里按运笔速度补一笔"笔压"：快画变细、慢画压粗，笔锋才有起落。 */
  if (usePressure && ev.pointerType === "mouse" && velocityEnabled()) {
    const v = velocityPressure(ev.clientX ?? 0, ev.clientY ?? 0, ev.timeStamp ?? performance.now());
    return curvePressure(Math.max(0.0001, v));
  }
  const raw = penPressureOf(penSampleOf(ev), usePressure);
  // 板子原始压力先过用户曲线：PS/Krita 的手感可调就在这一层，0 仍然保持 0
  return raw <= 0 ? raw : curvePressure(raw);
}

/** 修饰键临时接管选区组合方式（松开就回到选项条里选的那一档）。 */
function modeWithMods(shift: boolean, alt: boolean, fallback: SelectionMode): SelectionMode {
  if (shift && alt) return "intersect";
  if (shift) return "add";
  if (alt) return "subtract";
  return fallback;
}

function cursorOf(tool: ToolId, panning: boolean, mode: "tip" | "crosshair" | "system" = "tip"): string {
  if (panning) return "grab";
  switch (tool) {
    case "hand":
      return "grab";
    case "zoom":
      return "zoom-in";
    case "move":
      return "move";
    case "text":
      return "text";
    default:
      // 笔尖光圈模式下其它工具也用十字（画笔类另有自己的光圈浮层）
      return mode === "system" ? "default" : "crosshair";
  }
}

/* ------------------------------------------------------- 一键调整（图像菜单） */

/**
 * 菜单里的对话框式命令重定向到「新建调整图层」：
 * 与 PS 的「图像 > 调整」同源 —— 参数随时可回改、可删。
 */
function preset(id: AdjustId, params: Record<string, number> = {}): AdjustState {
  const s = newAdjustState(id);
  return { ...s, params: { ...s.params, ...params } };
}

/** 项目主页与问题反馈地址（帮助菜单用真实链接，不摆假入口）。 */
const REPO_URL = "https://github.com/xiaofangstudio/starta";
const ISSUES_URL = `${REPO_URL}/issues`;

/**
 * 变换数值栏里的数字输入：输入过程中保留原始文本（负号 / 小数点都能打），
 * 只在失焦或 Enter 时提交，避免边打字边被夹到 1 或 0 的黏手感。
 */
function TransformNumber({
  value,
  min,
  onCommit,
}: {
  value: number;
  min?: number;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        focused.current = false;
        const n = Number(text);
        if (text.trim() !== "" && Number.isFinite(n)) {
          onCommit(min !== undefined ? Math.max(min, n) : n);
        } else {
          setText(String(value));
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setText(String(value));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * 两个 hex 色按 t 混合（0 = a，1 = b）。
 * 用于「双色混色」：落笔颜色里掺进背景色，一支笔就有一深一浅的过渡。
 */
function mixHex(a: string, b: string, t: number): string {
  const rgb = (h: string): [number, number, number] => {
    let s = h.replace("#", "");
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    const n = parseInt(s.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const ca = rgb(a);
  const cb = rgb(b);
  const k = Math.max(0, Math.min(1, t));
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${hex(ca[0] + (cb[0] - ca[0]) * k)}${hex(ca[1] + (cb[1] - ca[1]) * k)}${hex(ca[2] + (cb[2] - ca[2]) * k)}`;
}

/** 标尺主/次刻度在文档坐标里的间隔（按 96 dpi 折算）。 */
function rulerTicks(unit: string): [number, number] {
  if (unit === "cm") return [96 / 2.54, 96 / 25.4];
  if (unit === "mm") return [(96 / 25.4) * 5, 96 / 25.4];
  if (unit === "in") return [96, 12];
  return [100, 10];
}

export default function EditorShell({
  docs,
  doc,
  info,
  themeSkin,
  onSetThemeId,
  onSelectDoc,
  revision,
  onCloseDoc,
  onCloseAll,
  onClearHistory,
  onOpenDoc,
  onCommit,
  onPreview,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  historyLabels,
  historyIndex,
  onHistoryJump,
  onPeekHistory,
  historyBytes = 0,
}: Props) {
  const prefs = usePrefs();
  /** 原生 wheel 监听挂在 mount 时，偏好必须经 ref 读，否则「自然滚动」永远停在旧值。 */
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [toolChoice, setToolChoice] = useState<ToolId>("move");
  /** 工具轨上选中的可能是「别名工具」，真正参与画布交互的始终是内核工具。 */
  const tool = baseTool(toolChoice);
  /* 给事件监听器读最新工具用（wheel / keydown 的闭包比 state 老一帧） */
  const toolLiveRef = useRef<ToolId>(tool);
  toolLiveRef.current = tool;
  const [fg, setFg] = useState("#17171c");
  const [bg, setBg] = useState("#ffffff");
  /** 渐变类型：线性 / 径向 / 角度 / 对称 / 菱形 */
  const [gradientStyle, setGradientStyle] = useState<GradientStyle>("linear");
  /** 渐变反向：把起点色与终点色对调（不动全局前景 / 背景色） */
  const [gradientReverse, setGradientReverse] = useState(false);
  /** 渐变仿色：Bayer 有序抖动打散色带（PS 选项栏同款复选框） */
  const [gradientDither, setGradientDither] = useState(false);
  /** 渐变混合模式与不透明度：把渐变按模式合到原图而不是无脑覆盖 */
  const [gradientBlend, setGradientBlend] = useState("normal");
  const [gradientOpacity, setGradientOpacity] = useState(1);
  // 画笔参数沿用上次的取值（记在偏好设置里），颜色永远跟随前景色。
  //
  // 拖动选项栏滑杆时每一帧都 setBrush 会让整棵编辑壳（菜单树、图层面板、
  // 直方图、画布合成）跟着重渲染，这就是「随便拖个滑块就卡」的元凶。
  // 这里把实时值写在 ref 上，松手那一刻才提交 state；滑杆自己的拇指仍然跟手。
  const [brush, setBrushState] = useState<BrushSettings>(() => ({
    ...DEFAULT_BRUSH,
    ...prefs.brushDefaults,
  }));
  const brushRef = useRef(brush);
  useEffect(() => {
    brushRef.current = brush;
  }, [brush]);
  const setBrush = useCallback(
    (patch: Partial<BrushSettings> | ((b: BrushSettings) => BrushSettings)) => {
      const prev = brushRef.current;
      const next =
        typeof patch === "function"
          ? patch(prev)
          : { ...prev, ...patch };
      brushRef.current = next;
      // 滑杆按下期间 App 会给 body 打 is-tuning；此时只更新 ref。
      // 键盘 / 按钮 / 预设这类离散改动不在 is-tuning 中，直接提交。
      // 选项栏回调几乎都是函数式更新，函数式也必须延迟，否则等于没优化。
      if (document.body.classList.contains("is-tuning")) return;
      setBrushState(next);
    },
    [],
  );
  useEffect(() => {
    const commit = () => setBrushState(brushRef.current);
    window.addEventListener("strata:tuning-commit", commit);
    return () => window.removeEventListener("strata:tuning-commit", commit);
  }, []);
  /** 修饰工具参数（仿制 / 修复 / 模糊 / 锐化 / 减淡 / 加深 / 海绵共用一套） */
  const [retouch, setRetouch] = useTuningState<RetouchSettings>(DEFAULT_RETOUCH);
  /** 涂抹力度 / 角度：和画笔参数分开记，画笔预设换了也不改用户的推挤手感。 */
  const [smudgeStrength, setSmudgeStrength] = useTuningState(60);
  const [smudgeAngle, setSmudgeAngle] = useTuningState(0);
  const [mixerParams, setMixerParams] = useTuningState<MixerSettings>(DEFAULT_MIXER);
  /** 图案图章当前选中的图案；空串表示跟随最新定义的一条。 */
  const [stampPatternId, setStampPatternId] = useState("");
  const stampPatternRef = useRef("");
  const pickStampPattern = (id: string) => {
    stampPatternRef.current = id;
    setStampPatternId(id);
  };
  /** 钢笔描边路径：模拟压力默认开，和 PS「描边路径」勾选一致。 */
  const [penSimulatePressure, setPenSimulatePressure] = useState(true);
  const penPathRef = useRef<PenPoint[]>([]);
  const penPathCursorRef = useRef<Point | null>(null);
  /** 矢量蒙版路径编辑：双击缩略图进入，钢笔工具拖锚点 / Alt+点击删点 */
  const vmEditRef = useRef<{ layerId: string; dragIdx: number; moved: boolean; live: Point | null } | null>(null);
  /** 自由钢笔 / 弯度钢笔：拖出的锚点列，抬笔落成矢量蒙版路径。 */
  const pathDrawRef = useRef<{ tool: ToolId; points: Point[] } | null>(null);
  useEffect(() => {
    const enter = (e: Event) => {
      const id = (e as CustomEvent<{ layerId: string }>).detail?.layerId;
      if (!id) return;
      vmEditRef.current = { layerId: id, dragIdx: -1, moved: false, live: null };
      setToolChoice("pen");
      setToast("矢量蒙版路径编辑：拖锚点移动、Alt+点击删除、空白处点击添加；Esc 退出");
      scheduleRenderRef.current();
    };
    window.addEventListener("strata:vm-edit", enter);
    return () => window.removeEventListener("strata:vm-edit", enter);
  }, []);
  /** 调整画笔：调整类型 / Add-Subtract / 蒙版叠加染色 */
  const [adjustBrush, setAdjustBrush] = useTuningState<AdjustBrushSettings>(DEFAULT_ADJUST_BRUSH);
  /** 形状工具参数（填充 / 描边 / 线宽），矩形 / 椭圆 / 直线共用一套 */
  const [shape, setShape] = useTuningState<ShapeSettings>(DEFAULT_SHAPE);
  /** 自定形状：选项条里选中的那一个图形，默认心形。 */
  const [customShapeKind, setCustomShapeKind] = useState<ShapeKind>("heart");
  /** 形状路径操作：新建 / 合并 / 减去 / 相交 / 排除。后四种直接与当前层 alpha 合成。 */
  const [shapePathOp, setShapePathOp] = useState<"new" | CombineOp>("new");
  /** 自由钢笔 / 弯度钢笔的路径平滑度：越高锚点越少、曲线越顺。 */
  const [pathSmooth, setPathSmooth] = useState(50);
  /** 快速选择：画笔大小（像素），决定采样间距和选区外扩量。 */
  const [quickSelectSize, setQuickSelectSize] = useState(30);
  /** 磁性套索：检测宽度（像素）与边缘对比度门槛（%）。 */
  const [magneticWidth, setMagneticWidth] = useState(10);
  const [magneticContrast, setMagneticContrast] = useState(10);
  /** 仿制 / 修复的取样点（Alt + 单击设定），null 表示还没取样 */
  const [anchor, setAnchor] = useState<Point | null>(null);
  /** 色彩取样器（PS 直方图面板的取样器工具）：最多 9 个，读数随合成更新 */
  const [colorSamplers, setColorSamplers] = useState<{ x: number; y: number; rgb: [number, number, number] }[]>([]);
  const [samplerMode, setSamplerMode] = useState(false);
  const [tolerance, setTolerance] = useTuningState(32);
  /** 魔棒「对所有图层取样」：开着时按合成结果取色，而不是只看当前层 */
  const [sampleAllLayers, setSampleAllLayers] = useState(false);
  /** 通用右键菜单（画布 / 图层面板共用一个浮层） */
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [palette, setPalette] = useState(false);
  const [modal, setModal] = useState<InfoModalKind>(null);
  const [sizeDialog, setSizeDialog] = useState<"image" | "canvas" | null>(null);
  /** 图像 > 裁切（修边）对话框 */
  const [trimOpen, setTrimOpen] = useState(false);
  /** 文件 > 自动：条件模式更改 / 适配图像（都是浮窗，不用原生 prompt） */
  const [conditionalModeOpen, setConditionalModeOpen] = useState(false);
  const [fitImageOpen, setFitImageOpen] = useState(false);
  /** 联系表 II：选完源图像后把版式参数交给浮窗，确定才一次性栅格化 */
  const [contactSheetPaths, setContactSheetPaths] = useState<string[] | null>(null);
  /** 图层 > 智能滤镜 > 混合选项：选中栈内某一支单独改 blend/opacity */
  const [smartFilterBlendIndex, setSmartFilterBlendIndex] = useState<number | null>(null);
  /** 视频 > 解释素材：帧率输入浮窗 */
  const [interpretFootageOpen, setInterpretFootageOpen] = useState(false);
  /** 滤镜库：左侧选滤镜、右侧拖参数，实时预览，确定才落盘进历史 */
  const [gallery, setGallery] = useState(false);
  /** 滤镜参数弹窗：值为滤镜菜单 id（filter.blur.gaussianBlur 等），null 关闭 */
  const [filterFx, setFilterFx] = useState<string | null>(null);
  /** 模糊画廊画布钉点：滤镜 id + 覆盖层需要的钉点/手柄状态（null = 不显示） */
  const [blurGalleryId, setBlurGalleryId] = useState<string | null>(null);
  const [blurPins, setBlurPins] = useState<{
    pins: BlurPin[];
    selected: number;
    showRing: boolean;
    scale: number;
  } | null>(null);
  /** 钉点拖动回调放 ref：几何更新不应触发覆盖层卸载/重挂（会打断 pointer capture） */
  const blurPinsCb = useRef<((pins: BlurPin[], selected: number, commit: boolean) => void) | null>(null);
  const setBlurPinsCb = useCallback(
    (cb: ((pins: BlurPin[], selected: number, commit: boolean) => void) | null) => { blurPinsCb.current = cb; },
    [],
  );
  /** 调整参数弹窗：值为 AdjustId（levels / curves / cameraraw …），null 关闭 */
  const [adjustFx, setAdjustFx] = useState<AdjustId | null>(null);
  /** 图层右键「直接调整此层」点名的目标层；null = 常规菜单入口（作用于活动层语义）。 */
  const [adjustFxTarget, setAdjustFxTarget] = useState<string | null>(null);
  /** 色彩范围对话框：吸管取样 + 容差预览，确定才落选区 */
  const [colorRangeOpen, setColorRangeOpen] = useState(false);
  const [cameraRawOpen, setCameraRawOpen] = useState(false);
  /** 上一次应用的滤镜 id（滤镜 > 上次滤镜）。 */
  const lastFilterRef = useRef<string | null>(null);
  /** 上一次自由变换的相对参数（编辑 > 变换 > 再次 / 再次并复制）。 */
  const lastTransformRef = useRef<{
    sx: number;
    sy: number;
    dAngle: number;
    flipH: boolean;
    flipV: boolean;
    dx?: number;
    dy?: number;
  } | null>(null);
  /** 任意角度旋转对话框（角度，度）。 */
  const [rotateDialog, setRotateDialog] = useState<{ angle: string } | null>(null);
  const [casDialog, setCasDialog] = useState<{ w: string; h: string } | null>(null);
  /** 灭点（平面矫正）：四个角的文档坐标 + 输出尺寸，全部按字符串存，方便输入中途为空 */
  const [vpDialog, setVpDialog] = useState<{ q: string[]; w: string; h: string } | null>(null);
  /** 图像菜单里需要参数的对话框（颜色模式 / 应用图像 / 陷印 / 测量…） */
  const [imageOps, setImageOps] = useState<ImageOpsKind | null>(null);
  /** 选择 > 查找图层 的查询串 */
  const [findQuery, setFindQuery] = useState<string | null>(null);
  /** 分析 > 标尺工具：当前量出的一段（文档坐标） */
  const [measureLine, setMeasureLine] = useState<{
    x0: number; y0: number; x1: number; y1: number;
  } | null>(null);
  /** 分析 > 计数工具：已打的编号点（文档坐标） */
  const [counters, setCounters] = useState<{ x: number; y: number }[]>([]);
  /** 标尺拖动的起点（起笔时记下，move 时持续更新终点） */
  const measureStartRef = useRef<{ x: number; y: number } | null>(null);
  /** 标尺的轴限制：free = 任意角度，x / y = 只量水平 / 垂直（PS 标尺工具选项条） */
  const [measureAxis, setMeasureAxis] = useState<"free" | "x" | "y">("free");
  /** 离开标尺工具就收掉测量线，避免黄线留在画面上挡视线 */
  useEffect(() => {
    if (tool !== "ruler") {
      setMeasureLine(null);
      measureStartRef.current = null;
    }
  }, [tool]);
  /** 切文档时清掉上一份文档的量测线与计数点 */
  useEffect(() => {
    setMeasureLine(null);
    measureStartRef.current = null;
    setCounters([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);
  /** 计数工具的标记颜色与直径（都只影响浮层，不进像素） */
  const [countColor, setCountColor] = useState("#ffd166");
  const [countSize, setCountSize] = useState(9);
  /**
   * 移动工具的「自动选择」：按下时按像素命中挑层，而不是死守图层面板里选中的那层。
   * PS 默认开；关掉之后移动工具只搬当前活动层。
   */
  const [autoSelectLayer, setAutoSelectLayer] = useState(true);
  /** 自动选择在这次拖拽里挑中的层（pointerup 用它落库，避免 state 还没提交导致搬错层） */
  const autoPickRef = useRef<string | null>(null);
  /** 四点变形对话框（四个角的 X/Y 百分比）。 */
  const [quadDialog, setQuadDialog] = useState<{
    mode: "skew" | "distort" | "perspective" | "warp";
    v: string[];
  } | null>(null);
  /** 液化：面板内自己拖着涂，确定才把形变后的像素写回图层 */
  const [liquify, setLiquify] = useState(false);
  const [puppet, setPuppet] = useState<"similarity" | "affine" | "arap" | null>(null);
  /** 视图 > 网格：纯装饰浮层，不影响像素，也不进历史 */
  const [showGrid, setShowGrid] = useState(false);
  /* ---------------- 视图：像素长宽比 / 屏幕模式 / 显示开关 ---------------- */
  /** 显示用像素长宽比（1 = 方形像素）。只影响显示，不改像素。 */
  const [pixelAspect, setPixelAspect] = useState(1);
  /** 是否启用长宽比校正（关掉则按方形像素显示） */
  const [aspectCorrection, setAspectCorrection] = useState(false);
  const [screenMode, setScreenMode] = useState<"standard" | "fullscreenMenu" | "fullscreen">(
    "standard",
  );
  const [showLayerEdges, setShowLayerEdges] = useState(false);
  /** 视图 > 显示：教程截图里的独立开关，各自只管自己那一层浮层，
   *  不再共用「额外内容」总开关或参考线开关（那是带入口的假功能）。 */
  const [showSelectionEdges, setShowSelectionEdges] = useState(true);
  const [showBrushPreview, setShowBrushPreview] = useState(true);
  const [showCanvasGuides, setShowCanvasGuides] = useState(true);
  const [showArtboardGuides, setShowArtboardGuides] = useState(true);
  const [showSlicesOverlay, setShowSlicesOverlay] = useState(true);
  const [showCountersOverlay, setShowCountersOverlay] = useState(true);
  const [pixelArtPreview, setPixelArtPreview] = useState(false);
  const [viewFlipped, setViewFlipped] = useState(false);
  const [snapLayers, setSnapLayers] = useState(false);
  const [snapSlices, setSnapSlices] = useState(false);
  const [slicesLocked, setSlicesLocked] = useState(false);
  const [slicePreview, setSlicePreview] = useState<SliceRect[] | null>(null);
  /** 校样：色盲模拟（CSS feColorMatrix）+ 校样开关 */
  const [proof, setProof] = useState<"none" | "protanopia" | "deuteranopia">("none");
  const [proofOn, setProofOn] = useState(false);
  /* ---------------- 校样（视图 > 校样设置 / 校样颜色 / 色域警告） ---------------- */
  const [proofSet, setProofSet] = useState<ProofSettings>(DEFAULT_PROOF);
  const [proofActive, setProofActive] = useState(false);
  const [gamutOn, setGamutOn] = useState(false);
  /** 32 位预览的显示补偿（曝光档 + 伽马），纯显示 */
  const [preview32, setPreview32] = useState({ on: false, exposure: 0, gamma: 1 });
  const [preview32Dialog, setPreview32Dialog] = useState(false);
  /** 显示开关：注释 / 目标路径 */
  const [showNotes, setShowNotes] = useState(true);
  const [showTargetPath, setShowTargetPath] = useState(true);
  /** 变形时的网格 / 钉子显示（视图 > 显示 > 网格 / 编辑钉） */
  const [showWarpMesh, setShowWarpMesh] = useState(true);
  const [showWarpPins, setShowWarpPins] = useState(true);
  const [extrasDialog, setExtrasDialog] = useState(false);
  const [patternPreviewOn, setPatternPreviewOn] = useState(false);
  /** 图案预览用的数据 URL（只在开关打开时算一次） */
  const patternPreviewUrl = useMemo(() => {
    if (!patternPreviewOn) return null;
    const p = latestPattern();
    return p ? p.toDataURL("image/png") : null;
  }, [patternPreviewOn]);
  const proofCanvasRef = useRef<HTMLCanvasElement | null>(null);
  /** 当前图层内容外接框（「显示图层边缘」用；只在开关打开时算） */
  const layerEdges = useMemo(() => {
    if (!showLayerEdges) return null;
    const l = doc.layers.find((x) => x.id === doc.activeLayerId);
    if (!l || l.kind !== "pixel") return null;
    return contentBounds(l.surface);
  }, [showLayerEdges, doc.layers, doc.activeLayerId]);
  /** 参考线按落点归属：落在画板矩形内的是「画板参考线」，其余是「画布参考线」。
   *  两个显示开关因此各有真实作用，而不是共用同一个 showGuides。 */
  const artboardBoxes = useMemo(
    () => doc.layers.filter((l) => isArtboard(l) && l.artboard).map((l) => l.artboard!),
    [doc.layers],
  );
  const guideInArtboardX = (v: number) =>
    artboardBoxes.some((b) => v >= b.x && v <= b.x + b.w);
  const guideInArtboardY = (v: number) =>
    artboardBoxes.some((b) => v >= b.y && v <= b.y + b.h);
  /** 视图 > 标尺：同上，只是刻度条 */
  const [showRulers, setShowRulers] = useState(false);
  /** 视图 > 参考线：标尺里拖出来的对齐线，与网格同属「看」的浮层 */
  const [showGuides, setShowGuides] = useState(true);
  /** 视图 > 锁定参考线：锁定后参考线不可拖动 / 删除 */
  const [guidesLocked, setGuidesLocked] = useState(false);
  /** 参考线本体（文档坐标，像素）：x 是竖线、y 是横线 */
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  /** 视图 > 额外内容（Ctrl+H）：总开关，关掉时网格与参考线一并隐藏 */
  const [extras, setExtras] = useState(true);
  /** 视图 > 像素网格：高倍缩放时的逐像素格子 */
  const [showPixelGrid, setShowPixelGrid] = useState(false);
  /** 视图 > 对齐（吸附）：拖动选区 / 裁剪时贴着参考线与画布边 */
  const [snapOn, setSnapOn] = useState(true);
  const [snapGuides, setSnapGuides] = useState(true);
  const [snapBounds, setSnapBounds] = useState(true);
  /** 对齐到网格（视图 > 对齐到 > 网格） */
  const [snapGrid, setSnapGrid] = useState(false);
  /** 透视绘图辅助：灭点导线只作视图提示，端点吸附由绘制管线执行 */
  const [perspective, setPerspective] = useTuningState<PerspectiveState>(() =>
    perspectiveFor("off", 1, 1),
  );
  /** 洋葱皮：纯视图状态，切帧 / 开关都不写进文档，也不进撤销历史 */
  const [onion, setOnion] = useState<OnionSettings>(DEFAULT_ONION);
  /** 绘制过程录制 / 回放：录制真实事件，回放只画临时画布 */
  const [playbackOpen, setPlaybackOpen] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recording, setRecording] = useState<StrokeRecording | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  /** 新建参考线对话框；pos 以字符串保存，方便输入中间态 */
  const [guideDialog, setGuideDialog] = useState<{ axis: "x" | "y"; pos: string } | null>(null);
  /** 填充对话框：来源（颜色 / 图案）、图案、混合模式、不透明度、保留透明区域 */
  const [fillDialog, setFillDialog] = useState<FillDialogValue | null>(null);
  /** 描边对话框：宽度 / 颜色 / 位置 / 不透明度，数字字段用字符串保存输入中间态 */
  const [strokeDialog, setStrokeDialog] = useState<{
    width: string;
    color: string;
    position: StrokePosition;
    opacity: string;
  } | null>(null);
  /** 重命名图层对话框：id 锁定目标图层，name 保存输入中间态 */
  const [renameDialog, setRenameDialog] = useState<{ id: string; name: string } | null>(null);
  /** 智能对象「编辑源内容」窗口：锁实例 id，保存时广播到全部同 id 实例 */
  const [smartSourceEdit, setSmartSourceEdit] = useState<{ instanceId: string } | null>(null);
  /** 新建参考线版面：按行列自动铺线，字段用字符串保存输入中间态 */
  const [layoutDialog, setLayoutDialog] = useState<{
    cols: string;
    rows: string;
    colGutter: string;
    rowGutter: string;
    margin: string;
    clear: boolean;
  } | null>(null);
  /** 智能参考线：拖动时贴出尺寸标注，并与画布中线 / 参考线拉出对齐提示 */
  const [smartGuides, setSmartGuides] = useState(true);
  /** Tab 沉浸模式：收起工具轨 / 选项栏 / 面板坞 / 状态栏，只留画布 */
  const [hidePanels, setHidePanels] = useState(false);
  /** 视口尺寸（导航器面板要拿它画视口框），由 ResizeObserver 跟踪 */
  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });
  /** 面板帧号走模块级广播：只唤醒真正需要的面板，不重渲染整棵编辑壳。 */
  const [prefsOpen, setPrefsOpen] = useState(false);
  /** 增效工具只在会话内存在；权限确认后才注册，关掉软件即失效。 */
  const [plugins, setPlugins] = useState<LoadedPlugin[]>([]);
  const [pendingPlugin, setPendingPlugin] = useState<{
    path: string;
    parsed: ParsedPlugin;
  } | null>(null);
  /** 偏好设置当前停在哪一页（Edit > Preferences 的各条目直接指过来） */
  const [prefsPage, setPrefsPage] = useState<PrefPage>("general");
  /** 编辑 > 渐隐：输入保留百分比 */
  const [fadeDialog, setFadeDialog] = useState<string | null>(null);
  /** 编辑 > 查找和替换文字（作用于图层名） */
  const [findDialog, setFindDialog] = useState<{ find: string; replace: string } | null>(null);
  /** 编辑 > 预设 > 导出/导入 */
  const [presetDialog, setPresetDialog] = useState(false);
  /** 编辑 > 菜单：自定义要显示哪些顶级菜单 */
  const [menusDialog, setMenusDialog] = useState(false);
  /** 色彩配置：settings / assign / convert 三种用法共用一套面板 */
  const [profileDialog, setProfileDialog] = useState<"settings" | "assign" | "convert" | null>(null);
  /** 窗口 > 排列：浮动文档窗口（应用内，可拖可缩） */
  const [floating, setFloating] = useState<{ id: string; rect: FloatRect }[]>([]);
  /** 窗口 > 排列：多文档对比视图 */
  const [compareLayout, setCompareLayout] = useState<CompareLayout | null>(null);
  /** 编辑 > 检查拼写：问题列表 */
  const [proofread, setProofread] = useState<{ layerId: string; issues: Issue[] } | null>(null);
  /** 变形网格的拆分粒度（编辑 > 变换 > 拆分变形） */
  const [warpGrid, setWarpGrid] = useState<{ cols: number; rows: number }>({ cols: 1, rows: 1 });
  /** 文件 > 脚本 > 统计 */
  const [statsDialog, setStatsDialog] = useState<{
    pixels: number;
    mean: string;
    median: string;
    r: string;
    g: string;
    b: string;
  } | null>(null);
  /** 文件 > 文件简介 */
  const [infoDialog, setInfoDialog] = useState<{ title: string; author: string; desc: string } | null>(
    null,
  );
  /** 辅助面板（窗口 > 面板） */
  const [utilPanel, setUtilPanel] = useState<PanelKind | null>(null);
  /** 信息面板要显示的指针坐标（只在信息面板打开时更新） */
  const [cursorDoc, setCursorDoc] = useState<{ x: number; y: number } | null>(null);
  /** 工具轨 / 选项栏可见性（窗口 > 面板 > 工具 / 选项） */
  const [showToolRail, setShowToolRail] = useState(true);
  const [showOptionsBar, setShowOptionsBar] = useState(true);
  /** 图层样式：混合选项 / 全局光 / 缩放效果 */
  const [styleDialog, setStyleDialog] = useState<"blend" | "light" | "scale" | null>(null);
  /** 图层样式浮窗当前选中的左列表项：混合选项 / 样式参数 / 等高线子项 / 纹理子项 */
  const [styleSel, setStyleSel] = useState<{
    kind: "blend" | "style" | "contour" | "texture";
    id: string;
  }>({
    kind: "blend",
    id: "",
  });
  /** 左列表里展开的样式（显示等高线 / 纹理子项） */
  const [styleExpanded, setStyleExpanded] = useState<Set<string>>(() => new Set());
  const [styleAngle, setStyleAngle] = useState("120");
  const [styleScale, setStyleScale] = useState("100");
  /** 图层样式库：命名预设 + 各效果的「设置为默认值」（落 localStorage） */
  const [stylePresetOpen, setStylePresetOpen] = useState(false);
  const [stylePresetName, setStylePresetName] = useState("");
  const [stylePresets, setStylePresets] = useState<StylePreset[]>([]);
  const [contourPresets, setContourPresets] = useState<ContourPresetItem[]>([]);

  /** 自定等高线编辑：拖动中的色标序号 + 载入预设的名称 */
  const contourDragRef = useRef<number | null>(null);
  const [contourLoadName, setContourLoadName] = useState("");

  const refreshStylePresets = useCallback(() => {
    setStylePresets(loadStylePresets());
    setContourPresets(loadContourPresets());
  }, []);

  const openStylePresetDialog = useCallback(() => {
    refreshStylePresets();
    setStylePresetName("");
    setStylePresetOpen(true);
  }, [refreshStylePresets]);
  /** 文字面板停在哪一页 */
  const [textPanel, setTextPanel] = useState<TextPanelTab | null>(null);
  /** 弯曲文字对话框 */
  const [warpTextDialog, setWarpTextDialog] = useState<{ warp: string; amount: string } | null>(null);
  const [profilePick, setProfilePick] = useState<NonNullable<StrataDoc["profile"]>>("srgb");
  /** 真 ICC 转换的 rendering intent 与黑点补偿（色彩设置对话框） */
  const [profileIntent, setProfileIntent] = useState<RenderingIntent>(1);
  const [profileBpc, setProfileBpc] = useState(true);

  // 偏好里的「视图外观」直接落到根节点：棋盘格大小 + 界面密度。
  // 放根节点而不是局部，弹窗、侧栏、画布才会一起跟着变。
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--checker-size", `${prefs.checkerSize}px`);
    root.classList.toggle("is-compact", prefs.density === "compact");
  }, [prefs.checkerSize, prefs.density]);

  // 图案库：启动时把上次存的图案解回内存（异步，失败静默跳过）
  useEffect(() => {
    loadPatterns();
  }, []);

  /**
   * 校样渲染：把合成结果按校样设置重算一遍，画到一张覆盖层画布上。
   *
   * 为什么是「覆盖层」而不是改主画布：主画布是合成器的产物，每次重绘都会覆盖；
   * 校样是纯显示效果，盖在上面最省事，也不会污染任何像素。
   *
   * 性能：只在「文档变化 / 校样设置变化 / 缩放变化」时重算，不跟帧循环走。
   * 超大文档（> 4M 像素）按 2048 边长降采样校样 —— 反正是预览，缩放本来就是模糊的。
   */
  useEffect(() => {
    const wantProof = proofActive && proofSet.kind !== "none";
    const wantTone = preview32.on && (preview32.exposure !== 0 || preview32.gamma !== 1);
    const canvas = proofCanvasRef.current;
    if (!canvas) return;
    if (!wantProof && !wantTone && !gamutOn) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    let cancelled = false;
    // 「自定义校样」走真 ICC：六项差距里 iccSoftProof 原本是写好了零调用的死代码，
    // 现在接进实时预览；其余校样类型保持原来的矩阵路径，性能不受影响。
    const useIccProof = wantProof && proofSet.kind === "custom";
    const timer = setTimeout(async () => {
      if (cancelled) return;
      const src = canvasRef.current;
      if (!src) return;
      const w = src.width;
      const h = src.height;
      if (w === 0 || h === 0) return;
      const maxSide = 2048;
      const k = Math.min(1, maxSide / Math.max(w, h));
      const pw = Math.max(1, Math.round(w * k));
      const ph = Math.max(1, Math.round(h * k));
      const stage = createSurface(pw, ph);
      const sctx = mustCtx(stage);
      sctx.imageSmoothingQuality = "medium";
      sctx.drawImage(src, 0, 0, pw, ph);
      const img = sctx.getImageData(0, 0, pw, ph);
      let buf: { data: Uint8ClampedArray; width: number; height: number } = {
        data: img.data,
        width: pw,
        height: ph,
      };
      let iccCtx: Parameters<typeof gamutWarning>[2] = undefined;
      if (useIccProof) {
        const from = doc?.profile ?? "srgb";
        const output = proofSet.customSpace ?? "srgb";
        const r = await iccSoftProofBestEffort(
          buf.data,
          pw,
          ph,
          from,
          output,
          1,
          true,
          { threshold: proofSet.warningThreshold },
        );
        if (cancelled) return;
        // 把异步算好的真 ICC 结果包成同步回调交给 applyProof（同一帧同一份像素）。
        iccCtx = {
          srcProfile: from,
          dstProfile: output,
          intent: 1,
          bpc: true,
          transform: (pixels) =>
            pixels.length === r.proofPixels.length ? r.proofPixels : null,
          outOfGamutMask: r.outOfGamutMask,
        };
        if (!r.usedIcc && r.fallbackReason) {
          // 明确回退，不静默：控制台留痕，界面仍给结果。
          console.info(`[Strata CMS] 已回退矩阵近似：${r.fallbackReason}`);
        }
      }
      if (wantProof || wantTone) {
        buf = applyProof(buf, wantProof ? proofSet : { ...DEFAULT_PROOF }, {
          exposure: wantTone ? preview32.exposure : 0,
          gamma: wantTone ? preview32.gamma : 1,
        }, iccCtx);
      }
      if (gamutOn) {
        // 色域警告叠在校样结果上；有真 ICC 掩码时按掩码判定，不用 CMYK 往返近似。
        buf = gamutWarning(buf, proofSet, iccCtx).buf;
      }
      canvas.width = pw;
      canvas.height = ph;
      const pctx = mustCtx(canvas);
      pctx.putImageData(new ImageData(new Uint8ClampedArray(buf.data), pw, ph), 0, 0);
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [proofActive, proofSet, gamutOn, preview32, doc, scale]);
  /** 画笔设置面板（F5）：一个面板里容纳 PhotoCraft 的全部笔刷 section */
  const [brushPanelOpen, setBrushPanelOpen] = useState(false);
  /** 数位板诊断（Ctrl+Alt+P）：采样率 / 延迟 / 压感 / 倾斜，无板也能跑虚拟板自检 */
  const [penDiagOpen, setPenDiagOpen] = useState(false);
  /** 光标最后位置：信息面板 200ms 轮询用，不进 React 状态 */
  const lastPointerRef = useRef({ x: 0, y: 0, inside: false });
  /** 按住 R：临时变成"旋转视图"工具，拖动画布即转（Shift 吸附 15°） */
  const rotToolRef = useRef(false);
  const rotToolDragRef = useRef<{ a0: number; rot0: number } | null>(null);
  /** 右侧面板坞的开关：由「窗口 > 颜色 / 属性 / 图层 / 历史」直接控制。 */
  const [dockOpen, setDockOpen] = useState<Record<DockGroupId, boolean>>(() => {
    const def: Record<DockGroupId, boolean> = {
      grade: false,
      props: true,
      color: true,
      layers: true,
      history: false,
      navigator: false,
      histogram: false,
      scopes: false,
      info: false,
      guides: false,
      brushes: false,
    };
    try {
      if (!currentPrefs().rememberDock) return def;
      const raw = localStorage.getItem("strata.dock.open");
      if (!raw) return def;
      const saved = JSON.parse(raw) as Record<string, unknown>;
      const out = { ...def };
      for (const k of Object.keys(def) as DockGroupId[]) {
        if (typeof saved[k] === "boolean") out[k] = saved[k] as boolean;
      }
      return out;
    } catch {
      return def;
    }
  });
  useEffect(() => {
    if (!prefs.rememberDock) return;
    try {
      localStorage.setItem("strata.dock.open", JSON.stringify(dockOpen));
    } catch {
      /* 存不了就只在本次会话生效 */
    }
  }, [dockOpen, prefs.rememberDock]);
  /** 面板顺序 / 拆离状态：工作区保存恢复时也带上，Dock 自己负责持久化。 */
  const [dockOrder, setDockOrder] = useState<DockGroupId[]>(() => loadDockLayout().order);
  const [dockDetached, setDockDetached] = useState<Partial<Record<DockGroupId, DockFloatRect>>>(
    () => loadDockLayout().detached,
  );

  /**
   * 当前正在编辑的调色层 = **选中的那个**。
   *
   * 以前会"退回第一张调色层"，结果是：用户选中别的图层时，面板和画布手柄
   * 还挂在另一层上 —— 一拖就改到了没选中的地方。现在只认选中的层，
   * 想改哪个就在图层面板点哪个（点回来手柄立刻出现，随时可继续改）。
   */
  const gradeLayer = useMemo(() => {
    const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
    return cur && cur.kind === "adjust" && cur.adjust?.id === "grade" ? cur : null;
  }, [doc.layers, doc.activeLayerId]);

  /**
   * 钢笔逐点绘制中的临时状态（还没闭合，所以不进文档）。
   * 点回起点 / 双击 / 回车 = 闭合；Esc = 放弃。
   */
  const [penDraw, setPenDraw] = useState<{
    layerId: string;
    points: { x: number; y: number }[];
    cursor: { x: number; y: number } | null;
  } | null>(null);
  const penCursorRef = useRef<{ x: number; y: number } | null>(null);
  const penRafRef = useRef(0);

  /** 光标跟随用 rAF 合并 —— 否则每动一下鼠标就整壳重渲染一遍。 */
  const movePenCursor = useCallback((p: { x: number; y: number } | null) => {
    penCursorRef.current = p;
    if (penRafRef.current) return;
    penRafRef.current = requestAnimationFrame(() => {
      penRafRef.current = 0;
      setPenDraw((st) => (st ? { ...st, cursor: penCursorRef.current } : st));
    });
  }, []);

  /** 点「钢笔」：建一个空点集的调色层，进入绘制状态。 */
  const startPen = useCallback(() => {
    const next = addLocalGradeLayer(doc, "poly");
    onCommit(next, "新建钢笔范围");
    setPenDraw({ layerId: next.activeLayerId, points: [], cursor: null });
  }, [doc, onCommit]);

  /** 闭合：点够 3 个就把折线变成范围（最后一段自动连回起点 = 最短闭合）。 */
  const closePen = useCallback(() => {
    const st = penDraw;
    setPenDraw(null);
    if (!st || st.points.length < 3) return;
    onCommit(
      applyGradeWindow(doc, st.layerId, {
        kind: "poly",
        points: st.points,
        feather: DEFAULT_FEATHER,
      }),
      "钢笔范围",
    );
  }, [penDraw, doc, onCommit]);

  /** 文档里全部调色层（没选中任何一层时，面板把它们列出来供点选）。 */
  const gradeAll = useMemo(
    () => doc.layers.filter((l) => l.kind === "adjust" && l.adjust?.id === "grade"),
    [doc.layers],
  );

  /** 调色台报上来的「一级 / 二级」档位（只管档位，不管总览开关）。 */
  const [gradeOverlay, setGradeOverlay] = useState<GradeOverlayState>({
    level: "primary",
  });

  /**
   * 「全部线框」总览开关由**编辑壳**持有。
   * 它是独立于一级/二级档位的显示开关：唯一职责就是把文档里所有二级范围
   * 的蚂蚁线一起叠到画布上，不切层、不跳一级、不调参数，也永远不会回一级。
   * 放在编辑壳里是为了面板重挂载时状态不丢（本地 state 一丢就是「点了没反应」）。
   */
  const [gradeShowAll, setGradeShowAll] = useState(false);
  /** 用户主动切到一级时收起总览：一级是整张画面调色，不该残留二级线框。 */
  useEffect(() => {
    if (gradeOverlay.level === "primary") setGradeShowAll(false);
  }, [gradeOverlay.level]);

  /**
   * 画布上要画的范围线框。
   *
   * 用户实测反馈的规则：
   *  · 点「全部线框」→ **无条件**叠出所有带范围且可见的二级层，与档位无关；
   *  · 总览关着时，二级默认只画当前层那一圈（可拖手柄）；
   *  · 切到一级 → 总览自动收起，一块二级线框都不画；
   *  · 总览里非当前层只读（只画轮廓），当前层排最后压在最上面，手柄才点得到。
   */
  const gradeOverlays = useMemo(() => {
    const usable = (l: (typeof gradeAll)[number]) =>
      Boolean(l.window) && l.visible !== false;
    if (gradeShowAll) {
      const others = gradeAll.filter((l) => l.id !== gradeLayer?.id && usable(l));
      const cur = gradeLayer && usable(gradeLayer) ? [gradeLayer] : [];
      return [...others, ...cur];
    }
    if (!gradeLayer || gradeOverlay.level !== "secondary") return [];
    return usable(gradeLayer) ? [gradeLayer] : [];
  }, [gradeLayer, gradeAll, gradeOverlay.level, gradeShowAll]);

  const { items: recentItems, push: pushRecent, clear: clearRecent } = useRecentFiles();
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [spaceDown, setSpaceDown] = useState(false);
  /** 是否正在编辑蒙版（画笔落在蒙版上而不是图层像素上） */
  const [maskEdit, setMaskEdit] = useState(false);
  /** 快速蒙版：开着时红宝石膜盖在画面上，画笔直接改临时蒙版（Q 切换） */
  const [quickMask, setQuickMask] = useState(false);
  const qmRef = useRef<HTMLCanvasElement | null>(null);
  const qmTintRef = useRef<HTMLCanvasElement | null>(null);
  /**
   * 通道视图：哪些原色参与合成 + 当前单独查看哪个通道。
   * 与蒙版编辑态一样属于「看」而不是「改」—— 一个像素都不动、不进历史，
   * 切文档时一并复位，免得换一份图还停在偏色的画面上。
   */
  const [channelVis, setChannelVis] = useState<ChannelVis>(DEFAULT_CHANNEL_VIS);
  const [activeChannel, setActiveChannel] = useState<ChannelId>("rgb");
  /** 正在灰度查看的 Alpha 通道 id（null = 没在看）；与上面同一套「只看不改」逻辑 */
  const [viewAlpha, setViewAlpha] = useState<string | null>(null);
  /**
   * 通道绘画的回显掩码：正在 Alpha 通道上落笔时，present 的灰度视图改用
   * 这张「原 mask + 本笔笔迹」的副本，抬笔落库后清空。纯 ref，不触发渲染。
   */
  const alphaViewMaskRef = useRef<HTMLCanvasElement | null>(null);
  /** 图层 / 通道 / 路径页签（「窗口 > 通道」等菜单真切页签） */
  const [layersPanelTab, setLayersPanelTab] = useState<"layers" | "channels" | "paths">("layers");
  /** 路径页当前选中的路径（"__work" = 工作路径）。只影响屏幕高亮，不进文档。 */
  const [activePathId, setActivePathId] = useState<string | null>(null);
  /** 路径页的多选集合（Ctrl / ⌘ 点击累加），布尔运算要两条以上 */
  const [pathSel, setPathSel] = useState<string[]>([]);
  /** 通道对话框：存储选区 / 载入选区 / 通道运算，null = 关闭 */
  const [saveSelOpen, setSaveSelOpen] = useState(false);
  const [loadSelOpen, setLoadSelOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [cafOpen, setCafOpen] = useState(false);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  /** 选区组合方式（选项条的四态：新建 / 添加 / 减去 / 交叉） */
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("new");
  /** 羽化半径（像素），矩形 / 椭圆 / 套索用 */
  const [feather, setFeather] = useTuningState(0);
  /** 魔棒是否只取与落点相连的一片 */
  const [contiguous, setContiguous] = useState(true);
  /** 是否正在拉选区 / 裁剪框（驱动蚂蚁线浮层的动画只在拖动时开动） */
  const [selDragging, setSelDragging] = useState(false);
  /** 多边形套索：已落的顶点（文档坐标）；null 表示还没开始画 */
  const [polyPts, setPolyPts] = useState<{ x: number; y: number }[] | null>(null);
  /**
   * 多边形套索的「橡皮筋」端：光标当前位置（文档坐标）。
   *
   * 用 ref 而不是 state —— 覆盖层的绘制本来就是 RAF 循环，读 ref 就能逐帧跟上，
   * 不必每动一下鼠标就重渲染整个编辑壳。
   */
  const polyHoverRef = useRef<{ x: number; y: number } | null>(null);
  const polyModeRef = useRef<SelectionMode>("new");
  /** 是否正在拖绘形状（驱动形状浮层的动画只在拖动时开动） */
  const [shapeDragging, setShapeDragging] = useState(false);
  /** 文字工具参数（字体 / 字号 / 行距 / 对齐 / 加粗斜体） */
  const [textSet, setTextSet] = useTuningState<TextSettings>(() => ({
    ...DEFAULT_TEXT,
    size: prefs.typeSize,
  }));
  /**
   * 正在输入的文本框：落点在文档坐标，value 是当前输入的内容。
   * 文字不改图层模型 —— 确认的一瞬间整段栅格化成像素，之后与画笔画的没两样，
   * 混合模式 / 图层样式 / 蒙版 / 选区全都照旧生效。
   */
  const [textEdit, setTextEdit] = useState<{
    x: number;
    y: number;
    value: string;
    /** 有值表示在编辑已有的文本层 */
    layerId?: string;
  } | null>(null);
  /** 是否处于自由变换态（浮层画手柄框、Enter 应用 / Esc 取消） */
  const [freeActive, setFreeActive] = useState(false);
  /** 自由变换的数值栏：属性面板里的宽 / 高 / 角度 / 翻转，改完立即反映到浮层 */
  const [freeNumeric, setFreeNumeric] = useState<FreeTransformNumeric | null>(null);

  /** 把浮层里的精确数值同步到数值栏（松手时调用，拖动全程不重渲染整壳）。 */
  const syncFreeNumeric = useCallback(() => {
    const t = freeTRef.current;
    if (!t) {
      setFreeNumeric(null);
      return;
    }
    setFreeNumeric(freeTransformNumeric(t));
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** 1:1 的合成结果（文档原生分辨率）。屏幕呈递与取色都读它，不读显示画布。 */
  const compRef = useRef<HTMLCanvasElement | null>(null);

  /**
   * 拖动中的「预览文档」——**不进 React 状态**。
   *
   * 以前拖滑杆每移动一次就 setDocs 一次，等于每一帧都把整个编辑壳（近万行）
   * 连同图层面板、调色台、直方图全部重渲染一遍 —— 这才是"所有滑块都卡"的元凶。
   * 预览只挂在 ref 上，画布每帧现读，React 一次都不用动。
   * 松手 / 撤销 / 打开文件这类**真的落库**的动作才更新 doc。
   */
  const previewDocRef = useRef<StrataDoc | null>(null);

  /**
   * 色阶三点吸管的「下一次画布点击」接管器。普通吸管工具改前景色，这个只服务
   * 参数窗里的黑/灰/白场按钮；一次性消费，取完立刻归还给正常工具。
   */
  const levelPickRef = useRef<CanvasPickCallback | null>(null);
  const requestLevelPick = useCallback<CanvasPickRequest>((cb) => {
    levelPickRef.current = cb;
  }, []);

  /**
   * 平移的「实时值」与舞台元素。
   *
   * 平移时每帧 setPan 会让整个编辑壳重渲染一次 —— 拖起来就是一格一格的。
   * 现在拖动过程只改 CSS 变量（--pan-x / --pan-y），DOM 直接重合成，
   * React 完全不知道这回事；松手才 setPan 让状态对齐。
   */
  const panLiveRef = useRef({ x: 0, y: 0 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panRafRef = useRef(0);
  /** 滚轮 / 双指连续手势结束后才把实时值同步回 React，避免每帧重渲染整棵编辑壳。 */
  const panCommitRef = useRef(0);
  const zoomCommitRef = useRef(0);
  const scheduleRenderRef = useRef<() => void>(() => {});

  /**
   * 显示合成的缩放比例（与 render 里同一套算法）。
   *
   * 屏幕上的合成结果现在按视图分辨率缩过了 —— 所以凡是**按文档坐标去读它像素**
   * 的地方（吸管取色）都得先乘这个系数，否则会取到偏左上的一块。
   */
  const viewDispScale = useMemo(
    () => Math.min(1, Math.max(0.06, scale * (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1))),
    [scale],
  );

  /**
   * 全分辨率的合成结果（按需生成）。
   *
   * 魔棒 / 魔棒橡皮要拿合成结果去 **生成选区蒙版**，尺寸必须等于文档尺寸 ——
   * 拿缩小版去算会得到一张缩小的选区，贴到文档上直接错位。
   * 这类操作是"点一下"级别的频率，现合成一次完全来得及。
   */
  const fullCompRef = useRef<HTMLCanvasElement | null>(null);
  const fullComposite = useCallback((): HTMLCanvasElement | null => {
    const w = doc.width;
    const h = doc.height;
    if (!w || !h) return null;
    let c = fullCompRef.current;
    if (!c || c.width !== w || c.height !== h) {
      c = createSurface(w, h);
      fullCompRef.current = c;
    }
    return composeDoc(doc, c);
  }, [doc]);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  /**
   * 拖动图层的预览专用：这一层的「显示比例缩略图」缓存 + 按显示尺寸的暂存画布。
   * 拖动期间源画布不变，缩略图只缩一次；每帧只搬缩略图，不再碰整幅文档像素。
   */
  const moveSmallRef = useRef<{
    src: HTMLCanvasElement;
    s: number;
    out: HTMLCanvasElement;
    /** 有选区时被搬走的那块像素（缩略图）；空 = 整层搬 */
    cut?: HTMLCanvasElement;
    /** 选区的身份：换了选区块，挖空与抠块都得重做 */
    sel?: HTMLCanvasElement | null;
    maskEdit?: boolean;
    /** 蒙版不随图层移动（见 translateLayer），缩一份整段拖拽复用即可 */
    maskSrc?: HTMLCanvasElement;
    maskOut?: HTMLCanvasElement;
  } | null>(null);
  const moveScratchRef = useRef<HTMLCanvasElement | null>(null);
  /** 落笔中的墨迹层（comp 分辨率），每帧整幅重贴，抬笔后丢弃 */
  const inkLayerRef = useRef<HTMLCanvasElement | null>(null);
  const inkPrevRef = useRef(false);
  /** 本帧要叠的墨迹；null = 这一帧没有墨迹可叠 */
  const inkInfoRef = useRef<InkOverlay | null>(null);
  /** 这一笔已经合成过底图了吗（同一次落笔只整档合成一次） */
  const inkStrokeRef = useRef<unknown>(null);
  /**
   * 一次拖拽期间**锁定**的合成比例档位。
   *
   * 自适应降档会在拖动中随帧耗时上下跳，dispScale 一变，按尺寸建立的缓存
   * （comp 合成画布、图层缩略图、移动暂存画布）就全部失效，等于每帧把整幅
   * 24MP 表面重缩一次 —— 文字层这种整幅透明大画布尤其明显，越卡越降档、
   * 越降档越重建，形成恶性循环。按下时取一次档位，整段拖动固定用它。
   */
  const moveCapRef = useRef<number | null>(null);
  /**
   * 落笔期间锁定的合成档位。
   *
   * 增量贴图那条快路径只在「落笔第一帧」合成一次底图，之后每帧只往上贴新笔尖。
   * 如果中途自适应降档把 dispScale 改了，comp 会按新尺寸重建（内容为空），
   * 而快路径看到 stroke 没变就不再合成 —— 表现就是「一落笔，之前画的全没了，
   * 连背景都变成透明格子」。档位在按下时取一次，整笔固定用它。
   */
  const strokeCapRef = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  /** 正在拖动的参考线：axis 是线的方向（"x" 竖线 / "y" 横线），from 是被拖那条的下标 */
  const guideDragRef = useRef<{ axis: "x" | "y"; index: number; pos: number } | null>(null);
  /** 从标尺往画布里拉新参考线的进行态 */
  const rulerDragRef = useRef<{ axis: "x" | "y" } | null>(null);
  /** 标尺拖线时指针是否已经进入画布（没进就松手 = 不创建） */
  const rulerInsideRef = useRef(false);
  /** 面板帧节流：直方图 / 导航器最多 250ms 刷新一次 */
  const lastPanelRef = useRef(0);
  /** 正在进行的笔画；抬笔前只做回显，不进图层 */
  const strokeRef = useRef<Stroke | null>(null);
  /** 正在进行的修饰笔画（仿制 / 修复 / 模糊 / 锐化 / 减淡 / 加深 / 海绵），同样是抬笔才落库 */
  const retouchRef = useRef<RetouchStroke | null>(null);
  const smudgeRef = useRef<SmudgeStroke | null>(null);
  /** 混合器画笔的进行态：Alt 吸材质，落笔逐点混合沉积 */
  const mixerStrokeRef = useRef<MixerStroke | null>(null);
  const mixerLoadedRef = useRef<string | null>(null);
  /**
   * 调整画笔的进行态：笔迹落在调整层的蒙版上，不碰任何图层像素。
   * doc 是这一笔开始时的工作文档（新层时已含新层），baseMask 是原始蒙版副本，
   * 预览只叠 stroke.buffer，抬笔才一次落库 —— 与画笔同一套「不跳变」口径。
   */
  const adjustPaintRef = useRef<{
    doc: StrataDoc;
    layerId: string;
    baseMask: HTMLCanvasElement;
    subtract: boolean;
    stroke: Stroke;
    created: boolean;
  } | null>(null);
  /** 连续两笔记住的调整层：不改 activeLayerId，靠它续画同一张蒙版 */
  const adjustTargetRef = useRef<string | null>(null);
  /** 预览中的蒙版副本，供叠加染色读取（不进文档） */
  const adjustPreviewMaskRef = useRef<HTMLCanvasElement | null>(null);
  const adjustTintRef = useRef<HTMLCanvasElement | null>(null);
  const adjustFollowedRef = useRef<string | null>(null);
  /** 拖拽起点（文档坐标） */
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  /** 平移起点（屏幕坐标） */
  const panRef = useRef<{ x: number; y: number } | null>(null);
  /* ---- 画布动效：缓动缩放 / 惯性平移 / 双指手势 / 变换手柄反馈 ---- */
  const zoomAnimRef = useRef<ZoomAnim | null>(null);
  const zoomRafRef = useRef<number | null>(null);
  /** 动画中的实时倍率（scale state 每帧也会更新，但连续手势要读这个更准） */
  const zoomLiveRef = useRef(1);
  const panSamplesRef = useRef<PointerSample[]>([]);
  const flickRafRef = useRef<number | null>(null);
  const touchPtsRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchPrevRef = useRef<PinchMetrics | null>(null);
  const multiTouchRef = useRef(false);
  /** 视图旋转（度，实时值）：双指夹角变化映射到这里，抬手后保持（不改像素）。 */
  const rotLiveRef = useRef(0);
  /** 视图角度也存一份 state：状态栏要显示当前角度，ref 不会触发渲染。 */
  const [viewRot, setViewRot] = useState(0);
  /** Shift 直线锁定：按住期间 onMove 不喂轨迹点，终点严格=按下点，两点必成线。 */
  const lineLockRef = useRef(false);
  /** 上一笔的落点（抬笔时记录），Shift+单击 从这里连直线。 */
  const lastPaintPointRef = useRef<Point | null>(null);
  const handleAnimRef = useRef<HandleAnim>(HANDLE_ANIM_INIT);
  const lastPaintRef = useRef(0);
  /** 动效档位从 :root 读（App 写入），off 时所有插值瞬时收敛 */
  const motionMode = (): string => document.documentElement.dataset.motion ?? "full";
  const gradRef = useRef<{
    from: { x: number; y: number };
    to: { x: number; y: number };
  } | null>(null);
  const gradPreviewRafRef = useRef(0);
  const moveRef = useRef({ dx: 0, dy: 0 });
  /** 正在拖的选区框 / 裁剪框；抬笔前只画浮层，不动文档 */
  const selRef = useRef<{
    tool:
      | "marquee"
      | "ellipse"
      | "lasso"
      | "magneticLasso"
      | "quickSelect"
      | "crop"
      | "artboard"
      | "slice";
    a: Point;
    b: Point;
    points: Point[];
    /** 落笔那一刻定下的组合方式（抬笔时修饰键可能已经松了） */
    mode: SelectionMode;
  } | null>(null);
  /** 切片选择工具：正在拖的切片下标与抓取点。 */
  const sliceDragRef = useRef<{ index: number; grab: Point; box: SliceRect } | null>(null);
  /** 正在拖绘的形状；抬笔前只画浮层，不动文档 */
  const shapeRef = useRef<ShapePaint | null>(null);
  /**
   * 已经松开、但还没确认的裁剪框（doc 坐标）。
   *
   * PS 的裁剪是「拖出框 → 松手不裁 → 拖八个手柄继续调 → Enter 才裁」。
   * 以前这里松手就立刻落库，框根本没法再调，用户只能撤销重拖。
   */
  const cropHoldRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  /** 正在拖的裁剪框：整体挪 or 拖某个手柄 */
  const cropDragRef = useRef<{
    mode: "move" | "resize";
    /** 0..7 = 左上 / 上 / 右上 / 右 / 右下 / 下 / 左下 / 左 */
    handle: number;
    box: { x: number; y: number; w: number; h: number };
    grab: Point;
  } | null>(null);
  /**
   * 同时更新裁剪框的 ref（命中判定用）与 SVG 覆盖层的小仓库（显示用）。
   * 覆盖层单独订阅，所以拖手柄时只有它自己重渲染，编辑壳不动。
   */
  const setCropBox = useCallback((b: { x: number; y: number; w: number; h: number } | null) => {
    cropHoldRef.current = b;
    setCropOverlayBox(b);
  }, []);
  /** 柳叶笔的原始轨迹；Shift 吸附只改末端那一点，不能把吸附结果累进采样里。 */
  const leafRawRef = useRef<LeafPoint[]>([]);
  /**
   * 当前自由变换的参数；null 表示没在变换。
   * 拖动时只改这个 ref 并 scheduleRender()，不进 React 状态 ——
   * 与笔画 / 选区同一套「拖动不重渲染」的做法，手柄才跟得住手。
   */
  const freeTRef = useRef<FreeTransform | null>(null);
  /** 正在拖的自由变换：哪个手柄、按下时的起始参数与抓取点 */
  const freeDragRef = useRef<{
    mode: "move" | "scale" | "rotate";
    /** scale 用：手柄序号 0-7 */
    handle: number;
    start: FreeTransform;
    grab: Point;
  } | null>(null);
  /** 洋葱皮幽灵帧：独立画在主画布下方，不进像素管线 */
  const ghostRef = useRef<HTMLCanvasElement | null>(null);
  /** 回放临时画布：画在主画布上方、浮层下方，不接指针事件 */
  const playbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordingRef = useRef<StrokeRecording | null>(null);
  const strokeIdRef = useRef(0);
  const recordStartRef = useRef(0);
  const playheadRef = useRef(0);
  /** 蚂蚁线与裁剪框的浮层画布 */
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  /**
   * 径向对称中心：拖动时只更新 ref，由浮层 rAF 现读现画；松手才写回画笔选项。
   * 只有十字准星附近十几像素会抢指针，不挡正常落笔。
   */
  const radialCenterRef = useRef<RadialPoint | null>(null);
  const radialDragRef = useRef(false);
  useEffect(() => {
    if (!radialDragRef.current) radialCenterRef.current = brush.radialCenter ?? null;
  }, [brush.radialCenter]);
  /** 透视辅助：拖动灭点时只走 ref，松手写回 state；导线和吸附都读同一份 */
  const perspectiveRef = useRef<PerspectiveState>(perspective);
  const vpDragRef = useRef<number | null>(null);
  useEffect(() => {
    if (vpDragRef.current === null) perspectiveRef.current = perspective;
  }, [perspective]);
  /** 跟随光标（笔尖圆圈 / 吸管取样环）：纯 DOM，直接改样式，不走 React 状态 */
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const cursorRingRef = useRef<HTMLDivElement | null>(null);
  const cursorSwatchRef = useRef<HTMLSpanElement | null>(null);
  const cursorHexRef = useRef<HTMLSpanElement | null>(null);
  /** 吸管是否按住不放（按住时连续取色，像 PS 一样拖着扫） */
  const pickingRef = useRef(false);
  /** 每份文档各自的缩放 / 平移 / 旋转，切标签页时还原。 */
  const views = useRef(
    new Map<string, { scale: number; pan: { x: number; y: number }; rotation: number }>(),
  );
  /**
   * 首次打开一份文档时置为「fit 的目标缩放」：在 scale state 追上来之前，
   * 视图缓存一律写这个目标值，绝不让初始的 1 顶掉适应窗口的结果
   * （否则重挂载 / StrictMode 会把画面读回 100%）。
   */
  const pendingFitRef = useRef<number | null>(null);

  const docId = doc.id;
  const docW = doc.width;
  const docH = doc.height;

  /*
   * 深浅不再是独立开关，直接由主题决定（窗口 > 主题）。
   * 这里算一份只读的 mode 给对话框当初始值：内置主题（default）跟随系统。
   */
  const themeMode: ThemeMode = (() => {
    const def = THEMES.find((t) => t.id === themeSkin);
    if (def?.base === "dark") return "dark";
    if (def?.base === "light") return "light";
    const dark =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)")?.matches === true;
    return dark ? "dark" : "light";
  })();

  /**
   * 路径浮层：把路径页选中的每一条路径都画成一根 SVG 线叠在画布上。
   *
   * 为什么不走位图预览：路径是矢量，缩放后仍要细而清；而且面板里换一条路径
   * 就得立刻反映，位图还要重画一张整幅画布。这里只算 `d` 字符串。
   * 多选时全部画出来 —— 不然做布尔运算时看不到自己选的是哪几条。
   */
  const pathOverlayDs = useMemo(() => {
    const ids = pathSel.length > 0 ? pathSel : activePathId ? [activePathId] : [];
    const out: { key: string; d: string }[] = [];
    for (const id of ids) {
      const vm =
        id === "__work"
          ? doc.workPathVector
          : (doc.paths ?? []).find((p) => p.id === id)?.path;
      if (!vm || vm.mode !== "path" || vm.points.length < 2) continue;
      const seg = (pts: PenPoint[]) => {
        // 由选区/字形描出来的环自带几百个拐点，再按 12 段插值会膨胀成几万个点，
        // 十几万字符的 `d` Chromium 画不出来（路径在列表里有、画布上却没有）。
        const dense = pts.length > 64 ? pts : samplePenPath(pts, 8);
        if (dense.length < 2) return "";
        const body = dense.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L");
        return `M${body}${vm.closed ? "Z" : ""}`;
      };
      const d = [seg(vm.points), ...(vm.holes ?? []).map(seg)].join("");
      if (d) out.push({ key: id, d });
    }
    return out;
  }, [activePathId, pathSel, doc.workPathVector, doc.paths]);

  /** 视图旋转是 ref（拖动每帧直写 DOM），改完必须顺手存进当前文档的视图缓存。 */
  const setViewRotation = useCallback(
    (deg: number) => {
      rotLiveRef.current = ((deg % 360) + 360) % 360;
      setViewRot(rotLiveRef.current);
      // 旋转视图只改变量，不重渲染整壳：立刻把角度写回舞台的 CSS 变量
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(".editor-stage");
        el?.style.setProperty("--view-rot", `${rotLiveRef.current}deg`);
      });
      const prev = views.current.get(docId);
      if (prev) views.current.set(docId, { ...prev, rotation: rotLiveRef.current });
    },
    [docId],
  );

  /* ---------------------------------------------------------------- 视图 */

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return false;
    // 应用刚起来的那一帧视口还没量出宽高：此时算出来的 k 会是 0，
    // 硬套上去画布就停在 100% 且不合成（用户看到满屏棋盘格）。直接放弃，交给补帧。
    if (vp.clientWidth < 2 || vp.clientHeight < 2) return false;
    const k = Math.min(
      (vp.clientWidth - PAD) / docW,
      (vp.clientHeight - PAD) / docH,
    );
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, k));
    // 同步把实时缩放 ref、CSS 变量一起写掉：只 setScale 的话，随后 pan 那条
    // effect 会用还没更新的 zoomLiveRef 把 --zoom-scale 写回旧值，画布纹丝不动。
    zoomLiveRef.current = next;
    stageRef.current?.style.setProperty("--zoom-scale", String(next));
    pendingFitRef.current = next;
    setScale(next);
    panLiveRef.current = { x: 0, y: 0 };
    setPan({ x: 0, y: 0 });
    views.current.set(docId, { scale: next, pan: { x: 0, y: 0 }, rotation: rotLiveRef.current });
    scheduleRenderRef.current();
    return true;
  }, [docW, docH, docId]);

  /**
   * 缩放的实时值走 ref + CSS 变量，连续滚轮 / 捏合期间一次 React 重渲染都不做。
   * 停手 120ms 才提交 scale state，供状态栏、坐标换算与面板读取。
   */
  const zoom = useCallback((next: number) => {
    const v = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    zoomLiveRef.current = v;
    stageRef.current?.style.setProperty("--zoom-scale", String(v));
    scheduleRenderRef.current();
    window.clearTimeout(zoomCommitRef.current);
    zoomCommitRef.current = window.setTimeout(() => setScale(v), 120);
  }, []);

  /**
   * 屏幕模式。三种模式在 Tauri 里都落到窗口 fullscreen 上：
   * - 标准：退出全屏
   * - 带菜单栏全屏 / 全屏：进入全屏（菜单栏是我们自己的 UI，全屏后仍在）
   * 浏览器里（非 Tauri 环境）没有窗口 API，直接忽略并把状态记下来。
   */
  const applyScreenMode = useCallback(
    async (mode: "standard" | "fullscreenMenu" | "fullscreen") => {
      setScreenMode(mode);
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().setFullscreen(mode !== "standard");
      } catch {
        /* 非 Tauri 环境：只改状态 */
      }
      setToast(
        mode === "standard"
          ? "标准屏幕模式"
          : mode === "fullscreenMenu"
            ? "全屏（保留菜单栏）"
            : "全屏模式",
      );
    },
    [],
  );

  // 活动图层没有蒙版、或切到别的文档时，退出蒙版编辑态
  useEffect(() => {
    if (!activeLayer(doc)?.mask) setMaskEdit(false);
  }, [doc]);

  // 切文档时退出蒙版编辑态，通道视图也回到完整彩色（视图态跟着文档走）
  useEffect(() => {
    setMaskEdit(false);
    setChannelVis(DEFAULT_CHANNEL_VIS);
    setActiveChannel("rgb");
    setViewAlpha(null);
    // 参考线属于视图状态：换文档时一并清空，免得 A 图的参考线跑到 B 图上
    setGuides({ x: [], y: [] });
  }, [docId]);

  /** 视口尺寸跟踪：导航器画视口框要用（缩放窗口 / 开关面板时都会变） */
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  /** 通道页回调：只改视图状态，不碰文档、不入历史。 */
  const pickChannel = useCallback((vis: ChannelVis, active: ChannelId) => {
    setChannelVis(vis);
    setActiveChannel(active);
    // 切到颜色通道视图时，顺手退出 Alpha 通道灰度查看（两者互斥）
    setViewAlpha(null);
  }, []);

  /* -------------------------------------------------------------- 画面渲染 */

  /** 这一帧开始的时刻：状态栏的慢帧读数要用。 */
  const frameStartRef = useRef(0);
  /** GPU 显示复算的代次；过期结果一律丢弃，不能覆盖更新的画面。 */
  const gpuGenerationRef = useRef(0);
  /** GPU 任务结束后补排一帧：让被 busy 跳过的最后一次修改也能吃到 GPU 结果。 */
  const gpuSettleRef = useRef<(() => void) | null>(null);
  /** 异步命令提交时锁定文档对象引用，避免 await 期间编辑被旧快照整体覆盖。 */
  const latestDocRef = useRef(doc);
  latestDocRef.current = doc;

  const render = useCallback(() => {
    frameStartRef.current = performance.now();
    adjustPreviewMaskRef.current = null;
    /**
     * 这一帧要画的文档。
     *
     * 拖动滑杆时的"预览"不再写进 React 状态（那会让带近万行的编辑壳每帧重渲染
     * 一次，滑杆直接从"跟手"变成"卡死"）。预览挂在这个 ref 上，画布每帧现读 ——
     * 松手、撤销、任何真正落库的动作才会更新 doc。
     */
    const pv = previewDocRef.current;
    const docNow =
      pv && pv.id === doc.id && pv.width === doc.width && pv.height === doc.height ? pv : doc;
    const c = canvasRef.current;
    if (!c) return;

    const act = activeLayer(docNow);
    const stroke = strokeRef.current;
    // 防御：任何把 stroke 清掉的路径（Esc / 丢捕获 / 切工具）都要顺手放开档位锁，
    // 否则整档画质会永远停在落笔时的低比例。
    if (!stroke && strokeCapRef.current !== null) strokeCapRef.current = null;
    const rt = retouchRef.current;
    const smudge = smudgeRef.current;
    const mixer = mixerStrokeRef.current;
    const moving = moveRef.current;
    const offset = moving.dx !== 0 || moving.dy !== 0;

    /**
     * 显示合成的缩放比例 = 视图缩放 × 设备像素比，上限 1。
     *
     * 缩小时按这个比例合成（像素数按 scale² 下降），放大时夹到 1 走全分辨率。
     * 屏幕上本来也只显示这么多像素 —— 降采样不损画质，却省掉绝大部分计算。
     * 导出仍然走 composeDoc 全分辨率，与本路径互不影响。
     */
    /**
     * 交互中额外把合成比例压到 55%。
     *
     * 「按视图比例合成」解决了缩小视图下的浪费，但 100% 视图下比例本来就是 1 ——
     * 而大图上 100% 依然要算整幅。拖动期间稍微降一档，停手 300ms 补齐全质量。
     */
    // 拖图层期间用按下时锁定的档位；落笔期间同样锁定，否则底图会被重建清空
    const cap =
      strokeCapRef.current ??
      moveCapRef.current ??
      (interactingRef.current ? CAP_STEPS[capIdxRef.current] : 1);
    // 实时缩放读 ref：连续滚轮 / 捏合时 state 还没提交，但画面必须跟手。
    const dispScale = Math.min(
      cap,
      Math.max(0.06, zoomLiveRef.current * (window.devicePixelRatio || 1)),
    );
    const compW = Math.max(1, Math.round(docW * dispScale));
    const compH = Math.max(1, Math.round(docH * dispScale));

    let slot = compRef.current;
    if (!slot || slot.width !== compW || slot.height !== compH) {
      slot = createSurface(compW, compH);
      compRef.current = slot;
      /*
       * 合成画布尺寸变了（缩放 / 档位变化）就等于内容作废。
       * 若正好在落笔中，下一帧必须重新合成底图；整笔墨迹每帧都整幅重贴，
       * 所以画笔不会缺一截。
       */
      if (inkStrokeRef.current) {
        inkStrokeRef.current = null;
        inkPrevRef.current = false;
        inkLayerRef.current = null;
      }
    }
    const comp = slot;

    /**
     * 呈递一帧到屏幕。
     *
     * 显示画布的 backing store 必须等于「设备像素数」：在高 DPI（Windows
     * 常见的 125% / 150%）或任何非整数缩放下，若把 1:1 的合成结果直接交给
     * 浏览器用 CSS 缩放去凑，细线与斜边会被双线性重采样出台阶状锯齿。
     * 这里按「缩放 × devicePixelRatio」整体重采样一次，并用 high 质量 ——
     * 缩得越小，越接近正确的区域平均，而不是漏采。
     *
     * 通道视图只是在最外层叠的一道「显示滤镜」：合成照旧，呈递完再按通道
     * 开关或单通道灰度改写屏幕像素。默认态直接返回，零开销。
     */
    const present = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(docW * zoomLiveRef.current * dpr));
      const h = Math.max(1, Math.round(docH * zoomLiveRef.current * dpr));
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const cx = mustCtx(c);
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = "source-over";
      cx.filter = "none";
      /* 放大着看的时候（100% 以上，或高 DPI 下 100%）合成图封顶在文档 1:1，
         再贴到屏幕上就是纯放大；这时还开着平滑插值，等于给整张画抹一层油。
         只有缩小贴（合成图比屏幕还多）才插值去锯齿。 */
      const mag = w / Math.max(1, comp.width);
      cx.imageSmoothingEnabled = !(mag > 1.02 && zoomLiveRef.current >= 0.999);
      cx.imageSmoothingQuality = "medium";
      cx.clearRect(0, 0, w, h);
      /**
       * 源尺寸用 comp 自己的：合成结果已经按视图比例缩过了，
       * 这里若写 docW/docH 会把缩小图当成缩略图拉伸，反而糊。
       */
      cx.drawImage(comp, 0, 0, comp.width, comp.height, 0, 0, w, h);
      /* 落笔中的墨迹：单独一层按 comp 分辨率累加，每帧只贴新落的笔尖，画布不重合成。
         以前每帧是「整幅本层 + 整幅笔迹 + 整档合成」三张全幅画布在搬，24MP 的图上就是几百毫秒。 */
      const ink = inkInfoRef.current;
      if (ink) {
        const iw = comp.width;
        const ih = comp.height;
        let layer = inkLayerRef.current;
        if (!layer || layer.width !== iw || layer.height !== ih) {
          layer = createSurface(iw, ih);
          inkLayerRef.current = layer;
        }
        /* 整笔按合成比例整体重画一次，不按增量小矩形贴。
           小矩形贴图要和落库像素完全对齐，差半个像素就会在松手后看出接缝、
           粗细不一，甚至留下方块；整幅重贴只有一次缩放 drawImage，成本反而更低。 */
        const ic = mustCtx(layer);
        ic.setTransform(1, 0, 0, 1, 0, 0);
        ic.globalCompositeOperation = "source-over";
        ic.clearRect(0, 0, iw, ih);
        ic.globalAlpha = Math.max(0, Math.min(1, ink.opacity / 100));
        ic.drawImage(ink.surface, 0, 0, ink.surface.width, ink.surface.height, 0, 0, iw, ih);
        ic.globalAlpha = 1;
        cx.drawImage(layer, 0, 0, iw, ih, 0, 0, w, h);
      } else if (inkPrevRef.current) {
        inkPrevRef.current = false;
        inkLayerRef.current = null;
      }
      // 调整画笔 Overlay：只给蒙版覆盖区染色，不改合成结果、不进像素
      if (tool === "adjustmentBrush" && adjustBrush.overlay) {
        const aid = adjustPaintRef.current?.layerId ?? adjustTargetRef.current;
        const src =
          adjustPreviewMaskRef.current ??
          docNow.layers.find((l) => l.id === aid)?.mask ??
          null;
        if (src) {
          let tint = adjustTintRef.current;
          if (!tint || tint.width !== docW || tint.height !== docH) {
            tint = createSurface(docW, docH);
            adjustTintRef.current = tint;
          }
          const tctx = mustCtx(tint);
          tctx.setTransform(1, 0, 0, 1, 0, 0);
          tctx.globalAlpha = 1;
          tctx.globalCompositeOperation = "source-over";
          tctx.filter = "none";
          tctx.clearRect(0, 0, docW, docH);
          tctx.drawImage(src, 0, 0);
          tctx.globalCompositeOperation = "source-in";
          tctx.fillStyle = "#ff9f43";
          tctx.fillRect(0, 0, docW, docH);
          cx.save();
          cx.globalAlpha = 0.26;
          cx.drawImage(tint, 0, 0, docW, docH, 0, 0, w, h);
          cx.restore();
        }
      }
      applyChannelView(c, channelVis, activeChannel);
      // Alpha 通道灰度查看：在合成与颜色通道视图之上再叠一道显示滤镜
      if (viewAlpha) {
        const ch = alphaChannelsOf(docNow).find((x) => x.id === viewAlpha);
        // 通道绘画进行中：回显「原 mask + 本笔笔迹」
        const maskSrc = alphaViewMaskRef.current ?? ch?.mask;
        if (maskSrc) applyAlphaChannelView(c, maskSrc);
      }
      // 直方图 / 导航器读的就是这张 comp：节流 250ms 推一帧，画笔连扫时不拖后腿
      /**
       * 慢帧读数：超过 30ms 才显示。
       *
       * 直接写 DOM，不走 state —— 不然"显示性能"这件事会自己制造一次重渲染。
       * 有这个数字，卡的时候能一眼看出是"合成慢"还是"别的地方慢"。
       */
      const dt = performance.now() - frameStartRef.current;

      /**
       * 自适应降级：拖得越久越知道这机器吃不吃得消。
       * 一帧超过 ~34ms（约 30fps 掉队）就降一档，回到 14ms 以内就升一档。
       * 只在"交互中"调 —— 静止画面必须是全质量，那是用户停下来端详的那一帧。
       */
      // 拖图层期间档位已锁定，调了也不生效，只会让性能读数乱跳
      if (interactingRef.current && moveCapRef.current === null && strokeCapRef.current === null) {
        const floor = Math.max(0, perfFloor());
        if (dt > 34 && capIdxRef.current > floor) capIdxRef.current -= 1;
        else if (dt < 14 && capIdxRef.current < CAP_STEPS.length - 1) capIdxRef.current += 1;
      }

      const perf = document.getElementById("st-perf");
      if (perf) {
        if (dt > 30) {
          perf.textContent = `合成 ${Math.round(dt)}ms${
            interactingRef.current ? ` · 交互 ${Math.round(CAP_STEPS[capIdxRef.current] * 100)}%` : ""
          }`;
          perf.hidden = false;
        } else if (!perf.hidden) {
          perf.hidden = true;
        }
      }

      const now = performance.now();
      /**
       * 2 次/秒已经够看；而且**拖动期间完全不推** ——
       * 每次 tick 都会让整棵面板树（图层、调色台、直方图、导航器）重渲染一遍，
       * 拖动画笔时每 500ms 掉一帧的感觉就是从这儿来的。
       * 直方图落后半秒没人会在意，手跟不跟手人人都在意。
       */
      if (!interactingRef.current && now - lastPanelRef.current > 500) {
        lastPanelRef.current = now;
        schedulePanelTick();
      }
    };

    // 自由变换进行中：把被变换的那一层换成「变换后的像素」再整档合成 ——
    // 浮层只画手柄框，屏幕上的画面就是按下 Enter 之后会得到的结果。
    const ft = freeTRef.current;
    if (ft) {
      const fi = docNow.layers.findIndex((l) => l.id === ft.layerId);
      if (fi >= 0) {
        const base = docNow.layers[fi];
        composeForDisplay(docNow, comp, dispScale, {
          index: fi,
          layer: { ...base, surface: freeTransformSurface(docNow, ft) },
        });
        present();
        return;
      }
    }

    // 调整画笔：合成「工作文档 + 蒙版副本 + 这一笔」，预览与落库走同一条蒙版路径
    const ab = adjustPaintRef.current;
    if (ab && tool === "adjustmentBrush") {
      const li = docNow.layers.findIndex((l) => l.id === ab.layerId);
      if (li >= 0) {
        const mask = cloneSurface(ab.baseMask);
        const mctx = mustCtx(mask);
        mctx.save();
        mctx.globalAlpha = brush.opacity / 100;
        if (ab.subtract) mctx.globalCompositeOperation = "destination-out";
        mctx.drawImage(ab.stroke.buffer, 0, 0);
        mctx.restore();
        adjustPreviewMaskRef.current = mask;
        composeForDisplay(docNow, comp, dispScale, {
          index: li,
          layer: { ...docNow.layers[li], mask, maskActive: true },
        });
        present();
        return;
      }
    }

    // 没有进行中的编辑：CPU 先走与导出完全相同的合成路径（含蒙版与调整图层），
    // 保证画面立刻可见；随后才在后台尝试 GPU 复算，更快才替换这一帧。
    if (!act || (!stroke && !rt && !smudge && !mixer && !offset)) {
      const cpuStart = performance.now();
      composeForDisplay(docNow, comp, dispScale);
      const cpuMs = performance.now() - cpuStart;
      present();
      const generation = ++gpuGenerationRef.current;
      /* 交互期间不排 GPU 复算：captureDisplayForGpu 要在主线程同步读全幅像素
         （readPixels + 逐层 hasAlpha 扫描），这一口停顿正好压在「刚落笔 / 刚抬笔」
         那一帧上 —— 手的感受就是第一下不跟手。交互停下 300ms 后的全质量帧再算。 */
      if (interactingRef.current) return;
      scheduleGpuDisplay({
        doc: docNow,
        viewScale: dispScale,
        target: comp,
        generation,
        cpuMs,
        isCurrent: () => gpuGenerationRef.current === generation,
        onApplied: () => present(),
        onSettled: () => {
          // 只有「任务在飞时又来了新帧」才补排；静止画面不能自己无限排队。
          if (gpuGenerationRef.current !== generation) gpuSettleRef.current?.();
        },
      });
      return;
    }

    const at = docNow.layers.findIndex((l) => l.id === act.id);

    // 快速蒙版：合成照旧，画笔这一笔直接叠进临时蒙版；屏幕上再蒙一层红色
    // 宝石膜（涂到的地方 = 退出时会取消选中的地方），与 PS 的行为一致。
    if (quickMask && qmRef.current) {
      const qm = qmRef.current;
      let eff = qm;
      if (stroke) {
        eff = cloneSurface(qm);
        const mctx = mustCtx(eff);
        mctx.save();
        mctx.globalAlpha = brush.opacity / 100;
        mctx.globalCompositeOperation =
          tool === "eraser" ? "destination-out" : "source-over";
        mctx.drawImage(stroke.buffer, 0, 0);
        mctx.restore();
      }
      if (smudge) {
        const mctx = mustCtx(eff);
        mctx.drawImage(smudge.buffer, 0, 0);
      }
      if (mixer) mustCtx(eff).drawImage(mixer.buffer, 0, 0);
      composeForDisplay(docNow, comp, dispScale);
      present();
      // 宝石膜：蒙版 alpha 染红、半透明盖上（Tint 缓存画布，尺寸不符再重建）
      let tint = qmTintRef.current;
      if (!tint || tint.width !== docW || tint.height !== docH) {
        tint = createSurface(docW, docH);
        qmTintRef.current = tint;
      }
      const tctx = mustCtx(tint);
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.globalAlpha = 1;
      tctx.globalCompositeOperation = "source-over";
      tctx.filter = "none";
      tctx.clearRect(0, 0, docW, docH);
      tctx.drawImage(eff, 0, 0);
      tctx.globalCompositeOperation = "source-in";
      tctx.fillStyle = "#ff2d55";
      tctx.fillRect(0, 0, docW, docH);
      tctx.globalCompositeOperation = "source-over";
      const vc = mustCtx(c);
      vc.save();
      vc.globalAlpha = 0.5;
      vc.drawImage(tint, 0, 0, docW, docH, 0, 0, c.width, c.height);
      vc.restore();
      return;
    }

    // 修饰回显：结果画布本身就是「原图 + 已扫过的效果」的整层像素，
    // 覆盖率与选区都已在笔画面内结算完毕，直接换掉本层表面即可，无需再叠 globalAlpha。
    if (rt) {
      composeForDisplay(docNow, comp, dispScale, {
        index: at,
        layer: { ...act, surface: rt.result },
      });
      present();
      return;
    }

    // 在蒙版上画：把这一笔/这次位移叠到「本层蒙版的一张副本」上，
    // 再整层交给合成器，回显路径与最终结果完全一致。
    if (maskEdit && act.mask) {
      const mask = cloneSurface(act.mask);
      if (stroke) {
        const mctx = mustCtx(mask);
        mctx.save();
        mctx.globalAlpha = brush.opacity / 100;
        mctx.globalCompositeOperation =
          tool === "eraser" ? "destination-out" : "source-over";
        mctx.drawImage(stroke.buffer, 0, 0);
        mctx.restore();
      }
      if (smudge) mustCtx(mask).drawImage(smudge.buffer, 0, 0);
      if (mixer) mustCtx(mask).drawImage(mixer.buffer, 0, 0);
      composeForDisplay(docNow, comp, dispScale, { index: at, layer: { ...act, mask } });
      present();
      return;
    }

    // 在 Alpha 通道上画：与蒙版编辑同一套「画笔=加选 / 橡皮=减选」模型，
    // 笔迹叠到通道 mask 副本上，present 的灰度视图改用这张副本做回显。
    if (viewAlpha) {
      const ch = alphaChannelsOf(docNow).find((x) => x.id === viewAlpha);
      if (ch) {
        const mask = cloneSurface(ch.mask);
        if (stroke) {
          const mctx = mustCtx(mask);
          mctx.save();
          mctx.globalAlpha = brush.opacity / 100;
          mctx.globalCompositeOperation =
            tool === "eraser" ? "destination-out" : "source-over";
          mctx.drawImage(stroke.buffer, 0, 0);
          mctx.restore();
        }
        composeForDisplay(docNow, comp, dispScale);
        alphaViewMaskRef.current = mask;
        present();
        alphaViewMaskRef.current = null;
        return;
      }
    }

    /**
     * 拖动图层的实时预览：按显示分辨率搬层。
     *
     * 原路径每帧都要在一张整幅文档大小的暂存画布上 clear + drawImage，再交给
     * 合成器缩一遍 —— 文字层这类整幅画布的大图层等于每帧读一遍 24MP 级像素，
     * 拖起来就是"卡"。这里改成：
     *   · 这一层按显示比例缩一份，源画布不变就复用缓存（一次拖拽只缩一次）；
     *   · 每帧只在显示尺寸的暂存画布上搬缩略图，偏移量按同一比例折算。
     * 预览必须与 translateLayer 的落库结果逐条对齐：有选区时只搬选中的那块、
     * 原位挖空；蒙版编辑态搬的是蒙版、不是像素。以前预览一律整层平移，松手
     * 才按选区/蒙版落库 —— 用户看到的就是「拖的是背景，松手又变回去」。
     */
    if (offset && !stroke && act.kind !== "adjust") {
      const sel = !maskEdit && doc.selection && !isSelectionEmpty(doc.selection) ? doc.selection : null;
      const targetSrc = maskEdit && act.mask ? act.mask : act.surface;
      const maskSrc = act.mask ?? undefined;
      let small = moveSmallRef.current;
      if (
        !small ||
        small.src !== targetSrc ||
        small.s !== dispScale ||
        small.maskSrc !== maskSrc ||
        small.sel !== sel ||
        small.maskEdit !== maskEdit
      ) {
        let out = shrinkSurfaceForDisplay(targetSrc, dispScale);
        let cut: HTMLCanvasElement | undefined;
        if (sel) {
          // 文档分辨率下切两刀：挖空版当底，选区里的像素单独抠出来跟着指针走
          const hole = createSurface(docW, docH);
          const hctx = mustCtx(hole);
          hctx.drawImage(targetSrc, 0, 0);
          hctx.globalCompositeOperation = "destination-out";
          hctx.drawImage(sel, 0, 0);
          const block = createSurface(docW, docH);
          const bctx = mustCtx(block);
          bctx.drawImage(targetSrc, 0, 0);
          bctx.globalCompositeOperation = "destination-in";
          bctx.drawImage(sel, 0, 0);
          out = shrinkSurfaceForDisplay(hole, dispScale);
          cut = shrinkSurfaceForDisplay(block, dispScale);
        }
        small = {
          src: targetSrc,
          s: dispScale,
          out,
          cut,
          sel,
          maskEdit,
          maskSrc,
          // 蒙版单独缩一份、且不跟着位移：translateLayer 落库时也只搬 surface，
          // 预览必须和结果完全一致。这样带蒙版的层（文字层常见）也能走快路径。
          maskOut: maskSrc ? shrinkSurfaceForDisplay(maskSrc, dispScale) : undefined,
        };
        moveSmallRef.current = small;
      }
      let mv = moveScratchRef.current;
      if (!mv || mv.width !== compW || mv.height !== compH) {
        mv = createSurface(compW, compH);
        moveScratchRef.current = mv;
      }
      const mctx = mustCtx(mv);
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.globalAlpha = 1;
      mctx.globalCompositeOperation = "source-over";
      mctx.filter = "none";
      mctx.clearRect(0, 0, mv.width, mv.height);
      const ox = Math.round(moving.dx * dispScale);
      const oy = Math.round(moving.dy * dispScale);
      mctx.drawImage(small.out, 0, 0);
      if (small.cut) mctx.drawImage(small.cut, ox, oy);
      composeForDisplay(docNow, comp, dispScale, {
        index: at,
        layer:
          small.maskEdit && maskSrc
            ? {
                ...act,
                surface: shrinkSurfaceForDisplay(act.surface, dispScale),
                mask: mv,
              }
            : {
                ...act,
                surface: mv,
                ...(small.maskOut ? { mask: small.maskOut } : {}),
              },
        prescaled: true,
        prescaledMask: true,
      });
      present();
      return;
    }

    /* 落笔增量（新内核）：本层在最顶上、只是普通笔画时，不再整幅「本层 + 笔迹」
       抄一遍再整档合成 —— 每一帧只把新落的笔尖叠到屏幕上，底图只在落笔那一帧合成一次。
       这是桌面端"画着有延迟"的主要来源：以前每帧搬三张全幅画布。 */
    if (stroke && !offset && at === docNow.layers.length - 1 && tool !== "eraser") {
      if (inkStrokeRef.current !== stroke) {
        inkStrokeRef.current = stroke;
        inkInfoRef.current = null;
        inkPrevRef.current = false;
        composeForDisplay(docNow, comp, dispScale);
      }
      // 纹理画笔要先把新笔尖裁进显示副本；不带纹理时这一步是空转
      stroke.consumeInkRect();
      inkInfoRef.current = {
        surface: stroke.displaySurface(),
        erase: false,
        opacity: brush.opacity,
      };
      present();
      return;
    }
    inkInfoRef.current = null;

    // 在像素上画：先单独合到暂存画布，这样橡皮的 destination-out 只作用于本层，
    // 不会啃掉下面的图层。
    let scratch = scratchRef.current;
    if (!scratch || scratch.width !== docW || scratch.height !== docH) {
      scratch = createSurface(docW, docH);
      scratchRef.current = scratch;
    }
    const sctx = mustCtx(scratch);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = "source-over";
    sctx.filter = "none";
    sctx.clearRect(0, 0, scratch.width, scratch.height);
    sctx.drawImage(act.surface, offset ? moving.dx : 0, offset ? moving.dy : 0);
    if (stroke) {
      stroke.syncDisplay();
      sctx.save();
      sctx.globalAlpha = brush.opacity / 100;
      sctx.globalCompositeOperation =
        tool === "eraser" ? "destination-out" : "source-over";
      sctx.drawImage(stroke.displaySurface(), 0, 0);
      sctx.restore();
    }
    // 涂抹的 buffer 是「只含被推过像素」的增量层，直接 source-over 到本层副本，
    // 预览与抬笔落库用的是同一张画布，不会出现松手才跳变。
    if (smudge) sctx.drawImage(smudge.buffer, 0, 0);
    if (mixer) sctx.drawImage(mixer.buffer, 0, 0);
    composeForDisplay(docNow, comp, dispScale, {
      index: at,
      layer: { ...act, surface: scratch },
    });
    present();
  }, [doc, docW, docH, brush.opacity, tool, maskEdit, quickMask, channelVis, activeChannel, viewAlpha, scale, adjustBrush.overlay]);

  /**
   * 文档变了就重画 —— 但攒到下一帧统一画一次。
   *
   * 之前这里直接同步 `render()`：一次拖动里浏览器会送来几十次输入，
   * 每一次都各自触发一次整档合成（大图上几百毫秒），任务排着队累积，
   * 表现就是「松手才跳过去、之后还要追好几秒」。改成按帧合并后，
   * 一帧内再多次变更也只合成一次，且用的是这一帧的最新值。
   */
  const renderRef = useRef(render);
  renderRef.current = render;
  const docRafRef = useRef(0);
  useEffect(() => {
    if (docRafRef.current) return;
    docRafRef.current = requestAnimationFrame(() => {
      docRafRef.current = 0;
      renderRef.current();
    });
  }, [render]);
  useEffect(
    () => () => {
      if (docRafRef.current) cancelAnimationFrame(docRafRef.current);
    },
    [],
  );

  /**
   * 把高频的重绘合并到每一帧一次（跟手优化）。
   *
   * 指针移动事件在高刷屏 / 高回报率鼠标下可能一秒来一百多次，
   * 每次都整档 composeDoc 一遍纯属浪费 —— 而屏幕一帧只显示一次。
   * 攒到下一帧统一画，既省掉多余合成，又让笔迹跟手不掉帧。
   */
  const renderRafRef = useRef(0);
  const scheduleRender = useCallback(() => {
    if (renderRafRef.current) return;
    renderRafRef.current = requestAnimationFrame(() => {
      renderRafRef.current = 0;
      renderRef.current();
    });
    // 依赖留空：内部一律走 renderRef，否则 doc 一变这里就重建，
    // 连带 previewDoc / 各面板的 onPreview 一起换引用，白白多一轮重渲染
  }, []);
  gpuSettleRef.current = scheduleRender;
  scheduleRenderRef.current = scheduleRender;

  /* 落笔期间每帧把低通光标追平。指针停住时低通光标会冻住，只靠抬笔 flush()
     补，画面上就是一截「松手才长出来」的尾巴；每帧追一点，松开时已经贴到笔尖。 */
  const strokePumpRef = useRef(0);
  const pumpStroke = useCallback(() => {
    if (strokePumpRef.current) return;
    const step = () => {
      const s = strokeRef.current;
      if (!s) {
        strokePumpRef.current = 0;
        return;
      }
      s.tick();
      scheduleRenderRef.current?.();
      strokePumpRef.current = requestAnimationFrame(step);
    };
    strokePumpRef.current = requestAnimationFrame(step);
  }, []);

  /* 笔的原生通道：pointerrawupdate 比 pointermove 少一层「与 rAF 对齐」的合成延迟。
     Chromium / WebView2 有，WKWebView 没有 —— 没有就照旧走 pointermove。
     只在已经有 raw 事件到达后才抑制 pointermove，避免不支持的环境掉笔。 */
  const lastRawAtRef = useRef(0);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !("onpointerrawupdate" in c)) return;
    const onRaw = (ev: Event) => {
      const pe = ev as PointerEvent;
      if (pe.pointerType !== "pen") return;
      lastRawAtRef.current = performance.now();
      const s = strokeRef.current;
      if (!s || lineLockRef.current) return;
      /* raw 事件在驱动回报率高时同样会被浏览器攒成一批。高密度笔迹（快速拉长线）
         的点全部在这里补回来，笔锋才不会在大幅运笔时被抽成折线。 */
      const batch =
        typeof pe.getCoalescedEvents === "function" ? pe.getCoalescedEvents() : [];
      if (batch.length > 1) {
        for (const e of batch) {
          const q = docXYRef.current(e.clientX, e.clientY);
          s.setPen(penSampleOf(e));
          s.extend(q.x, q.y, pressureFrom(e, brushRef.current.penPressure !== false), e.timeStamp);
        }
      } else {
        const q = docXYRef.current(pe.clientX, pe.clientY);
        s.setPen(penSampleOf(pe));
        s.extend(q.x, q.y, pressureFrom(pe, brushRef.current.penPressure !== false), pe.timeStamp);
      }
      scheduleRender();
    };
    c.addEventListener("pointerrawupdate", onRaw, { passive: true });
    return () => c.removeEventListener("pointerrawupdate", onRaw);
  }, [docId, scheduleRender]);

  /**
   * 拖动预览：只排一次重绘，**不碰 React 状态**。
   *
   * 这是"滑杆卡死"的正解 —— 预览本质是"给屏幕看一眼"，没必要让整棵组件树
   * 跟着重渲染。落库（松手）才走 onCommit。
   */
  /**
   * 是否正在"连续操作"（拖画笔、拖滑杆、拖手柄）。
   *
   * 这期间合成比例额外压低到 55%：屏幕上是一块正在动的东西，人眼分辨不出
   * 那点清晰度差别，但一帧的像素量少了一半多 —— 手感差别是"卡"和"跟手"。
   * 停手 300ms 后自动恢复全质量重绘一次，所以静态画面始终是清的。
   */
  const interactingRef = useRef(false);
  const idleTimerRef = useRef(0);

  /**
   * 交互期间的合成比例档位。
   *
   * 为什么做成"档"而不是连续值：缩小后的图层是有缓存的，比例一变缓存全失效、
   * 所有图层都要重量一遍 —— 那比不降还慢。固定几档，切换时才有一次重建。
   * 档位按"每帧耗时"自动上下移动，所以大图小图都能落在跟手的档上。
   */
  const CAP_STEPS = [0.18, 0.26, 0.38, 0.55, 0.78];
  const capIdxRef = useRef(3);
  const markInteracting = useCallback(() => {
    interactingRef.current = true;
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = 0;
      interactingRef.current = false;
      // 停手后把档位收回中档：下次开始拖时不必从最低档慢慢爬
      capIdxRef.current = 3;
      renderRef.current(); // 出一次全质量
    }, 300);
  }, []);

  const previewDoc = useCallback(
    (next: StrataDoc) => {
      previewDocRef.current = next;
      markInteracting();
      scheduleRender();
    },
    [markInteracting, scheduleRender],
  );

  /**
   * 渐变拖动预览：整笔只在预览 ref 上换 surface，松手才落库。
   *
   * 这里必须 cloneSurface 并换掉 layers 里的引用：显示合成按 canvas 引用缓存
   * 缩小图，就地改旧 surface 会让主画布一直显示渐变前的内容（缩略图却是新的）。
   */
  const flushGradientPreview = useCallback(() => {
    gradPreviewRafRef.current = 0;
    const g = gradRef.current;
    const act = activeLayer(doc);
    if (!g || !act) return;
    const [a, b] = gradientReverse ? [bg, fg] : [fg, bg];
    const next = cloneSurface(act.surface);
    gradientFill(next, g.from, g.to, a, b, gradientStyle, doc.selection, {
      dither: gradientDither,
      blend: gradientBlend as BlendId,
      opacity: gradientOpacity,
    });
    previewDocRef.current = replaceLayerSurface(doc, act.id, next);
    markInteracting();
    scheduleRender();
  }, [doc, fg, bg, gradientReverse, gradientStyle, gradientDither, gradientBlend, gradientOpacity, markInteracting, scheduleRender]);

  const scheduleGradientPreview = useCallback(() => {
    if (gradPreviewRafRef.current) return;
    gradPreviewRafRef.current = requestAnimationFrame(flushGradientPreview);
  }, [flushGradientPreview]);

  /** 文档真正更新后，预览作废（否则会一直画着已经落库之前的那一帧）。 */
  useEffect(() => {
    previewDocRef.current = null;
    adjustTargetRef.current = null;
  }, [doc]);

  /** 选中同类调整层时，选项条下拉跟着走（与 PhotoCraft 的 follow_active_layer 一致）。 */
  useEffect(() => {
    const id = doc.activeLayerId;
    if (adjustFollowedRef.current === id) return;
    adjustFollowedRef.current = id;
    const kind = adjustBrushFollowKind(doc.layers.find((l) => l.id === id));
    if (kind) {
      adjustTargetRef.current = id;
      setAdjustBrush((a) => ({ ...a, kind }));
    } else if (adjustTargetRef.current && adjustTargetRef.current !== id) {
      // 用户显式选了别的层：不再把下一笔偷偷送回上一次的目标层
      adjustTargetRef.current = null;
    }
  }, [doc.activeLayerId, doc.layers]);

  /** pan 状态 → DOM 变量（滚轮缩放、居中、松手对齐都靠这一条）。 */
  useEffect(() => {
    panLiveRef.current = pan;
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--pan-x", `${pan.x}px`);
    el.style.setProperty("--pan-y", `${pan.y}px`);
    el.style.setProperty("--view-rot", `${rotLiveRef.current}deg`);
    el.style.setProperty("--zoom-scale", String(zoomLiveRef.current));
  }, [pan]);

  /** 只改 DOM 的平移（拖动过程中每帧调）。 */
  const applyPanDom = useCallback(() => {
    if (panRafRef.current) return;
    panRafRef.current = requestAnimationFrame(() => {
      panRafRef.current = 0;
      const el = stageRef.current;
      if (!el) return;
      el.style.setProperty("--pan-x", `${panLiveRef.current.x}px`);
      el.style.setProperty("--pan-y", `${panLiveRef.current.y}px`);
      el.style.setProperty("--view-rot", `${rotLiveRef.current}deg`);
      el.style.setProperty("--zoom-scale", String(zoomLiveRef.current));
    });
  }, []);

  /** 连续手势停手 120ms 后把 ref 里的实时值写回 state，供面板 / 坐标换算读取。 */
  const commitGestureView = useCallback(() => {
    window.clearTimeout(panCommitRef.current);
    panCommitRef.current = window.setTimeout(() => {
      setPan({ ...panLiveRef.current });
    }, 120);
  }, []);

  /**
   * 文档对象一换引用就重合成一次。
   *
   * 画笔靠指针事件里的 scheduleRender 自己刷，但「油漆桶、调整图层、菜单命令、
   * 图层操作」这些是直接换 doc 引用的，过去没人排渲染 —— 结果是点了真的改了数据，
   * 屏幕上却纹丝不动，用户只能当成「假按钮」。这一条补上这个缺口。
   */
  useEffect(() => {
    scheduleRenderRef.current();
  }, [doc]);

  // 切换文档时还原它自己的视图；首次打开则适应窗口。
  // 放在 applyPanDom 之后：旋转存在 ref 里，pan 没变时样式 effect 不会重跑，
  // 这里主动刷一次 DOM，否则 Match Rotation 后切文档，缓存对了但画布还停在旧角度。
  useEffect(() => {
    const saved = views.current.get(docId);
    if (saved) {
      rotLiveRef.current = saved.rotation ?? 0;
      setViewRot(rotLiveRef.current);
      setScale(saved.scale);
      setPan(saved.pan);
    } else {
      rotLiveRef.current = 0;
      setViewRot(0);
      pendingFitRef.current = null;
      fit();
    }
    applyPanDom();
    // 不管有没有存过视图，挂载这一拍都要排一次合成：启动时第一帧的 rAF
    // 可能被 StrictMode 的卸载取消掉，只还原视图不画的话就是一块空棋盘。
    scheduleRenderRef.current();
    // 启动时 EditorShell 与视口同一帧挂载，上面这次 fit 会因为尺寸为 0 而空转；
    // 补两帧再量一次，保证「开机即工程页」看起来就是适应窗口的成品画面。
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        // 只有「这份文档还没存过视图」时才补这一刀，别把用户自己的缩放顶掉
        if (saved) return;
        fit();
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [docId, fit, applyPanDom]);

  // 写在恢复之后：切文档这一拍先把缓存读出来还原，再把还原后的值写回去，
  // 顺序反了会用上一个文档的 scale/pan 覆盖掉目标文档自己的缓存。
  useEffect(() => {
    const pending = pendingFitRef.current;
    if (pending !== null) {
      // scale state 还没追上 fit 的目标：先把目标值占位写进缓存，别写初始的 1
      if (Math.abs(scale - pending) > 1e-6) {
        views.current.set(docId, { scale: pending, pan: { x: 0, y: 0 }, rotation: rotLiveRef.current });
        return;
      }
      pendingFitRef.current = null;
    }
    const prev = views.current.get(docId);
    views.current.set(docId, { scale, pan, rotation: prev?.rotation ?? rotLiveRef.current });
  }, [docId, scale, pan]);

  useEffect(
    () => () => {
      if (renderRafRef.current) {
        cancelAnimationFrame(renderRafRef.current);
        // 关键：取消后必须把槽位清空。StrictMode / 重挂载会卸载一次再挂回来，
        // 若这里留着旧 id，新实例的 scheduleRender 会以为「已经排上了」直接返回，
        // 结果整个合成链一次都不跑 —— 用户看到的就是一进编辑器满屏棋盘格。
        renderRafRef.current = 0;
      }
      window.clearTimeout(panCommitRef.current);
      window.clearTimeout(zoomCommitRef.current);
      if (gradPreviewRafRef.current) gradPreviewRafRef.current = 0;
    },
    [],
  );

  /* ------------------------------------------------------------- 指针交互 */

  const docXY = useCallback(
    (clientX: number, clientY: number) => {
      const c = canvasRef.current;
      if (!c) return { x: 0, y: 0 };
      // 视图旋转围绕画布几何中心：先取「变换后包围盒的中心」（纯 rotate 围绕
      // 自身中心时中心不动，平移则跟着走），把屏幕坐标转成相对中心的偏移，
      // 逆旋转回未旋转坐标系，再按未旋转时的几何换算文档坐标。
      const r = c.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const rot = (rotLiveRef.current * Math.PI) / 180;
      if (rot !== 0) {
        const cos = Math.cos(-rot);
        const sin = Math.sin(-rot);
        const nx = dx * cos - dy * sin;
        const ny = dx * sin + dy * cos;
        dx = nx;
        dy = ny;
      }
      // 像素长宽比校正会把画布横向拉伸，坐标换算要一并除以拉伸倍数
      const ax = aspectCorrection ? pixelAspect : 1;
      const raw = dx / (scale * ax) + docW / 2;
      // 视图水平翻转（视图 > 水平翻转）只镜像显示，坐标要折回来
      const x = viewFlipped ? docW - raw : raw;
      const y = dy / scale + docH / 2;
      return { x, y };
    },
    [scale, aspectCorrection, pixelAspect, viewFlipped, docW, docH],
  );
  /* rawupdate 的监听只建一次，坐标换算走 ref，不然每次缩放都要重绑监听 */
  const docXYRef = useRef(docXY);
  useEffect(() => {
    docXYRef.current = docXY;
  }, [docXY]);

  /** 信息面板的一拍读数：光标坐标、光标下颜色、图层、选区。 */
  const readInfo = useCallback((): InfoSnapshot => {
    const p = lastPointerRef.current;
    const q = docXYRef.current(p.x, p.y);
    const inside = p.inside && q.x >= 0 && q.y >= 0 && q.x < docW && q.y < docH;
    const hex =
      inside && compRef.current
        ? pickColor(compRef.current, q.x * viewDispScale, q.y * viewDispScale)
        : null;
    const act = activeLayer(doc);
    const sel = doc.selection;
    return {
      w: docW,
      h: docH,
      zoom: scale,
      rotation: rotLiveRef.current,
      x: inside ? q.x : null,
      y: inside ? q.y : null,
      hex,
      layer: act?.name ?? "—",
      hasSelection: !!sel,
      selW: sel?.width ?? 0,
      selH: sel?.height ?? 0,
    };
  }, [docW, docH, scale, doc, docXY]);

  const docPoint = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => docXY(e.clientX, e.clientY),
    [docXY],
  );

  /**
   * 绘制蒙版 = 文档选区 ∩（图层 alphaLock 时的已有像素）。
   * 画笔 / 涂抹 / 柳叶笔 / 油漆桶统一直达这一条，避免各画各的越界逻辑。
   * 只有 alphaLock 开启时才复制整层 alpha，平时直接返回选区引用，零额外开销。
   */
  const paintingMask = useCallback(
    (d: StrataDoc, layer: StrataLayer): HTMLCanvasElement | null => {
      if (!layer.alphaLock) return d.selection ?? null;
      const alpha = createSurface(d.width, d.height);
      mustCtx(alpha).drawImage(layer.surface, 0, 0);
      if (!d.selection) return alpha;
      const both = createSurface(d.width, d.height);
      const c = mustCtx(both);
      c.drawImage(alpha, 0, 0);
      c.save();
      c.globalCompositeOperation = "destination-in";
      c.drawImage(d.selection, 0, 0);
      c.restore();
      return both;
    },
    [],
  );

  /** 透视端点吸附：阈值按屏幕像素折算，命中才改写坐标 */
  const snapPerspective = useCallback(
    (pt: { x: number; y: number }) => {
      const st = perspectiveRef.current;
      if (st.mode === "off") return pt;
      return (
        snapToPerspective(
          pt,
          st,
          docW,
          docH,
          perspectiveThreshold(st.strength) / scale,
        ) ?? pt
      );
    },
    [docW, docH, scale],
  );

  /** 切换灭点数量时重新摆默认位置；改吸附参数时保留用户拖过的灭点 */
  const updatePerspective = useCallback(
    (patch: Partial<PerspectiveState>) => {
      setPerspective((prev) => {
        if (patch.mode && patch.mode !== prev.mode) {
          return perspectiveFor(patch.mode, docW, docH);
        }
        return { ...prev, ...patch };
      });
    },
    [docW, docH],
  );

  /**
   * 吸附：把落点吸到最近的参考线 / 画布边。
   * 阈值按 6 个屏幕像素折算回文档坐标，所以放大时手感不会变松。
   */
  const snapPoint = useCallback(
    (x: number, y: number, thr = 6 / scale) => {
      if (!snapOn) return { x, y };
      let sx = x;
      let sy = y;
      if (snapGuides) {
        for (const gx of guides.x) {
          if (Math.abs(x - gx) <= thr) {
            sx = gx;
            break;
          }
        }
        for (const gy of guides.y) {
          if (Math.abs(y - gy) <= thr) {
            sy = gy;
            break;
          }
        }
      }
      if (snapGrid) {
        const gx = Math.round(sx / GRID_STEP) * GRID_STEP;
        const gy = Math.round(sy / GRID_STEP) * GRID_STEP;
        if (Math.abs(sx - gx) <= thr) sx = gx;
        if (Math.abs(sy - gy) <= thr) sy = gy;
      }
      if (snapBounds) {
        if (Math.abs(sx) <= thr) sx = 0;
        else if (Math.abs(sx - docW) <= thr) sx = docW;
        if (Math.abs(sy) <= thr) sy = 0;
        else if (Math.abs(sy - docH) <= thr) sy = docH;
      }
      if (snapLayers) {
        for (const l of doc.layers) {
          if (l.visible === false) continue;
          const b = l.artboard
            ? { x: l.artboard.x, y: l.artboard.y, w: l.artboard.w, h: l.artboard.h }
            : l.surface
              ? contentBounds(l.surface)
              : null;
          if (!b) continue;
          for (const ex of [b.x, b.x + b.w]) {
            if (Math.abs(sx - ex) <= thr) sx = ex;
          }
          for (const ey of [b.y, b.y + b.h]) {
            if (Math.abs(sy - ey) <= thr) sy = ey;
          }
        }
      }
      if (snapSlices) {
        for (const sl of doc.slices ?? []) {
          for (const ex of [sl.x, sl.x + sl.w]) {
            if (Math.abs(sx - ex) <= thr) sx = ex;
          }
          for (const ey of [sl.y, sl.y + sl.h]) {
            if (Math.abs(sy - ey) <= thr) sy = ey;
          }
        }
      }
      return snapPerspective({ x: sx, y: sy });
    },
    [snapOn, snapGuides, snapGrid, snapBounds, snapLayers, snapSlices, guides, doc, docW, docH, scale, snapPerspective],
  );

  /** 磁性套索：沿光标附近宽度内找亮度梯度最大的点，让轨迹咬住边缘。 */
  const snapEdgePoint = useCallback(
    (x: number, y: number, width = 10, contrast = 10): Point => {
      const cv = compRef.current;
      if (!cv) return { x, y };
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) return { x, y };
      const r = Math.max(2, Math.min(20, Math.round(width / 2)));
      const sx = Math.max(0, Math.min(cv.width - 2 * r - 1, Math.round(x - r)));
      const sy = Math.max(0, Math.min(cv.height - 2 * r - 1, Math.round(y - r)));
      let data: Uint8ClampedArray;
      try {
        data = ctx.getImageData(sx, sy, 2 * r + 1, 2 * r + 1).data;
      } catch {
        return { x, y };
      }
      const w = 2 * r + 1;
      const lumAt = (ix: number, iy: number) => {
        const i = (iy * w + ix) * 4;
        return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      };
      let best = -1;
      let bx = r;
      let by = r;
      for (let iy = 1; iy < w - 1; iy += 1) {
        for (let ix = 1; ix < w - 1; ix += 1) {
          const gx =
            -lumAt(ix - 1, iy - 1) - 2 * lumAt(ix - 1, iy) - lumAt(ix - 1, iy + 1) +
            lumAt(ix + 1, iy - 1) + 2 * lumAt(ix + 1, iy) + lumAt(ix + 1, iy + 1);
          const gy =
            -lumAt(ix - 1, iy - 1) - 2 * lumAt(ix, iy - 1) - lumAt(ix + 1, iy - 1) +
            lumAt(ix - 1, iy + 1) + 2 * lumAt(ix, iy + 1) + lumAt(ix + 1, iy + 1);
          const mag = gx * gx + gy * gy;
          if (mag > best) {
            best = mag;
            bx = ix;
            by = iy;
          }
        }
      }
      // 对比度是「认边缘的门槛」：低于门槛就老老实实跟着光标走。
      if (best < Math.max(0, contrast) * 500) return { x, y };
      return { x: sx + bx, y: sy + by };
    },
    [],
  );

  const resetGesture = useCallback(() => {
    adjustPaintRef.current = null;
    adjustPreviewMaskRef.current = null;
    strokeRef.current = null;
    /* 抬笔 / 撤销 / 换工具都会走这里：显示层的增量墨迹缓存必须同时作废，
       否则撤销后上一次笔尖的那块矩形会留在画布上（用户看到的「标准方块」）。 */
    inkInfoRef.current = null;
    inkPrevRef.current = false;
    inkLayerRef.current = null;
    retouchRef.current = null;
    smudgeRef.current = null;
    mixerStrokeRef.current = null;
    radialDragRef.current = false;
    vpDragRef.current = null;
    dragRef.current = null;
    gradRef.current = null;
    moveRef.current = { dx: 0, dy: 0 };
    moveCapRef.current = null;
    strokeCapRef.current = null;
    selRef.current = null;
    shapeRef.current = null;
    sliceDragRef.current = null;
    setSlicePreview(null);
    setSelDragging(false);
    setShapeDragging(false);
  }, []);

  /**
   * 跟随光标。
   *
   * 画笔 / 橡皮 / 修饰工具显示一个与笔尖等大的圆圈 —— 落笔前就知道这一笔有多粗，
   * 这是绘画软件的手感底线；吸管则显示取样环：外圈是当下指到的颜色、中间填色块、
   * 下面挂十六进制值，边扫边看，松手即成前景色。
   * 全程只改 DOM 样式，不经过 React，鼠标移动一次重渲染都不产生。
   */
  const syncCursor = useCallback(
    (clientX: number, clientY: number) => {
      const el = cursorRef.current;
      const stage = el?.parentElement;
      if (!el || !stage) return;
      const box = stage.getBoundingClientRect();
      el.style.transform = `translate(${clientX - box.left}px, ${clientY - box.top}px)`;

      // 正在落笔时不画圆圈：笔迹本身就是反馈，再套个圈反而挡视线
      if (strokeRef.current || retouchRef.current || smudgeRef.current || mixerStrokeRef.current) {
        el.dataset.mode = "none";
        return;
      }

      const ring = cursorRingRef.current;
      // 视图 > 显示 > 画笔预览：关掉就真的不画笔尖圈，绝不能去切参考线。
      if (!showBrushPreview) {
        el.dataset.mode = "none";
        return;
      }
      if (usesBrush(tool) || isRetouchTool(tool)) {
        const d = Math.max(8, (usesBrush(tool) ? brush.size : retouch.size) * scale);
        el.dataset.mode = "brush";
        if (ring) {
          ring.style.width = `${d}px`;
          ring.style.height = `${d}px`;
        }
        return;
      }
      if (tool !== "eyedropper") {
        el.dataset.mode = "none";
        return;
      }
      el.dataset.mode = "pick";
      const act = activeLayer(doc);
      const src = act && act.kind === "pixel" ? act.surface : compRef.current;
      if (!src) return;
      const p = docXY(clientX, clientY);
      // 合成画布是按视图比例缩过的：当作取样源时坐标要换算，图层像素则不用
      const k = src === compRef.current ? viewDispScale : 1;
      const hex = pickColor(src, p.x * k, p.y * k);
      if (!hex) return;
      if (cursorHexRef.current) cursorHexRef.current.textContent = hex.toUpperCase();
      if (cursorSwatchRef.current) cursorSwatchRef.current.style.background = hex;
    },
    [brush.size, doc, docXY, retouch.size, scale, tool, showBrushPreview],
  );

  /** 鼠标移出画布：把跟随光标收起来。 */
  const hideCursor = useCallback(() => {
    const el = cursorRef.current;
    if (el) el.dataset.mode = "none";
    pickingRef.current = false;
  }, []);

  /* ---------------------------------------------------------------- 选区 */

  const docSize = `${docW} × ${docH}`;

  // 选区是否真的选中了东西（空遮罩等同于「没有选区」）。
  // 判定要扫全图，所以按 doc.selection 缓存，别每次渲染都算。
  const hasSelection = useMemo(
    () => !!doc.selection && !isSelectionEmpty(doc.selection),
    [doc.selection],
  );

  // 剪贴板是 core 里的模块级缓冲，React 看不见它的变化。用这个计数器当「版本号」：
  // 拷贝 / 剪切后 +1，菜单里「粘贴」的可用状态才会跟着刷新。
  const [clipTick, setClipTick] = useState(0);
  const canPaste = useMemo(() => clipTick >= 0 && clipHasContent(), [clipTick]);

  /** 把新算出来的选区落库；一片都没选中时等同取消选区（对齐 PS）。 */
  const commitSelection = useCallback(
    (next: HTMLCanvasElement) => {
      if (isSelectionEmpty(next)) {
        onCommit(setSelection(doc, null), zh.selection.none);
        return;
      }
      onCommit(setSelection(doc, next), zh.selection.made);
    },
    [doc, onCommit],
  );

  /**
   * 统一的主体提取入口：先缩到长边 ≤1280 再送 Worker。
   *
   * 低配机的真正瓶颈不是 Worker 里的算法，而是主线程这一下：
   * `getImageData(0,0,4K...)` + 结构化克隆几十 MB 像素，点一下就能愣半分钟。
   * 主体提取本来也会降采样到 ~13 万像素，先缩图不损精度，主线程拷贝量小一个数量级。
   */
  const computeSubjectMask = useCallback(
    (layer: StrataLayer): Promise<HTMLCanvasElement | null> =>
      new Promise((resolve) => {
        const w = layer.surface.width;
        const h = layer.surface.height;
        const maxSide = 1280;
        const k = Math.min(1, maxSide / Math.max(w, h));
        const sw = Math.max(8, Math.round(w * k));
        const sh = Math.max(8, Math.round(h * k));
        const small = createSurface(sw, sh);
        const sctx = mustCtx(small);
        sctx.imageSmoothingEnabled = true;
        sctx.imageSmoothingQuality = "medium";
        sctx.drawImage(layer.surface, 0, 0, sw, sh);
        const img = sctx.getImageData(0, 0, sw, sh);

        let worker: Worker | null = null;
        let settled = false;
        const cleanup = (): void => {
          worker?.terminate();
          worker = null;
          small.width = 0;
          small.height = 0;
        };
        const finish = (hit: Uint8Array | null): void => {
          if (settled) return;
          settled = true;
          if (!hit) {
            cleanup();
            resolve(null);
            return;
          }
          let full: HTMLCanvasElement;
          if (sw === w && sh === h) {
            full = selectionMaskFromHit(w, h, hit);
          } else {
            full = createSurface(w, h);
            const fctx = mustCtx(full);
            fctx.imageSmoothingEnabled = true;
            fctx.imageSmoothingQuality = "medium";
            fctx.drawImage(selectionMaskFromHit(sw, sh, hit), 0, 0, w, h);
          }
          cleanup();
          resolve(full);
        };

        try {
          worker = new Worker(new URL("../engine/algos/subjectWorker.ts", import.meta.url), { type: "module" });
        } catch {
          finish(subjectSaliencyHit(img.data, sw, sh));
          return;
        }
        worker.onmessage = (e: MessageEvent) => {
          finish((e.data as { hit: Uint8Array | null }).hit);
        };
        worker.onerror = () => {
          // 数据已经 transfer 给 Worker，原 buffer 已 detach；回退只能重新读小图。
          finish(subjectSaliencyHit(readPixels(small).data, sw, sh));
        };
        worker.postMessage({ data: img.data, w: sw, h: sh }, [img.data.buffer]);
      }),
    [],
  );

  /**
   * 天空 / 焦点区域选区也在小图上算，再放大回文档尺寸。
   *
   * 这两个算法原本直接 `readPixels` 整层：4K 图层一次就是 33MB，
   * 低配机上点一下「选择天空」能停好几秒。选区边缘不需要像素级精确，
   * 长边 1280 足够，算完平滑放大，主线程成本降到几十分之一。
   */
  const scaledMask = useCallback(
    (
      layer: StrataLayer,
      make: (small: HTMLCanvasElement) => HTMLCanvasElement | null,
    ): HTMLCanvasElement | null => {
      const w = layer.surface.width;
      const h = layer.surface.height;
      const maxSide = 1280;
      const k = Math.min(1, maxSide / Math.max(w, h));
      if (k >= 0.999) return make(layer.surface);
      const sw = Math.max(8, Math.round(w * k));
      const sh = Math.max(8, Math.round(h * k));
      const small = createSurface(sw, sh);
      const sc = mustCtx(small);
      sc.imageSmoothingQuality = "medium";
      sc.drawImage(layer.surface, 0, 0, sw, sh);
      const m = make(small);
      small.width = 0;
      small.height = 0;
      if (!m) return null;
      if (m.width === w && m.height === h) return m;
      const full = createSurface(w, h);
      const fc = mustCtx(full);
      fc.imageSmoothingEnabled = true;
      fc.imageSmoothingQuality = "medium";
      fc.drawImage(m, 0, 0, w, h);
      m.width = 0;
      m.height = 0;
      return full;
    },
    [],
  );

  /** 对象选择工具：点击处所在图层跑一遍主体提取，结果按当前加减模式并入选区。 */
  const runSubjectSelection = useCallback(
    (layerId: string, mode: SelectionMode) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || layer.kind !== "pixel") return;
      setToast(zh.selection.subjectBusy);
      void computeSubjectMask(layer).then((full) => {
        if (latestDocRef.current !== doc) return;
        if (!full || isSelectionEmpty(full)) {
          setError(zh.selection.subjectEmpty);
          return;
        }
        commitSelection(combineSelection(doc.selection, smoothSelection(full, 2), mode));
        full.width = 0;
        full.height = 0;
      });
    },
    [doc, commitSelection, computeSubjectMask],
  );

  /** 多边形套索收尾：顶点闭合成选区（走与自由套索同一条遮罩路）。 */
  const commitPoly = useCallback(
    (pts: { x: number; y: number }[]) => {
      setPolyPts(null);
      const shape = lassoMask(docW, docH, pts, feather);
      commitSelection(combineSelection(doc.selection, shape, polyModeRef.current));
    },
    [doc, docW, docH, feather, commitSelection],
  );

  /**
   * 快速蒙版切换（Q）。
   * 进入：选区取反成「红色保护区」蒙版 —— 红的地方就是没选中的地方；
   * 退出：蒙版再取反回选区，一笔历史进账（蒙版内的涂抹本身不进历史）。
   */
  const toggleQuickMask = useCallback(() => {
    if (!quickMask) {
      qmRef.current = doc.selection
        ? invertSelection(cloneSelection(doc.selection))
        : createSurface(docW, docH);
      setQuickMask(true);
      setToast(zh.editor.quickMaskOn);
    } else {
      const m = qmRef.current;
      qmRef.current = null;
      setQuickMask(false);
      if (m) {
        const inv = invertSelection(m);
        if (isSelectionEmpty(inv)) {
          // 全涂掉了 = 没有选区，直接把选区清空
          onCommit(setSelection(doc, null), zh.editor.quickMaskOff);
        } else {
          commitSelection(inv);
        }
      }
      setToast(zh.editor.quickMaskOff);
    }
  }, [quickMask, doc, docW, commitSelection, onCommit]);
  /**
   * 确认文本框：整段文字一次性栅格化成像素，落进当前（或新建的）图层。
   *
   * 与画笔抬笔走同一条路 —— 结果交给 onCommit，撤销栈、混合模式、图层样式、
   * 蒙版、剪贴蒙版全部照常生效；文字不为渲染另开一条通路。
   */
  const commitText = useCallback(() => {
    if (!textEdit) return;
    const content = textEdit.value;
    const { x, y } = textEdit;
    setTextEdit(null);
    if (content.trim().length === 0) {
      setToast(zh.options.textEmpty);
      return;
    }
    // 编辑已有文本层 → 直接改它的状态（surface 会重新栅格化）
    if (textEdit.layerId) {
      const target = doc.layers.find((l) => l.id === textEdit.layerId);
      if (target && hasText(target)) {
        onCommit(updateText(doc, target.id, { content }), "编辑文字");
        return;
      }
    }
    // 新建文本层：真图层，之后还能再改字号/字距/对齐/抗锯齿
    const state: TextLayerState = {
      ...defaultTextState(x, y),
      content,
      settings: { ...textSet },
      color: fg,
    };
    const layer = makeTextLayer(docW, docH, state, textLayerName(content));
    if (toolChoice === "typeMask") {
      const sel = layerToSelection({ ...doc, layers: [...doc.layers, layer] }, layer.id);
      if (!sel) {
        setError("文字蒙版生成失败");
        return;
      }
      commitSelection(combineSelection(doc.selection, sel, selectionMode));
      setToast("已从文字生成选区");
      return;
    }
    onCommit(insertAboveActive(doc, layer), zh.options.textPlaced);
    setToast(zh.options.textPlaced);
  }, [textEdit, docW, docH, textSet, fg, doc, onCommit, toolChoice, selectionMode, commitSelection]);

  // 切走文字工具：还没确认的文本框随手收掉，不留半截浮层在画布上
  useEffect(() => {
    if (!isTextTool(tool)) setTextEdit(null);
  }, [tool]);

  // 切走多边形套索：没闭合的折线一并收掉
  useEffect(() => {
    if (tool !== "polyLasso") setPolyPts(null);
  }, [tool]);

  // 切走裁剪工具：待确认的裁剪框跟着撤掉，避免它在别的工具下还压着一块暗区
  useEffect(() => {
    if (tool !== "crop") {
      setCropBox(null);
      cropDragRef.current = null;
    }
  }, [tool, setCropBox]);

  // 画布比例同步给「原始比例」预设；换文档后再选它就按新画布算
  useEffect(() => {
    setCropRatioDocAspect(docW / Math.max(1, docH));
  }, [docW, docH]);

  /**
   * 选项条里改了比例：已拖出来的框就地围绕中心改形（PS 也是这样）。
   * 不在拖拽中的话，只留比例给下一次拖拽用。
   */
  useEffect(
    () =>
      subscribeCropRatio(() => {
        const r = getCropRatio();
        const b = cropHoldRef.current;
        if (r == null || !b) return;
        // 面积大致不变：保宽改高，顶着边界就收窄
        let w = b.w;
        let h = w / r;
        if (h > docH) {
          h = docH;
          w = h * r;
        }
        if (w > docW) {
          w = docW;
          h = w / r;
        }
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const x = Math.max(0, Math.min(docW - w, cx - w / 2));
        const y = Math.max(0, Math.min(docH - h, cy - h / 2));
        setCropBox({ x, y, w, h });
        scheduleRenderRef.current();
      }),
    [docW, docH, setCropBox],
  );

  /**
   * 从选区遮罩抽出边界折线（文档坐标）。
   *
   * 逐像素找出「选中 / 未选中」的相邻分界，并把同一方向上的连续边合并成
   * 一整段 —— 一个矩形选区最终只有 4 段，比逐像素描边省下好几个数量级。
   * 折线存成 Path2D，缩放 / 平移时不必重算，直接描边即可。
   */
  const antsPath = useMemo(() => {
    const mask = doc.selection;
    if (!mask || !hasSelection) return null;
    const w = mask.width;
    const h = mask.height;
    // 边界只可能落在被选中像素的包围盒里，圈外一律略过 ——
    // 大画布上小选区不必扫满全图。
    const box = selectionBounds(mask);
    if (!box) return null;
    const rx = box.x;
    const ry = box.y;
    const rx1 = box.x + box.width;
    const ry1 = box.y + box.height;
    const d = mustCtx(mask).getImageData(0, 0, w, h).data;
    // 用 128 作阈值：羽化过的边缘取「一半选中」的那条等值线，与 PS 一致
    const on = (x: number, y: number) => d[(y * w + x) * 4 + 3] >= 128;
    const path = new Path2D();

    // 水平边：第 y 行与 y-1 行之间的分界
    for (let y = ry; y <= ry1; y += 1) {
      let run = -1;
      for (let x = rx; x <= rx1; x += 1) {
        const cur = x < w && y < h && on(x, y);
        const up = x < w && y > 0 && y - 1 < h && on(x, y - 1);
        const edge = x < w && cur !== up;
        if (edge && run < 0) run = x;
        if (!edge && run >= 0) {
          path.moveTo(run, y);
          path.lineTo(x, y);
          run = -1;
        }
      }
    }
    // 垂直边：第 x 列与 x-1 列之间的分界
    for (let x = rx; x <= rx1; x += 1) {
      let run = -1;
      for (let y = ry; y <= ry1; y += 1) {
        const cur = x < w && y < h && on(x, y);
        const left = x > 0 && y < h && on(x - 1, y);
        const edge = y < h && cur !== left;
        if (edge && run < 0) run = y;
        if (!edge && run >= 0) {
          path.moveTo(x, run);
          path.lineTo(x, y);
          run = -1;
        }
      }
    }
    return path;
  }, [doc.selection, hasSelection]);

  /**
   * 蚂蚁线浮层。
   *
   * 黑白交错的两遍虚线叠在同一条折线上，无论底图是深是浅都看得见；
   * 每帧把虚线相位推一点，就是 Photoshop 那条会爬的蚂蚁线。
   * 拖动中的框还没进文档，从 ref 里现读现画 —— 所以整个拖拽过程不触发
   * 一次 React 重渲染。
   */
  useEffect(() => {
    const c = overlayRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(docW * scale * dpr));
    c.height = Math.max(1, Math.round(docH * scale * dpr));
    const ctx = mustCtx(c);
    let painted = false;
    let raf = 0;

    // 取样点标记：只有「需要取样」的修饰工具（仿制 / 修复）且已取样时才画
    const anchorPt =
      anchor && isRetouchTool(tool) && needsSample(tool as RetouchMode) ? anchor : null;
    // 标记色取自主题的品牌蓝（canvas 读不到 CSS 变量，取值一次即可）
    const accent =
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() ||
      "#6fc0ff";
    // 画布上的轻提示（移动距离读数等）：跟主题同一套提示色，浅色下白底灰字
    const cssToastBg =
      getComputedStyle(document.documentElement).getPropertyValue("--toast-bg").trim() ||
      "rgba(16, 19, 26, 0.88)";
    const cssToastInk =
      getComputedStyle(document.documentElement).getPropertyValue("--toast-ink").trim() || "#ffffff";

    // 径向对称导线：纯视图提示，既不改像素也不进历史。
    const radial = radialConfigFrom(
      {
        symmetry: brush.symmetry,
        radialSectors: brush.radialSectors,
        radialMirror: brush.radialMirror,
      },
      { x: docW / 2, y: docH / 2 },
    );
    const perspectiveActive = perspectiveRef.current.mode !== "off";
    // 移动中的方向距离读数：纯浮层，抬笔即消失（不进像素、不进历史）
    const moveRead =
      tool === "move" && dragRef.current && (moveRef.current.dx !== 0 || moveRef.current.dy !== 0)
        ? moveRef.current
        : null;

    /**
     * 智能参考线：框与画布中线 / 已有参考线对齐时拉一条品红线，
     * 右下角再贴一个「宽 × 高」徽标。全部画在浮层上，不碰像素。
     */
    const drawSmart = (bx: number, by: number, bw: number, bh: number) => {
      const u = 1 / scale;
      const tol = 1.5 * u;
      const vLines: number[] = [];
      const hLines: number[] = [];
      if (Math.abs(bx + bw / 2 - docW / 2) <= tol) vLines.push(docW / 2);
      if (Math.abs(by + bh / 2 - docH / 2) <= tol) hLines.push(docH / 2);
      for (const gx of guides.x) {
        if (Math.abs(bx - gx) <= tol || Math.abs(bx + bw - gx) <= tol) vLines.push(gx);
      }
      for (const gy of guides.y) {
        if (Math.abs(by - gy) <= tol || Math.abs(by + bh - gy) <= tol) hLines.push(gy);
      }
      if (vLines.length > 0 || hLines.length > 0) {
        ctx.save();
        ctx.strokeStyle = "#ff2d95";
        ctx.lineWidth = u;
        ctx.beginPath();
        for (const gx of vLines) {
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, docH);
        }
        for (const gy of hLines) {
          ctx.moveTo(0, gy);
          ctx.lineTo(docW, gy);
        }
        ctx.stroke();
        ctx.restore();
      }
      const label = `${Math.round(bw)} × ${Math.round(bh)}`;
      const fs = 11 * u;
      ctx.save();
      ctx.font = `${fs}px "Segoe UI", system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      const pad = 6 * u;
      const bwid = tw + pad * 2;
      const bhei = 18 * u;
      const bxx = Math.min(docW - bwid - 4 * u, Math.max(4 * u, bx + bw + 8 * u));
      const byy = Math.min(docH - bhei - 4 * u, Math.max(4 * u, by + bh + 8 * u));
      const r = 4 * u;
      ctx.beginPath();
      ctx.moveTo(bxx + r, byy);
      ctx.arcTo(bxx + bwid, byy, bxx + bwid, byy + bhei, r);
      ctx.arcTo(bxx + bwid, byy + bhei, bxx, byy + bhei, r);
      ctx.arcTo(bxx, byy + bhei, bxx, byy, r);
      ctx.arcTo(bxx, byy, bxx + bwid, byy, r);
      ctx.closePath();
      ctx.fillStyle = cssToastBg;
      ctx.fill();
      ctx.fillStyle = cssToastInk;
      ctx.textBaseline = "middle";
      ctx.fillText(label, bxx + pad, byy + bhei / 2 + 0.5 * u);
      ctx.restore();
    };

    // 既没有选区、没在拖框、没在拖形状、没在变换、没有取样点、也没有多边形折线：清一次就收工
    if (
      !antsPath &&
      !selDragging &&
      !shapeDragging &&
      !anchorPt &&
      !freeActive &&
      !polyPts &&
      !radial &&
      !perspectiveActive &&
      (tool !== "pen" ||
        (penPathRef.current.length === 0 && !penPathCursorRef.current))
    ) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      return;
    }

    const paint = (t: number) => {
      // 变换手柄 / 图钉的出现与抓取反馈：逐帧指数平滑，off 档瞬时收敛。
      const dt = lastPaintRef.current ? Math.min(50, t - lastPaintRef.current) : 16;
      lastPaintRef.current = t;
      handleAnimRef.current = stepHandleAnim(
        handleAnimRef.current,
        {
          visible: !!freeTRef.current,
          hovered: false,
          dragging: !!freeDragRef.current,
        },
        dt,
        motionMode() === "full",
      );
      const live = selRef.current;
      const sp = shapeRef.current;
      let path: Path2D | null = null;
      /** 多边形套索「回到起点」的提示线（虚线，不参与选区） */
      let rubberBack: Path2D | null = null;
      let box: { x: number; y: number; w: number; h: number } | null = null;

      if (live) {
        const x = Math.min(live.a.x, live.b.x);
        const y = Math.min(live.a.y, live.b.y);
        const w = Math.abs(live.a.x - live.b.x);
        const h = Math.abs(live.a.y - live.b.y);
        box = { x, y, w, h };
        path = new Path2D();
        if (live.tool === "ellipse") {
          path.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        } else if (live.tool === "lasso") {
          const pts = live.points;
          if (pts.length > 1) {
            path.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i += 1) path.lineTo(pts[i].x, pts[i].y);
            path.closePath();
          } else {
            path = null;
          }
        } else {
          path.rect(x, y, w, h);
        }
      } else if (polyPts && polyPts.length > 0) {
        // 多边形套索：已落的顶点连成折线，再拖一条「橡皮筋」到光标处 ——
        // 不跟手的话根本没法判断下一段会画到哪（这是老版的硬伤）
        path = new Path2D();
        path.moveTo(polyPts[0].x, polyPts[0].y);
        for (let i = 1; i < polyPts.length; i += 1) path.lineTo(polyPts[i].x, polyPts[i].y);
        const hover = polyHoverRef.current;
        if (hover) {
          path.lineTo(hover.x, hover.y);
          // 回到起点那一截用半透明虚线单独画，提示「点这里闭合」
          if (polyPts.length >= 2) {
            rubberBack = new Path2D();
            rubberBack.moveTo(hover.x, hover.y);
            rubberBack.lineTo(polyPts[0].x, polyPts[0].y);
          }
        }
      } else if (antsPath && showSelectionEdges) {
        path = antsPath;
      }

      // 形状回显：直接按真实颜色画一遍，所见即所得（含 Shift 约束后的端点）
      if (sp) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        const k = dpr * scale;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        drawShape(c, sp);
        painted = true;
        raf = requestAnimationFrame(paint);
        return;
      }

      // 矢量蒙版锚点编辑回显：路径 + 方块锚点（拖动中的点用 live ref）
      const vmEditFrame = vmEditRef.current;
      if (vmEditFrame && tool === "pen") {
        const layer = doc.layers.find((l) => l.id === vmEditFrame.layerId);
        const vm = layer?.vectorMask;
        if (vm && vm.mode === "path" && vm.points.length > 0) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, c.width, c.height);
          const k = dpr * scale;
          ctx.setTransform(k, 0, 0, k, 0, 0);
          const u = 1 / scale;
          ctx.save();
          ctx.strokeStyle = "#ffcf5a";
          ctx.lineWidth = 2 * u;
          const pts = vm.points.map((p, i) =>
            vmEditFrame.dragIdx === i && vmEditFrame.live ? vmEditFrame.live : p,
          );
          const curve = samplePenPath(pts, 8);
          ctx.beginPath();
          ctx.moveTo(curve[0].x, curve[0].y);
          for (let i = 1; i < curve.length; i += 1) ctx.lineTo(curve[i].x, curve[i].y);
          if (vm.closed) ctx.closePath();
          for (const hole of vm.holes ?? []) {
            const hc = samplePenPath(hole, 8);
            if (hc.length === 0) continue;
            ctx.moveTo(hc[0].x, hc[0].y);
            for (let i = 1; i < hc.length; i += 1) ctx.lineTo(hc[i].x, hc[i].y);
            if (vm.closed) ctx.closePath();
          }
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          for (const anchor of pts) {
            ctx.beginPath();
            ctx.rect(anchor.x - 4 * u, anchor.y - 4 * u, 8 * u, 8 * u);
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();
          painted = true;
          raf = requestAnimationFrame(paint);
          return;
        }
      }

      // 钢笔路径回显：平滑曲线 + 锚点 + 到光标的橡皮筋，全部只在浮层上
      const penPts = penPathRef.current;
      if (tool === "pen" && penPts.length > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        const k = dpr * scale;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        const u = 1 / scale;
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6 * u;
        ctx.fillStyle = "#ffffff";
        const curve = samplePenPath(penPts);
        ctx.beginPath();
        if (curve.length > 0) {
          ctx.moveTo(curve[0].x, curve[0].y);
          for (let i = 1; i < curve.length; i += 1) ctx.lineTo(curve[i].x, curve[i].y);
        }
        ctx.stroke();
        for (const anchor of penPts) {
          ctx.beginPath();
          ctx.rect(anchor.x - 3 * u, anchor.y - 3 * u, 6 * u, 6 * u);
          ctx.fill();
          ctx.stroke();
        }
        const cursor = penPathCursorRef.current;
        if (cursor) {
          const tail = penPts[penPts.length - 1];
          ctx.setLineDash([4 * u, 4 * u]);
          ctx.globalAlpha = 0.6;
          ctx.beginPath();
          ctx.moveTo(tail.x, tail.y);
          ctx.lineTo(cursor.x, cursor.y);
          ctx.stroke();
        }
        ctx.restore();
        painted = true;
        raf = requestAnimationFrame(paint);
        return;
      }

      const ft = freeTRef.current;

      if (ft || path || anchorPt || painted || radial || perspectiveActive || moveRead || colorSamplers.length > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        const k = dpr * scale;
        ctx.setTransform(k, 0, 0, k, 0, 0);

        // 径向对称：扇区导线 + 可拖动中心准星，全部只画在浮层上
        if (radial) {
          const u = 1 / scale;
          const cx = radialCenterRef.current?.x ?? radial.center?.x ?? docW / 2;
          const cy = radialCenterRef.current?.y ?? radial.center?.y ?? docH / 2;
          const reach = Math.hypot(docW, docH);
          ctx.save();
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.42;
          ctx.lineWidth = u;
          ctx.setLineDash([5 * u, 6 * u]);
          ctx.beginPath();
          const count = radial.sectors;
          for (let i = 0; i < count; i += 1) {
            const a = (Math.PI * 2 * i) / count;
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + Math.cos(a) * reach, cy + Math.sin(a) * reach);
            if (radial.mirror) {
              ctx.moveTo(cx, cy);
              ctx.lineTo(cx + Math.cos(-a) * reach, cy + Math.sin(-a) * reach);
            }
          }
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2.5 * u;
          ctx.strokeStyle = "rgba(255,255,255,0.95)";
          ctx.beginPath();
          ctx.arc(cx, cy, 7 * u, 0, Math.PI * 2);
          ctx.moveTo(cx - 12 * u, cy);
          ctx.lineTo(cx + 12 * u, cy);
          ctx.moveTo(cx, cy - 12 * u);
          ctx.lineTo(cx, cy + 12 * u);
          ctx.stroke();
          ctx.lineWidth = 1.2 * u;
          ctx.strokeStyle = accent;
          ctx.stroke();
          ctx.restore();
        }

        // 透视导线与灭点手柄：纯浮层提示，拖动灭点只改 ref
        if (perspectiveActive) {
          const st = perspectiveRef.current;
          const u = 1 / scale;
          ctx.save();
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = u;
          ctx.beginPath();
          for (const seg of perspectiveSegments(st, docW, docH)) {
            ctx.moveTo(seg.x1, seg.y1);
            ctx.lineTo(seg.x2, seg.y2);
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
          const colors = ["#ff6b6b", "#5b9bff", "#ffd166"];
          st.points.forEach((vp, i) => {
            const color = colors[i % colors.length];
            ctx.strokeStyle = color;
            ctx.fillStyle = "#ffffff";
            ctx.lineWidth = 2 * u;
            ctx.beginPath();
            ctx.arc(vp.x, vp.y, 6 * u, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(vp.x, vp.y, 2 * u, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.font = `${10 * u}px "Segoe UI", system-ui, sans-serif`;
            ctx.fillText(`VP${i + 1}`, vp.x + 9 * u, vp.y - 8 * u);
          });
          ctx.restore();
        }

        // 裁剪：拖新框时先把框外压暗（松手后由 CropOverlay 接管，见下方 SVG 层）
        const cropView = live && live.tool === "crop" && box ? box : null;
        if (cropView && cropView.w > 0 && cropView.h > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, docW, docH);
          ctx.rect(cropView.x, cropView.y, cropView.w, cropView.h);
          ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
          ctx.fill("evenodd");
          ctx.restore();
        }

        if (path) {
          const u = 1 / scale; // 1 个屏幕像素折算到文档坐标
          const dash = 4 * u;
          ctx.lineWidth = u;
          ctx.setLineDash([dash, dash]);
          ctx.lineDashOffset = -((t / 60) % (dash * 2));
          ctx.strokeStyle = "#000000";
          ctx.stroke(path);
          ctx.lineDashOffset -= dash;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke(path);
          ctx.setLineDash([]);
        }

        if (rubberBack) {
          const u = 1 / scale;
          ctx.save();
          ctx.setLineDash([3 * u, 3 * u]);
          ctx.strokeStyle = "rgba(90, 160, 255, 0.9)";
          ctx.lineWidth = u;
          ctx.stroke(rubberBack);
          ctx.restore();
        }

        // 智能参考线：选区 / 裁剪框的尺寸徽标与中线对齐提示
        if (smartGuides) {
          if (live && box && box.w > 0 && box.h > 0) {
            drawSmart(box.x, box.y, box.w, box.h);
          } else if (ft) {
            drawSmart(ft.cx - ft.w / 2, ft.cy - ft.h / 2, ft.w, ft.h);
          }
        }

        // 取样点：三层同心环 + 十字，保证在任何底图上都看得见
        if (anchorPt) {
          const u = 1 / scale;
          const r = 6 * u;
          const arm = 10 * u;
          ctx.save();
          ctx.lineWidth = 2.5 * u;
          ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
          ctx.beginPath();
          ctx.arc(anchorPt.x, anchorPt.y, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(anchorPt.x - arm, anchorPt.y);
          ctx.lineTo(anchorPt.x + arm, anchorPt.y);
          ctx.moveTo(anchorPt.x, anchorPt.y - arm);
          ctx.lineTo(anchorPt.x, anchorPt.y + arm);
          ctx.stroke();
          ctx.lineWidth = 1.2 * u;
          ctx.strokeStyle = accent;
          ctx.beginPath();
          ctx.arc(anchorPt.x, anchorPt.y, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(anchorPt.x - arm, anchorPt.y);
          ctx.lineTo(anchorPt.x + arm, anchorPt.y);
          ctx.moveTo(anchorPt.x, anchorPt.y - arm);
          ctx.lineTo(anchorPt.x, anchorPt.y + arm);
          ctx.stroke();
          ctx.restore();
        }

        // 色彩取样器：编号圆标 + 十字（PS 直方图面板的取样器工具）
        if (colorSamplers.length > 0) {
          const u = 1 / scale;
          ctx.save();
          ctx.font = `${11 * u}px "Segoe UI", system-ui, sans-serif`;
          colorSamplers.forEach((s, i) => {
            const r = 7 * u;
            ctx.lineWidth = 2 * u;
            ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
            ctx.fillStyle = "rgba(30, 120, 255, 0.9)";
            ctx.beginPath();
            ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#ffffff";
            ctx.fillText(String(i + 1), s.x - 3.5 * u, s.y + 4 * u);
            ctx.strokeStyle = "rgba(255,255,255,0.85)";
            ctx.lineWidth = 1.2 * u;
            ctx.beginPath();
            ctx.moveTo(s.x - 11 * u, s.y);
            ctx.lineTo(s.x - r - 2 * u, s.y);
            ctx.moveTo(s.x + r + 2 * u, s.y);
            ctx.lineTo(s.x + 11 * u, s.y);
            ctx.stroke();
          });
          ctx.restore();
        }

        // 自由变换框：外框 + 八手柄 + 顶部旋转圆点，全部按屏幕像素恒定大小画。
        // 手柄带出现淡入 / 抓取收缩 / 抓取光环，不再硬弹出来（用户说的「手指动画」）。
        if (ft) {
          const u = 1 / scale;
          const cs = transformCorners(ft);
          const ha = handleAnimRef.current;
          const half = handleRadius((FREE_HANDLE_SIZE / 2) * u, ha);
          ctx.save();
          ctx.strokeStyle = accent;
          ctx.fillStyle = "#ffffff";
          ctx.lineWidth = 1.5 * u;
          ctx.globalAlpha = Math.max(0, Math.min(1, ha.appear));

          // 外框
          ctx.beginPath();
          ctx.moveTo(cs[0].x, cs[0].y);
          for (let i = 1; i < 4; i += 1) ctx.lineTo(cs[i].x, cs[i].y);
          ctx.closePath();
          ctx.stroke();

          // 旋转手柄：从顶边中点牵一条引线到圆点
          const rot = freeRotateHandle(ft, scale);
          const midTop = { x: (cs[0].x + cs[1].x) / 2, y: (cs[0].y + cs[1].y) / 2 };
          ctx.beginPath();
          ctx.moveTo(midTop.x, midTop.y);
          ctx.lineTo(rot.x, rot.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(rot.x, rot.y, half, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // 八个缩放手柄
          const hs = freeHandles(ft);
          for (const h of hs) {
            ctx.beginPath();
            ctx.rect(h.x - half, h.y - half, half * 2, half * 2);
            ctx.fill();
            ctx.stroke();
          }

          // 抓取中：在框中心给一圈随呼吸扩散的光环，明确「正抓着变换」
          if (ha.grab > 0.02) {
            const cx = (cs[0].x + cs[2].x) / 2;
            const cy = (cs[0].y + cs[2].y) / 2;
            const pulse = (1.5 + Math.sin(t / 140) * 0.5) * 12 * u;
            ctx.globalAlpha = ha.grab * 0.55;
            ctx.beginPath();
            ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
        // 移动读数：箭头 + 绝对距离徽标，贴在拖拽末端；屏幕像素恒定大小
        if (moveRead && dragRef.current) {
          const u = 1 / scale;
          const start = dragRef.current;
          const end = { x: start.x + moveRead.dx, y: start.y + moveRead.dy };
          ctx.save();
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.75;
          ctx.lineWidth = 1.4 * u;
          ctx.setLineDash([5 * u, 4 * u]);
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.setLineDash([]);
          const label = moveReadoutText(moveRead.dx, moveRead.dy);
          const fs = 12 * u;
          ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
          const tw = ctx.measureText(label).width;
          const bw = tw + 12 * u;
          const bh = 24 * u;
          const bx = Math.min(Math.max(2 * u, end.x - bw / 2), Math.max(2 * u, docW - bw - 2 * u));
          const by = Math.min(Math.max(2 * u, end.y - bh - 10 * u), Math.max(2 * u, docH - bh - 2 * u));
          ctx.globalAlpha = 0.92;
          ctx.fillStyle = cssToastBg;
          ctx.fillRect(bx, by, bw, bh);
          ctx.globalAlpha = 1;
          ctx.fillStyle = cssToastInk;
          ctx.textBaseline = "middle";
          ctx.fillText(label, bx + 6 * u, by + bh / 2);
          ctx.restore();
        }

        painted = !!(path || anchorPt || ft || radial || perspectiveActive || moveRead);
      }
      raf = requestAnimationFrame(paint);
    };

    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [docW, docH, scale, antsPath, showSelectionEdges, selDragging, shapeDragging, anchor, tool, freeActive, smartGuides, guides, polyPts, brush.symmetry, brush.radialSectors, brush.radialMirror, perspective.mode, colorSamplers]);

  /**
   * 洋葱皮幽灵帧：画在主画布下方的独立画布上。
   * 按距离衰减透明度、按前后帧染不同色；只改这块显示画布，不碰文档像素。
   */
  useEffect(() => {
    const c = ghostRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(docW * scale * dpr));
    c.height = Math.max(1, Math.round(docH * scale * dpr));
    const ctx = mustCtx(c);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const vl = activeVideoLayer(doc);
    if (!vl || !onion.enabled) return;
    const v = vl.video;
    const ghosts = onionGhosts(v.frames.length, v.index, onion, (i) => !!v.frames[i].key);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    for (const g of ghosts) {
      const tmp = createSurface(docW, docH);
      const tc = mustCtx(tmp);
      tc.drawImage(v.frames[g.index].surface, 0, 0);
      tc.globalCompositeOperation = "source-atop";
      tc.fillStyle = g.tint;
      tc.fillRect(0, 0, docW, docH);
      tc.globalCompositeOperation = "source-over";
      ctx.globalAlpha = g.alpha;
      ctx.drawImage(tmp, 0, 0);
    }
    ctx.globalAlpha = 1;
  }, [doc, docW, docH, scale, onion]);

  /** 录制一个真实笔画事件；只记文档坐标与笔参数，不记屏幕坐标 */
  const emitRecord = useCallback(
    (
      kind: StrokeEvent["kind"],
      p: { x: number; y: number },
      pressure: number,
      tool: StrokeEvent["tool"],
      mods: { shift: boolean; alt: boolean; ctrl: boolean },
    ) => {
      const rec = recordingRef.current;
      if (!rec) return;
      pushStrokeEvent(rec, {
        strokeId: strokeIdRef.current,
        kind,
        t: performance.now() - recordStartRef.current,
        x: p.x,
        y: p.y,
        pressure,
        tool,
        color: fg,
        size: brush.size,
        flow: brush.flow,
        hardness: brush.hardness,
        tipMask: brush.tipMask ?? null,
        ...mods,
      });
    },
    [fg, brush.size, brush.flow, brush.hardness, brush.tipMask],
  );

  const startRecording = useCallback(() => {
    recordingRef.current = newRecording(docW, docH);
    strokeIdRef.current = 0;
    recordStartRef.current = performance.now();
    setRecording(null);
    setRecordingActive(true);
    setPlaying(false);
    setToast(zh.playback.start);
  }, [docW, docH]);

  const stopRecording = useCallback(() => {
    const rec = recordingRef.current;
    recordingRef.current = null;
    setRecordingActive(false);
    if (rec) setRecording(normalizeRecording(rec));
    setToast(zh.playback.stop);
  }, []);

  const beginPlayback = useCallback(() => {
    if (!recording) return;
    playheadRef.current = 0;
    setProgress(0);
    setPlaying(true);
  }, [recording]);

  const seekPlayback = useCallback(
    (f: number) => {
      const clamped = Math.max(0, Math.min(1, f));
      playheadRef.current = recording ? recordingDuration(recording) * clamped : 0;
      setProgress(clamped);
    },
    [recording],
  );

  /** 只有用户明确点这一键，回放结果才落到新图层；不改活动层 */
  const bakePlayback = useCallback(() => {
    const c = playbackCanvasRef.current;
    if (!c || !recording) return;
    const layer = {
      ...createLayer(doc.width, doc.height, `${zh.playback.title} ${doc.layers.length + 1}`),
      surface: cloneSurface(c),
    };
    const at = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
    const layers = doc.layers.slice();
    layers.splice(at >= 0 ? at + 1 : layers.length, 0, layer);
    onCommit({ ...doc, layers, dirty: true }, zh.playback.bake);
    setPlaying(false);
  }, [doc, onCommit, recording]);

  // 非播放态按进度画一帧；播放态的时间推进交给下面那支 rAF，避免每帧重渲染整个编辑器
  useEffect(() => {
    const c = playbackCanvasRef.current;
    if (!c) return;
    c.width = Math.max(1, docW);
    c.height = Math.max(1, docH);
    if (!recording) {
      mustCtx(c).clearRect(0, 0, c.width, c.height);
    } else if (!playing) {
      renderRecording(c, recording, recordingDuration(recording) * progress);
    }
  }, [recording, progress, playing, docW, docH]);

  useEffect(() => {
    if (!playing || !recording) return;
    let raf = 0;
    let last = performance.now();
    let lastUi = last;
    const tick = (now: number) => {
      playheadRef.current += Math.max(0, now - last) * playbackSpeed;
      last = now;
      const dur = recordingDuration(recording);
      const frac = dur > 0 ? Math.min(1, playheadRef.current / dur) : 1;
      const c = playbackCanvasRef.current;
      if (c) renderRecording(c, recording, playheadRef.current);
      if (now - lastUi > 100) {
        setProgress(frac);
        lastUi = now;
      }
      if (frac >= 1) {
        setPlaying(false);
        setProgress(1);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, recording, playbackSpeed]);

  const onDown = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      lastPointerRef.current = { x: e.clientX, y: e.clientY, inside: true };
      // 旋转视图工具被选中时，左键直接就是转视角
      if (tool === "rotateView") rotToolRef.current = true;
      // 按住 R：拖动画布 = 转视角，不落笔（PS 的旋转视图工具）
      if (rotToolRef.current && !e.ctrlKey && !e.altKey) {
        // 双击 = 视图转正（PS 双击旋转工具同理）
        if (e.detail >= 2) {
          setViewRotation(0);
          e.preventDefault();
          return;
        }
        const c = canvasRef.current;
        if (c) {
          const r = c.getBoundingClientRect();
          rotToolDragRef.current = {
            a0: Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)),
            rot0: rotLiveRef.current,
          };
          e.preventDefault();
          return;
        }
      }
      // 双指手势由原生监听接管：第二根手指不落笔、不拖框。
      if (multiTouchRef.current) return;
      // 新一次按下先掐掉上一段惯性滑行，否则画布会「被拖着走」。
      if (flickRafRef.current !== null) {
        cancelAnimationFrame(flickRafRef.current);
        flickRafRef.current = null;
      }
      const act = activeLayer(doc);
      // 笔杆侧键 / 橡皮端：按用户设置切橡皮、吸管或什么都不做（PS 同款习惯）
      const penAct = penActionFor(e.nativeEvent);
      if (penAct && penAct !== "none") {
        e.preventDefault();
        if (penAct === "eraser") {
          if (tool !== "eraser") {
            setToolChoice("eraser");
            setToast("笔杆按键：已切到橡皮");
          }
        } else if (penAct === "eyedropper") {
          const q = docPoint(e);
          const cv = compRef.current;
          if (cv) {
            try {
              const ctx = cv.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                const d = ctx.getImageData(
                  Math.max(0, Math.min(cv.width - 1, Math.round(q.x))),
                  Math.max(0, Math.min(cv.height - 1, Math.round(q.y))),
                  1, 1,
                ).data;
                setFg(`#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
              }
            } catch { /* 读不到就算了 */ }
          }
          return;
        } else if (penAct === "menu") {
          // 复用画布上的右键菜单：构造一次原生 contextmenu，让已有 handler 接住
          e.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: e.clientX,
              clientY: e.clientY,
              button: 2,
            }),
          );
          return;
        }
        return;
      }
      if (e.button === 1 || spaceDown || tool === "hand") {
        // 中键在 WebView2 里会触发浏览器自动滚动：屏幕上出现上下左右锚点，
        // 指针像被钉住一样，必须先取消默认动作再接管为画布平移。
        if (e.button === 1) e.preventDefault();
        panRef.current = { x: e.clientX, y: e.clientY };
        capturePointer(e.currentTarget, e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      const p = docPoint(e);

      // Alpha 通道绘画中：只有画笔 / 铅笔 / 橡皮能往通道里涂黑白，
      // 其余工具先提示让路，绝不让修饰 / 形状悄悄写到图层上去。
      if (viewAlpha && !usesBrush(tool)) {
        setToast(zh.hint.channelPaintOnlyBrush);
        return;
      }

      // 色阶吸管待命：这一次点击交给参数窗，工具 / 参考线 / 变换全部让路。
      // ref 是一次性的，取完立刻清空，绝不把后续画布操作吞掉。
      const levelPick = levelPickRef.current;
      if (levelPick) {
        levelPickRef.current = null;
        levelPick(p.x, p.y, { shift: e.shiftKey, alt: e.altKey });
        return;
      }

      // 色彩取样器模式：Alt+点击删最近的一个，普通点击取样（上限 9 个），
      // 读数显示在直方图面板里。取完退出模式，不吞后续画布操作。
      if (samplerMode) {
        if (e.altKey && colorSamplers.length > 0) {
          let best = 0;
          let bestD = Infinity;
          colorSamplers.forEach((s, i) => {
            const d = Math.hypot(s.x - p.x, s.y - p.y);
            if (d < bestD) { bestD = d; best = i; }
          });
          setColorSamplers(colorSamplers.filter((_, i) => i !== best));
        } else if (colorSamplers.length < 9) {
          const cv = compRef.current;
          let rgb: [number, number, number] = [0, 0, 0];
          if (cv) {
            try {
              const ctx = cv.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                const d = ctx.getImageData(
                  Math.max(0, Math.min(cv.width - 1, Math.round(p.x))),
                  Math.max(0, Math.min(cv.height - 1, Math.round(p.y))),
                  1, 1,
                ).data;
                rgb = [d[0], d[1], d[2]];
              }
            } catch { /* 跨域画布读不到就置 0 */ }
          }
          setColorSamplers([...colorSamplers, { x: p.x, y: p.y, rgb }]);
        } else {
          setToast(zh.panel.samplerMax);
        }
        setSamplerMode(false);
        return;
      }

      // 径向对称中心准星：命中即拖动中心，不落笔。
      // 这只在使用画笔 / 涂抹类工具、且确实开着径向对称时生效。
      if (
        brush.symmetry === "radial" &&
        (usesBrush(tool) || isSmudgeTool(tool))
      ) {
        const c = radialCenterRef.current ?? { x: docW / 2, y: docH / 2 };
        if (Math.hypot(p.x - c.x, p.y - c.y) <= 12 / scale) {
          radialDragRef.current = true;
          capturePointer(e.currentTarget, e.pointerId);
          return;
        }
      }

      // 透视灭点手柄：命中即拖动，导线与吸附实时跟着变，不落笔。
      if (perspectiveRef.current.mode !== "off" && !guidesLocked) {
        const pts = perspectiveRef.current.points;
        const hitR = 10 / scale;
        for (let i = 0; i < pts.length; i += 1) {
          if (Math.hypot(p.x - pts[i].x, p.y - pts[i].y) <= hitR) {
            vpDragRef.current = i;
            capturePointer(e.currentTarget, e.pointerId);
            return;
          }
        }
      }

      // 分析工具：标尺拖一段量距离/角度，计数工具落一个编号点。
      // 两者都只画在浮层上，一个像素都不碰图层。
      if (tool === "ruler") {
        measureStartRef.current = { x: p.x, y: p.y };
        setMeasureLine({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
        capturePointer(e.currentTarget, e.pointerId);
        return;
      }
      if (tool === "count") {
        setCounters((prev) => {
          setToast(`计数 ${prev.length + 1}`);
          return [...prev, { x: p.x, y: p.y }];
        });
        return;
      }

      // 自由变换进行中：画布上的一切指针动作都归这八个手柄 + 旋转圆点 + 框内平移管。
      // 命中判定按「屏幕像素」折算回文档坐标，所以放大缩小都不影响手感。
      const tf0 = freeTRef.current;
      if (tf0) {
        capturePointer(e.currentTarget, e.pointerId);
        const hitR = FREE_HANDLE_HIT / scale;
        const rot = freeRotateHandle(tf0, scale);
        const hs = freeHandles(tf0);
        let mode: "move" | "scale" | "rotate" = "move";
        let handle = -1;
        if (Math.hypot(p.x - rot.x, p.y - rot.y) <= hitR) {
          mode = "rotate";
        } else {
          for (let i = 0; i < hs.length; i += 1) {
            if (Math.hypot(p.x - hs[i].x, p.y - hs[i].y) <= hitR) {
              mode = "scale";
              handle = i;
              break;
            }
          }
        }
        freeDragRef.current = { mode, handle, start: tf0, grab: p };
        return;
      }

      // 参考线优先于工具：指针贴近某条未锁定的参考线时，按住即拖动它，
      // 拖出画布松手即删除 —— 与 PS 的手感一致。
      if (extras && showGuides && !guidesLocked) {
        const hitR = 4 / scale;
        let axis: "x" | "y" | null = null;
        let index = -1;
        for (let i = 0; i < guides.x.length; i += 1) {
          if (Math.abs(p.x - guides.x[i]) <= hitR) {
            axis = "x";
            index = i;
            break;
          }
        }
        if (axis === null) {
          for (let i = 0; i < guides.y.length; i += 1) {
            if (Math.abs(p.y - guides.y[i]) <= hitR) {
              axis = "y";
              index = i;
              break;
            }
          }
        }
        if (axis && index >= 0) {
          guideDragRef.current = { axis, index, pos: 0 };
          capturePointer(e.currentTarget, e.pointerId);
          return;
        }
      }

      // 选区与裁剪作用于整份文档：不受图层锁定影响，没有活动图层也能用
      if (
        isSelectionTool(tool) ||
        tool === "crop" ||
        tool === "artboard" ||
        tool === "slice" ||
        tool === "sliceSelect"
      ) {
        if ((tool === "slice" || tool === "sliceSelect") && slicesLocked) {
          setToast("切片已锁定：先在选项栏解锁");
          return;
        }
        capturePointer(e.currentTarget, e.pointerId);
        setError("");
        if (tool === "artboard" || tool === "slice") {
          selRef.current = {
            tool,
            a: p,
            b: p,
            points: [p],
            mode: "new",
          };
          setSelDragging(true);
          return;
        }
        if (tool === "sliceSelect") {
          const list = doc.slices ?? [];
          for (let i = list.length - 1; i >= 0; i -= 1) {
            const r = list[i];
            if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) {
              sliceDragRef.current = { index: i, grab: p, box: { ...r } };
              setSelDragging(true);
              return;
            }
          }
          setToast("切片选择：点中一个已有切片才能拖动（切片工具拖出新切片）");
          return;
        }
        if (tool === "objectSelect") {
          if (!act || act.kind !== "pixel") {
            setError(zh.selection.noPixelLayer);
            return;
          }
          runSubjectSelection(
            act.id,
            modeWithMods(e.shiftKey, e.altKey, selectionMode),
          );
          return;
        }
        if (tool === "quickSelect") {
          selRef.current = {
            tool: "quickSelect",
            a: p,
            b: p,
            points: [p],
            mode: modeWithMods(e.shiftKey, e.altKey, selectionMode),
          };
          setSelDragging(true);
          return;
        }
        if (tool === "magneticLasso") {
          selRef.current = {
            tool: "magneticLasso",
            a: p,
            b: p,
            points: [p],
            mode: modeWithMods(e.shiftKey, e.altKey, selectionMode),
          };
          setSelDragging(true);
          return;
        }
        if (tool === "wand") {
          // 「对所有图层取样」时按合成结果取色；否则只看当前像素层
          // 要生成选区蒙版，必须与文档同尺寸 —— 不能用缩小版合成
          const src =
            sampleAllLayers || !act || act.kind !== "pixel" ? fullComposite() : act.surface;
          const shape = src ? wandMask(src, p, tolerance, contiguous) : null;
          if (shape) {
            commitSelection(
              combineSelection(doc.selection, shape, modeWithMods(e.shiftKey, e.altKey, selectionMode)),
            );
          }
          return;
        }
        if (tool === "polyLasso") {
          if (!polyPts) {
            polyModeRef.current = modeWithMods(e.shiftKey, e.altKey, selectionMode);
            setPolyPts([p]);
          } else {
            const first = polyPts[0];
            const last = polyPts[polyPts.length - 1];
            const hitR = 10 / scale;
            if (polyPts.length >= 3 && Math.hypot(p.x - last.x, p.y - last.y) <= 1) {
              // 双击：两下 pointerdown 落在同一点，第二下闭合
              commitPoly(polyPts);
            } else if (
              polyPts.length >= 3 &&
              Math.hypot(p.x - first.x, p.y - first.y) <= hitR
            ) {
              // 点回起点附近：闭合
              commitPoly(polyPts);
            } else if (Math.hypot(p.x - last.x, p.y - last.y) > 1) {
              setPolyPts([...polyPts, p]);
            }
          }
          return;
        }
        if (tool === "singleRow" || tool === "singleColumn") {
          const x = Math.round(p.x);
          const y = Math.round(p.y);
          const shape =
            tool === "singleRow"
              ? rectMask(docW, docH, { x: 0, y }, { x: docW, y: y + 1 })
              : rectMask(docW, docH, { x, y: 0 }, { x: x + 1, y: docH });
          commitSelection(
            combineSelection(doc.selection, shape, modeWithMods(e.shiftKey, e.altKey, selectionMode)),
          );
          return;
        }
        if (tool === "crop") {
          // 已经有一个待确认的裁剪框：先判八个手柄，再判框内（整体挪），
          // 点在框外才是「重新框一块」
          const hold = cropHoldRef.current;
          if (hold && hold.w >= 4 && hold.h >= 4) {
            const r = 11 / scale;
            const hx = [0, 0.5, 1, 1, 1, 0.5, 0, 0];
            const hy = [0, 0, 0, 0.5, 1, 1, 1, 0.5];
            let hit = -1;
            for (let i = 0; i < 8; i += 1) {
              const hxp = hold.x + hold.w * hx[i];
              const hyp = hold.y + hold.h * hy[i];
              if (Math.hypot(p.x - hxp, p.y - hyp) <= r) {
                hit = i;
                break;
              }
            }
            if (hit >= 0) {
              cropDragRef.current = { mode: "resize", handle: hit, box: { ...hold }, grab: p };
              setSelDragging(true);
              return;
            }
            const inside =
              p.x > hold.x && p.x < hold.x + hold.w && p.y > hold.y && p.y < hold.y + hold.h;
            if (inside) {
              cropDragRef.current = { mode: "move", handle: -1, box: { ...hold }, grab: p };
              setSelDragging(true);
              return;
            }
            setCropBox(null);
          }
          selRef.current = { tool: "crop", a: p, b: p, points: [p], mode: "new" };
          setSelDragging(true);
        } else if (tool === "marquee" || tool === "ellipse" || tool === "lasso") {
          selRef.current = {
            tool,
            a: p,
            b: p,
            points: [p],
            mode: modeWithMods(e.shiftKey, e.altKey, selectionMode),
          };
          setSelDragging(true);
        }
        return;
      }

      if (tool === "colorSampler") {
        const cv = compRef.current;
        let rgb: [number, number, number] = [0, 0, 0];
        if (cv) {
          try {
            const ctx = cv.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              const d = ctx.getImageData(
                Math.max(0, Math.min(cv.width - 1, Math.round(p.x))),
                Math.max(0, Math.min(cv.height - 1, Math.round(p.y))),
                1,
                1,
              ).data;
              rgb = [d[0], d[1], d[2]];
            }
          } catch {
            /* 跨域画布读不到就置 0 */
          }
        }
        if (e.altKey && colorSamplers.length > 0) {
          let best = 0;
          let bestD = Infinity;
          colorSamplers.forEach((s, i) => {
            const d = Math.hypot(s.x - p.x, s.y - p.y);
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          });
          setColorSamplers(colorSamplers.filter((_, i) => i !== best));
          setToast("已删除最接近的颜色取样点");
          return;
        }
        if (colorSamplers.length >= 9) {
          setToast(zh.panel.samplerMax);
          return;
        }
        setColorSamplers([...colorSamplers, { x: p.x, y: p.y, rgb }]);
        setToast(`颜色取样 #${colorSamplers.length + 1} · RGB(${rgb.join(", ")})`);
        return;
      }
      if (tool === "note") {
        const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
        const line = `[${stamp} @ ${Math.round(p.x)},${Math.round(p.y)}] `;
        onCommit({ ...doc, note: `${doc.note ? `${doc.note}\n` : ""}${line}`, dirty: true }, "添加注释");
        setUtilPanel("notes");
        setToast("注释已追加，右侧面板可编辑");
        return;
      }

      // 文字：单击落一个文本框，输入确认后整段栅格化成像素。
      // 不受图层锁定影响 —— 确认时若当前层锁着，会自动在它上面另开一层。
      if (isTextTool(tool)) {
        setError("");
        setTextEdit({ x: p.x, y: p.y, value: "" });
        return;
      }

      if (!act) return;
      if (tool === "zoom") {
        zoom(scale * (e.altKey ? 1 / ZOOM_STEP : ZOOM_STEP));
        return;
      }
      if (tool === "eyedropper") {
        // 按住不放就是连续取色：拖动扫过哪片就取哪片的颜色，松手停
        pickingRef.current = true;
        capturePointer(e.currentTarget, e.pointerId);
        const hex = pickColorArea(act.surface, p.x, p.y, getSampleSize());
        if (hex) {
          setFg(hex);
          setToast(`${zh.hint.picked} ${hex.toUpperCase()}`);
        }
        return;
      }
      // Alt + 单击：画笔 / 形状工具临时变吸管（PS 老习惯），取完色直接接着画
      // 修饰工具不在此列 —— 它们的 Alt 是「定取样点」，各归各的。
      // 混合器画笔的 Alt 是「吸材质进笔」，不是临时吸管，别在这里抢先吞掉。
      if (e.altKey && tool !== "mixerBrush" && (usesBrush(tool) || isShapeTool(tool))) {
        const hex = pickColorArea(act.surface, p.x, p.y, getSampleSize());
        if (hex) {
          setFg(hex);
          setToast(`${zh.hint.picked} ${hex.toUpperCase()}`);
        }
        return;
      }
      if (act.locked) {
        setError(zh.hint.layerLocked);
        return;
      }
      if (tool === "redEye") {
        const r = Math.max(4, retouch.size / 2);
        const darken = Math.min(100, Math.max(0, retouch.strength)) / 100;
        const next = cloneSurface(act.surface);
        const ctx = next.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        const x0 = Math.max(0, Math.floor(p.x - r));
        const y0 = Math.max(0, Math.floor(p.y - r));
        const w = Math.min(next.width - x0, Math.ceil(r * 2));
        const h = Math.min(next.height - y0, Math.ceil(r * 2));
        if (w <= 0 || h <= 0) return;
        const img = ctx.getImageData(x0, y0, w, h);
        let n = 0;
        for (let i = 0; i < img.data.length; i += 4) {
          const rr = img.data[i];
          const gg = img.data[i + 1];
          const bb = img.data[i + 2];
          if (rr > 70 && rr > gg * 1.35 && rr > bb * 1.35) {
            const v = (gg + bb) / 2;
            img.data[i] = Math.round(rr * (1 - darken) + v * darken);
            n += 1;
          }
        }
        if (n === 0) {
          setToast("这一块没检测到红眼");
          return;
        }
        ctx.putImageData(img, x0, y0);
        onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, "红眼");
        setToast(`红眼已去除 · ${n} 像素`);
        return;
      }
      if (tool === "spotHeal" || tool === "patch") {
        const r = Math.max(6, retouch.size / 2);
        const next = cloneSurface(act.surface);
        const ctx = mustCtx(next);
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.clip();
        // 硬度越高，融合半径越小；强度越高，周围纹理参与越多。
        const blurPx = Math.max(
          1,
          r * (0.08 + ((100 - retouch.hardness) / 100) * 0.45) * (0.35 + retouch.strength / 100),
        );
        ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
        ctx.drawImage(act.surface, 0, 0);
        ctx.filter = "none";
        ctx.restore();
        onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, tool === "patch" ? "修补" : "污点修复");
        setToast(tool === "patch" ? "修补：已用周围纹理融合" : "污点修复：已融合");
        return;
      }
      if (tool === "colorReplace") {
        const src = sampleAllLayers ? fullComposite() : act.surface;
        const shape = src ? wandMask(src, p, tolerance, contiguous) : null;
        if (!shape) {
          setToast("没找到可替换的相近颜色");
          return;
        }
        const next = cloneSurface(act.surface);
        const ctx = mustCtx(next);
        const ink = createSurface(docW, docH);
        const ictx = mustCtx(ink);
        ictx.fillStyle = fg;
        ictx.fillRect(0, 0, docW, docH);
        ictx.globalCompositeOperation = "destination-in";
        ictx.drawImage(shape, 0, 0);
        ctx.drawImage(ink, 0, 0);
        onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, "颜色替换");
        setToast(`颜色替换为 ${fg.toUpperCase()}`);
        return;
      }
      if (tool === "patternStamp") {
        const pat = patternById(stampPatternRef.current) ?? latestPattern();
        if (!pat) {
          setError("图案库是空的：先框一块，编辑 > 定义图案");
          return;
        }
        const next = cloneSurface(act.surface);
        const ctx = mustCtx(next);
        const r = Math.max(4, retouch.size / 2);
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.clip();
        const fill = ctx.createPattern(pat, "repeat");
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
        }
        ctx.restore();
        onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, "图案图章");
        setToast("图案图章：已盖印当前图案");
        return;
      }
      if (tool === "backgroundEraser") {
        const src = sampleAllLayers ? fullComposite() : act.surface;
        const shape = src ? wandMask(src, p, tolerance, contiguous) : null;
        if (!shape) return;
        const next = cloneSurface(act.surface);
        const ctx = mustCtx(next);
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(shape, 0, 0);
        ctx.restore();
        onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, "背景橡皮擦");
        setToast("背景橡皮擦：已擦掉所有相近底色");
        return;
      }
      // 调整层与组都没有自己的像素（surface 只是 1×1 占位），画笔落上去只会
      // 把占位面画花，画面上什么也看不见 —— 直接拦下来说清楚。
      // 例外是移动工具：拖动一个组在画面上就是把它整棵子树一起搬走。
      if (act.kind === "group" && tool !== "move" && !isAdjustmentBrushTool(tool)) {
        setError(zh.hint.layerGroupDenied);
        return;
      }
      if (act.kind === "adjust" && !isAdjustmentBrushTool(tool)) {
        // 只是"这层没有像素可画"，不是错误 —— 用灰色提示，红色错误太吓人
        setToast(zh.hint.layerAdjustDenied);
        return;
      }
      setError("");
      capturePointer(e.currentTarget, e.pointerId);

      if (isAdjustmentBrushTool(tool)) {
        if (adjustBrushRefused(doc)) {
          setError(zh.options.adjustBrushIndexedAlert);
          return;
        }
        const existing = adjustBrushTargetLayer(doc, adjustBrush.kind, adjustTargetRef.current);
        let work = doc;
        let mask: HTMLCanvasElement;
        let layerId: string;
        let created = false;
        if (existing?.mask) {
          layerId = existing.id;
          // 从当前蒙版副本起笔，不让这一笔直接改到文档里的画布
          mask = cloneSurface(existing.mask);
          setToast(
            zh.options.adjustBrushEditing.replace(
              "{name}",
              existing.adjust ? adjustDef(existing.adjust.id).label : existing.name,
            ),
          );
        } else {
          const fresh = createMask(docW, docH);
          if (doc.selection) {
            // 选区直接成为初始蒙版：白色填充按选区 alpha 裁一刀
            const mctx = mustCtx(fresh);
            mctx.fillStyle = "#ffffff";
            mctx.fillRect(0, 0, docW, docH);
            mctx.globalCompositeOperation = "destination-in";
            mctx.drawImage(doc.selection, 0, 0);
            mctx.globalCompositeOperation = "source-over";
          }
          const built = buildAdjustBrushDoc(doc, adjustBrush.kind as AdjustBrushKind, fresh);
          work = built.doc;
          layerId = built.layerId;
          mask = fresh;
          created = true;
          // 新层只进预览文档，不改 activeLayerId（调色台变脸的老坑）
          previewDocRef.current = work;
          markInteracting();
          setToast(
            zh.options.adjustBrushCreated.replace(
              "{name}",
              adjustDef(adjustBrushEntryFor(adjustBrush.kind).adjustId).label,
            ),
          );
        }
        const s = new Stroke(
          docW,
          docH,
          { ...brush, color: "#ffffff" },
          adjustBrush.subtract,
          null,
        );
        s.setPen(penSampleOf(e.nativeEvent));
        s.begin(p.x, p.y, pressureFrom(e, brush.penPressure !== false), e.timeStamp);
        adjustPaintRef.current = {
          doc: work,
          layerId,
          baseMask: mask,
          subtract: adjustBrush.subtract,
          stroke: s,
          created,
        };
        adjustTargetRef.current = layerId;
        scheduleRender();
        return;
      }

      if (tool === "magicEraser") {
        // 与魔棒同一套容差判定，只是「选中」变成「擦成透明」；一笔一步可撤销
        const src = sampleAllLayers ? fullComposite() : act.surface;
        const shape = src ? wandMask(src, p, tolerance, contiguous) : null;
        if (!shape) return;
        const next = cloneSurface(act.surface);
        const nctx = mustCtx(next);
        nctx.save();
        nctx.globalCompositeOperation = "destination-out";
        nctx.drawImage(shape, 0, 0);
        nctx.restore();
        const layers = doc.layers.map((l) => (l.id === act.id ? { ...l, surface: next } : l));
        onCommit({ ...doc, layers, dirty: true }, zh.tools.magicEraser);
        return;
      }
      if (tool === "pathSelect" || tool === "directSelect") {
        const vm = act.vectorMask;
        if (!vm) {
          setError("当前图层没有矢量蒙版路径：先用钢笔或自由钢笔画一条");
          return;
        }
        vmEditRef.current = { layerId: act.id, dragIdx: -1, moved: false, live: null };
        if (tool === "directSelect") {
          const hit = hitVectorAnchor(vm.points, p.x, p.y, 8 / scale);
          if (hit >= 0) {
            vmEditRef.current.dragIdx = hit;
            vmEditRef.current.live = { x: vm.points[hit].x, y: vm.points[hit].y };
            setToast(`直接选择：拖动第 ${hit + 1} 个锚点`);
          } else {
            setToast("直接选择：点中锚点才能拖（空白处不添加）");
          }
        } else {
          setToast("路径选择：已选中这条矢量路径，可在路径面板继续操作");
        }
        scheduleRender();
        return;
      }
      if (tool === "freePen" || tool === "curvaturePen") {
        pathDrawRef.current = { tool, points: [p] };
        capturePointer(e.currentTarget, e.pointerId);
        setToast(
          tool === "freePen"
            ? "自由钢笔：按住拖出一条路径，松手生成矢量蒙版"
            : "弯度钢笔：拖出路径后自动平滑，松手生成矢量蒙版",
        );
        scheduleRender();
        return;
      }
      if (tool === "pen") {
        const q = snapPoint(p.x, p.y);
        // 矢量蒙版编辑模式：命中锚点则拖动；Alt+点击删点；空白处落新点。
        const vmEdit = vmEditRef.current;
        const vmLayer = vmEdit ? doc.layers.find((l) => l.id === vmEdit.layerId) : null;
        const vm = vmLayer?.vectorMask;
        if (vmEdit && vm && vm.mode === "path") {
          const hit = hitVectorAnchor(vm.points, p.x, p.y, 8 / scale);
          if (e.altKey && hit >= 0) {
            // Alt+点击锚点 = 删除该锚点（PS 直接选择工具的语义）
            const pts = vm.points.filter((_, i) => i !== hit);
            if (pts.length < (vm.closed ? 3 : 2)) {
              setToast("路径至少需要 3 个点（闭合）或 2 个点（开放）");
              return;
            }
            onCommit(
              updateLayer(doc, vmLayer!.id, { vectorMask: { ...vm, points: pts } }),
              "删除矢量蒙版锚点",
            );
            return;
          }
          if (hit >= 0) {
            vmEdit.dragIdx = hit;
            vmEdit.moved = false;
            vmEdit.live = { x: vm.points[hit].x, y: vm.points[hit].y };
            return;
          }
          // 空白落新点：插到最近的边之后，保持路径顺序
          const insertAt = insertAnchorAt(vm.points, p.x, p.y, vm.closed);
          const pts = vm.points.slice();
          pts.splice(insertAt, 0, q);
          onCommit(
            updateLayer(doc, vmLayer!.id, { vectorMask: { ...vm, points: pts } }),
            "添加矢量蒙版锚点",
          );
          return;
        }
        // 钢笔逐点落锚：不进文档、不入历史，双击 / 右键才描边落库。
        if (e.altKey && penPathRef.current.length > 0) penPathRef.current.pop();
        else penPathRef.current.push(q);
        penPathCursorRef.current = q;
        scheduleRender();
        return;
      }
      if (isShapeTool(tool)) {
        const leaf = tool === "leafPen";
        shapeRef.current = {
          kind: tool === "customShape" ? customShapeKind : SHAPE_KIND[tool],
          a: p,
          b: p,
          fill: shape.fill,
          stroke: shape.stroke,
          strokeWidth: shape.strokeWidth,
          strokeType: shape.strokeType,
          strokeAlign: shape.strokeAlign,
          lineCap: shape.lineCap,
          lineJoin: shape.lineJoin,
          dashLength: shape.dashLength,
          gapLength: shape.gapLength,
          starPoints: shape.starPoints,
          starInner: shape.starInner,
          cornerRadius: tool === "frame" ? 0 : 18,
          polygonSides: tool === "polygon" ? 6 : 5,
          fillColor: fg,
          strokeColor: bg,
          // 框架只有描边，没有填充；描边必须用前景色，否则默认白描边落在白底上等于没画
          ...(tool === "frame"
            ? { fill: false, stroke: true, strokeWidth: Math.max(8, shape.strokeWidth), strokeColor: fg }
            : {}),
          ...(leaf
            ? {
                points: [p] as LeafPoint[],
                leafMode: shape.leafMode,
                leafSmooth: shape.leafSmooth,
                leafBlur: shape.leafBlur,
              }
            : {}),
        };
        if (leaf) leafRawRef.current = [p];
        setShapeDragging(true);
        return;
      }
      if (isSmudgeTool(tool)) {
        // 涂抹的颜色来自画布本身，不是前景色；选区 / Alpha 锁定都走蒙版限制
        const s = new SmudgeStroke(act.surface, {
          size: brush.size,
          hardness: brush.hardness,
          flow: brush.flow,
          strength: smudgeStrength,
          angle: smudgeAngle,
          roundness: brush.roundness,
          radial: radialConfigFrom(brush, { x: docW / 2, y: docH / 2 }),
        }, paintingMask(doc, act));
        s.begin(p.x, p.y, pressureFrom(e, brush.penPressure !== false));
        smudgeRef.current = s;
        scheduleRender();
        return;
      }
      if (tool === "mixerBrush") {
        const ml = activeLayer(doc);
        if (!ml || ml.kind === "adjust" || ml.locked) {
          setToast("混合器画笔需要未锁定的像素层");
          return;
        }
        if (e.altKey) {
          const picked = MixerStroke.sample(ml.surface, p.x, p.y);
          mixerLoadedRef.current = picked;
          setToast(picked ? `已吸入材质颜色 ${picked}` : "吸取点超出画布");
          return;
        }
        const ms = new MixerStroke(
          docW,
          docH,
          brush,
          mixerParams,
          ml.surface,
          mixerLoadedRef.current,
          fg,
          paintingMask(doc, ml),
        );
        ms.setPen(penSampleOf(e.nativeEvent));
        ms.begin(p.x, p.y, pressureFrom(e, brush.penPressure !== false), e.timeStamp);
        mixerStrokeRef.current = ms;
        scheduleRender();
        return;
      }
      if (usesBrush(tool)) {
        // 铅笔：硬边、全流量、无抖动、无平滑 —— 只换参数，走同一条笔画管线
        const settings =
          tool === "pencil"
            ? {
                ...brush,
                color: fg,
                hardness: 100,
                flow: 100,
                opacity: 100,
                spacing: 4,
                jitter: 0,
                sizeJitter: 0,
                opacityJitter: 0,
                flowJitter: 0,
                scatterCount: 1,
                scatterCountJitter: 0,
                smoothing: 0,
                texture: "none" as const,
                tip: "round" as const,
              }
            : { ...brush, color: brush.dualMix ? mixHex(fg, bg, brush.dualMix / 100) : fg };
        // 数位板：落笔时读取 tilt / twist / 擦除笔端；翻笔自动临时切橡皮擦
        const pen = penSampleOf(e.nativeEvent);
        const eraserEnd =
          pen.eraser && pen.pointerType === "pen" && settings.penEraser !== false;
        const s = new Stroke(
          docW,
          docH,
          settings,
          tool === "eraser" || eraserEnd,
          paintingMask(doc, act),
        );
        s.setPen(pen);
        const press = pressureFrom(e, brush.penPressure !== false);
        // 录制真实落笔（文档坐标 + 笔参数）；涂抹的取样依赖当时画布，明确不记
        strokeIdRef.current += 1;
        emitRecord(
          "down",
          p,
          press,
          tool as StrokeEvent["tool"],
          { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey },
        );
        // Shift+单击：从上一落点连直线（速查面板承诺的行为，这次是真的）。
        // 期间锁定 onMove 的轨迹喂点，终点严格=按下点，两点必成直线。
        const from = e.shiftKey ? lastPaintPointRef.current : null;
        if (from) {
          lineLockRef.current = true;
          s.begin(from.x, from.y, press, e.timeStamp);
          const end = snapPerspective(p);
          s.extend(end.x, end.y, press, e.timeStamp);
          lastPaintPointRef.current = p;
        } else {
          s.begin(p.x, p.y, press, e.timeStamp);
        }
        strokeRef.current = s;
        pumpStroke();
        // 整笔固定用按下那一刻的档位：快路径只合成一次底图，档位一变底图就作废
        strokeCapRef.current = CAP_STEPS[capIdxRef.current];
        if (e.pointerType === "mouse") resetVelocityPressure();
        scheduleRender();
        return;
      }
      if (isRetouchTool(tool)) {
        const mode = tool as RetouchMode;
        // Alt + 单击：仿制 / 修复在这里定取样点，本身不落笔
        if (e.altKey && needsSample(mode)) {
          setAnchor(p);
          setToast(zh.options.cloneSampled);
          return;
        }
        if (needsSample(mode) && !anchor) {
          setError(zh.options.cloneNeedSample);
          return;
        }
        // 历史记录画笔：从上一步快照里取同 id（退回同名）的层像素当取样源。
        // 只有这一步真读历史，其余修饰工具不碰历史栈。
        let historySource: HTMLCanvasElement | null = null;
        if (mode === "historyBrush") {
          const past = onPeekHistory(historyIndex - 1);
          const srcLayer =
            past?.layers.find((l) => l.id === act.id) ??
            past?.layers.find((l) => l.name === act.name && l.kind === "pixel") ??
            null;
          historySource = srcLayer?.surface ?? null;
          if (!historySource) {
            setError("没有可还原的上一步（历史记录画笔需要一个历史快照）");
            return;
          }
        }
        const rt = new RetouchStroke(act.surface, { ...retouch, mode }, {
          anchor: needsSample(mode) ? anchor : null,
          mask: paintingMask(doc, act),
          historySource,
        });
        rt.begin(p.x, p.y, pressureFrom(e, brush.penPressure !== false), e.timeStamp);
        rt.pull();
        retouchRef.current = rt;
        scheduleRender();
        return;
      }
      if (tool === "bucket") {
        // 与渐变同理：floodFill 就地改像素，必须换引用，否则主画布命中旧缩小缓存。
        const next = cloneSurface(act.surface);
        if (floodFill(next, p.x, p.y, fg, tolerance, paintingMask(doc, act), contiguous)) {
          onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, zh.tools.bucket);
        }
        return;
      }
      if (tool === "gradient") {
        gradRef.current = { from: p, to: p };
        return;
      }
      if (tool === "move") {
        /**
         * 自动选择：从栈顶往下找第一个此处不透明的可见像素层。
         *
         * 只在按下这一瞬间读一次 1×1 像素（不是每帧），所以哪怕 24MP、几十层也不卡；
         * 命中后挑中它，pointerup 再按挑中的 id 落库 —— 不依赖 React 状态是否已刷新。
         */
        autoPickRef.current = null;
        /**
         * 只在「没有选区、也不在编辑蒙版」时自动挑层。
         *
         * 否则用户明明圈了一块要搬选区里的像素，按下却被自动选择换成下面
         * 那层（常见是背景），结果变成搬整块背景、图层本身纹丝不动。
         */
        if (autoSelectLayer && !doc.selection && !maskEdit) {
          for (let i = doc.layers.length - 1; i >= 0; i -= 1) {
            const l = doc.layers[i];
            if (!l.visible || l.kind !== "pixel" || !l.surface || l.locked) continue;
            const sx = Math.floor(p.x);
            const sy = Math.floor(p.y);
            if (sx < 0 || sy < 0 || sx >= l.surface.width || sy >= l.surface.height) continue;
            const alpha = mustCtx(l.surface).getImageData(sx, sy, 1, 1).data[3];
            if (alpha > 8) {
              if (l.id !== doc.activeLayerId) {
                autoPickRef.current = l.id;
                onPreview(selectLayer(doc, l.id));
              }
              break;
            }
          }
        }
        dragRef.current = p;
        moveRef.current = { dx: 0, dy: 0 };
        // 整段拖拽锁一个合成档位：档位一抖，所有按尺寸建的缓存就得重建
        moveCapRef.current = CAP_STEPS[capIdxRef.current];
      }
    },
    [
      doc,
      docPoint,
      brush,
      adjustBrush,
      retouch,
      shape,
      customShapeKind,
      anchor,
      fg,
      bg,
      scheduleRender,
      sampleAllLayers,
      smudgeStrength,
      smudgeAngle,
      paintingMask,
      snapPerspective,
      emitRecord,
      scale,
      spaceDown,
      tolerance,
      contiguous,
      selectionMode,
      commitSelection,
      commitPoly,
      polyPts,
      tool,
      zoom,
      onCommit,
      guides,
      showGuides,
      guidesLocked,
      extras,
      docW,
      docH,
      samplerMode,
      colorSamplers,
    ],
  );

  const onMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      syncCursor(e.clientX, e.clientY);
      lastPointerRef.current = { x: e.clientX, y: e.clientY, inside: true };
      const rotT = rotToolDragRef.current;
      if (rotT) {
        const c = canvasRef.current;
        if (c) {
          const r = c.getBoundingClientRect();
          const a = Math.atan2(
            e.clientY - (r.top + r.height / 2),
            e.clientX - (r.left + r.width / 2),
          );
          let deg = rotT.rot0 + ((a - rotT.a0) * 180) / Math.PI;
          if (e.shiftKey) deg = Math.round(deg / 15) * 15;
          setViewRotation(deg);
        }
        return;
      }
      // 裁剪框悬停：手柄给对应方向的缩放光标、框内给移动光标（PS 的手感）
      if (tool === "crop" && !cropDragRef.current) {
        const hold = cropHoldRef.current;
        const cv = canvasRef.current;
        if (cv) {
          let cur = "crosshair";
          if (hold) {
            const q0 = docPoint(e);
            const r = 11 / scale;
            const hx = [0, 0.5, 1, 1, 1, 0.5, 0, 0];
            const hy = [0, 0, 0, 0.5, 1, 1, 1, 0.5];
            const cursors = [
              "nwse-resize",
              "ns-resize",
              "nesw-resize",
              "ew-resize",
              "nwse-resize",
              "ns-resize",
              "nesw-resize",
              "ew-resize",
            ];
            for (let i = 0; i < 8; i += 1) {
              if (
                Math.hypot(q0.x - (hold.x + hold.w * hx[i]), q0.y - (hold.y + hold.h * hy[i])) <= r
              ) {
                cur = cursors[i];
                break;
              }
            }
            if (
              cur === "crosshair" &&
              q0.x > hold.x &&
              q0.x < hold.x + hold.w &&
              q0.y > hold.y &&
              q0.y < hold.y + hold.h
            ) {
              cur = "move";
            }
          }
          if (cv.style.cursor !== cur) cv.style.cursor = cur;
        }
      }
      // 已松手待确认的裁剪框：拖手柄改边、拖框内整体挪（PS 的规矩）
      if (cropDragRef.current) {
        const d = cropDragRef.current;
        const q = docPoint(e);
        const b = d.box;
        if (d.mode === "move") {
          let x = b.x + (q.x - d.grab.x);
          let y = b.y + (q.y - d.grab.y);
          x = Math.max(0, Math.min(docW - b.w, x));
          y = Math.max(0, Math.min(docH - b.h, y));
          setCropBox({ x, y, w: b.w, h: b.h });
        } else {
          const left = d.handle === 0 || d.handle === 6 || d.handle === 7;
          const right = d.handle === 2 || d.handle === 3 || d.handle === 4;
          const top = d.handle === 0 || d.handle === 1 || d.handle === 2;
          const bottom = d.handle === 4 || d.handle === 5 || d.handle === 6;
          let x0 = b.x;
          let x1 = b.x + b.w;
          let y0 = b.y;
          let y1 = b.y + b.h;
          if (left) x0 = Math.max(0, Math.min(x1 - CROP_MIN, q.x));
          if (right) x1 = Math.min(docW, Math.max(x0 + CROP_MIN, q.x));
          if (top) y0 = Math.max(0, Math.min(y1 - CROP_MIN, q.y));
          if (bottom) y1 = Math.min(docH, Math.max(y0 + CROP_MIN, q.y));
          /*
           * 锁比例：两个来源合流成一件事。
           *   · 选项条选了预设比例 → 一直锁着；按住 Shift 临时解放成自由拉伸
           *   · 没选预设           → 只有按住 Shift 才锁成当前框的比例
           * 都是「Shift 反过来」，和提示语里写的「Shift 临时解锁」一致。
           * 只对四角手柄生效：先按指针定出宽，再由比例反推高，锚点是"对面那个角"，
           * 所以拖起来是对角线方向等比缩放，而不是一边被墙顶住另一边继续跑。
           * 反推出的高如果顶到画布边，就回头收窄宽，保证框始终在文档内。
           */
          const isCorner = d.handle === 0 || d.handle === 2 || d.handle === 4 || d.handle === 6;
          const preset = getCropRatio();
          const lockRatio = preset != null ? !e.shiftKey : e.shiftKey;
          if (lockRatio && isCorner && b.w > 0 && b.h > 0) {
            const ratio = preset != null ? preset : b.h / b.w;
            let w = x1 - x0;
            let hgt = w * ratio;
            if (hgt < CROP_MIN) {
              hgt = CROP_MIN;
              w = hgt / ratio;
            }
            if (d.handle === 0) {
              if (y1 - hgt < 0) {
                hgt = y1;
                w = hgt / ratio;
              }
              x1 = Math.min(docW, x0 + w);
              x0 = x1 - w;
              y0 = y1 - hgt;
            } else if (d.handle === 2) {
              if (y1 - hgt < 0) {
                hgt = y1;
                w = hgt / ratio;
              }
              x1 = Math.max(x0 + CROP_MIN, Math.min(docW, x0 + w));
              w = x1 - x0;
              y0 = y1 - hgt;
            } else if (d.handle === 4) {
              if (y0 + hgt > docH) {
                hgt = docH - y0;
                w = hgt / ratio;
              }
              x1 = Math.max(x0 + CROP_MIN, Math.min(docW, x0 + w));
              w = x1 - x0;
              y1 = y0 + hgt;
            } else {
              if (y0 + hgt > docH) {
                hgt = docH - y0;
                w = hgt / ratio;
              }
              x1 = Math.min(docW, x1);
              x0 = x1 - w;
              y1 = y0 + hgt;
            }
          }
          /*
           * Alt + 拖角 = 以框中心为锚对称缩放（PS 的老习惯）：
           * 中心钉死，四条边一起往里/往外走，围着主体框一块特别顺手。
           * 锁比例时按比例反推高，再一起夹进画布，保证框不出界、也不会反向。
           */
          if (e.altKey && isCorner) {
            const cx = b.x + b.w / 2;
            const cy = b.y + b.h / 2;
            let hw = Math.abs(q.x - cx);
            let hh = Math.abs(q.y - cy);
            if (lockRatio && b.w > 0 && b.h > 0) {
              const ratio = preset != null ? preset : b.h / b.w;
              hh = hw * ratio;
              // 高先顶到边，就回头收窄宽，保持比例不被压扁
              const maxHh = Math.min(cy, docH - cy);
              if (hh > maxHh) {
                hh = maxHh;
                hw = hh / ratio;
              }
            }
            hw = Math.max(CROP_MIN / 2, Math.min(hw, cx, docW - cx));
            hh = Math.max(CROP_MIN / 2, Math.min(hh, cy, docH - cy));
            setCropBox({ x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 });
            markInteracting();
            return;
          }
          setCropBox({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
        markInteracting();
        return;
      }
      // 拖径向中心：只改 ref，浮层 rAF 每帧现读现画，全程零 React 重渲染
      if (radialDragRef.current) {
        const q = docPoint(e);
        radialCenterRef.current = { x: q.x, y: q.y };
        return;
      }
      // 拖透视灭点：同样只改 ref，松手才落 state
      if (vpDragRef.current !== null) {
        const q = docPoint(e);
        const st = perspectiveRef.current;
        const points = st.points.map((pt, i) => (i === vpDragRef.current ? { x: q.x, y: q.y } : pt));
        perspectiveRef.current = { ...st, points };
        return;
      }
      // 正在连续画 / 拖图层：续一下"交互中"的计时，避免操作到一半就退回全质量
      // （移动工具以前漏了这一条，拖动时每帧都按视图全分辨率整档重合成，
      //  文字层这种整幅画布的大图层尤其明显；补上后走既有降档 + 停手 300ms 补全）
      if (strokeRef.current || retouchRef.current || smudgeRef.current || mixerStrokeRef.current || dragRef.current) {
        markInteracting();
      }
      // 套索进行中：记下光标位置，覆盖层的 RAF 循环会读它画橡皮筋
      if (polyPts) polyHoverRef.current = docXY(e.clientX, e.clientY);
      const from = panRef.current;
      if (from) {
        const dx = e.clientX - from.x;
        const dy = e.clientY - from.y;
        panRef.current = { x: e.clientX, y: e.clientY };
        // 平移中只改变量：一帧一次 DOM 写入，零 React 重渲染
        panLiveRef.current = { x: panLiveRef.current.x + dx, y: panLiveRef.current.y + dy };
        // 记最近一小段轨迹，松手时用来估计惯性初速度
        const samples = panSamplesRef.current;
        samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        if (samples.length > 12) samples.shift();
        applyPanDom();
        return;
      }
      // 信息面板打开时才跟踪指针坐标（避免每帧重渲染）
      if (utilPanel === "info") {
        const q = docPoint(e);
        setCursorDoc({ x: q.x, y: q.y });
      }

      // 标尺拖动：只更新浮层里那一段，不进历史
      const ms = measureStartRef.current;
      if (ms && tool === "ruler") {
        const q = docPoint(e);
        // 轴限制：X 只量水平距离、Y 只量垂直距离（PS 标尺工具同款）
        const x1 = measureAxis === "y" ? ms.x : q.x;
        const y1 = measureAxis === "x" ? ms.y : q.y;
        setMeasureLine({ x0: ms.x, y0: ms.y, x1, y1 });
        return;
      }

      // 自由变换拖动：只改 ref，浮层那支 rAF 每帧现读现画，拖拽全程零重渲染
      const fd = freeDragRef.current;
      const ft = freeTRef.current;
      if (fd && ft) {
        const s = fd.start;
        const q = docPoint(e);
        if (fd.mode === "move") {
          freeTRef.current = {
            ...s,
            cx: s.cx + (q.x - fd.grab.x),
            cy: s.cy + (q.y - fd.grab.y),
          };
        } else if (fd.mode === "rotate") {
          const a0 = Math.atan2(fd.grab.y - s.cy, fd.grab.x - s.cx);
          const a1 = Math.atan2(q.y - s.cy, q.x - s.cx);
          let angle = s.angle + (a1 - a0);
          if (e.shiftKey) {
            const step = Math.PI / 12; // 按住 Shift 吸附到 15 度
            angle = Math.round(angle / step) * step;
          }
          freeTRef.current = { ...s, angle };
        } else {
          // 缩放：把指针挪到「手柄自身的局部坐标系」里量，对侧那条边/那个角当锚点钉死。
          // 这样旋转过的框拖起来也符合直觉 —— 手柄跟着指针走，对面不动。
          const [lx, ly] = FREE_HANDLE_LOCALS[fd.handle];
          const hw0 = s.w / 2;
          const hh0 = s.h / 2;
          const ax = lx !== 0 ? -lx * hw0 : 0;
          const ay = ly !== 0 ? -ly * hh0 : 0;
          const l = freeLocal(s, q);
          let w = s.w;
          let h = s.h;
          let clx = 0;
          let cly = 0;
          if (lx !== 0) {
            w = Math.max(1, Math.abs(l.x - ax));
            clx = (ax + l.x) / 2;
          }
          if (ly !== 0) {
            h = Math.max(1, Math.abs(l.y - ay));
            cly = (ay + l.y) / 2;
          }
          // Shift = 等比缩放：角点手柄时以宽为准推高（或以高为准推宽，取指针位移更明显的方向），
          // 对侧手柄仍是锚点；边缘手柄只动一维，Shift 不参与。
          if (e.shiftKey && lx !== 0 && ly !== 0) {
            const ratio = s.h / Math.max(1, s.w);
            if (Math.abs(l.x - ax) >= Math.abs(l.y - ay)) {
              h = Math.max(1, w * ratio);
            } else {
              w = Math.max(1, h / ratio);
            }
            clx = (ax + (ax + lx * w)) / 2;
            cly = (ay + (ay + ly * h)) / 2;
          }
          const cc = freeWorld(s, { x: clx, y: cly });
          freeTRef.current = { ...s, w, h, cx: cc.x, cy: cc.y };
        }
        scheduleRender();
        return;
      }
      // 正在拖参考线：直接改那条线；拖出画布即删除（与 PS 一致）
      const gd = guideDragRef.current;
      if (gd) {
        const q = docPoint(e);
        const pos = Math.round(gd.axis === "x" ? q.x : q.y);
        const out = pos < 0 || (gd.axis === "x" ? pos > docW : pos > docH);
        setGuides((gv) => {
          if (out) {
            return gd.axis === "x"
              ? { ...gv, x: gv.x.filter((_, i) => i !== gd.index) }
              : { ...gv, y: gv.y.filter((_, i) => i !== gd.index) };
          }
          return gd.axis === "x"
            ? { ...gv, x: gv.x.map((v, i) => (i === gd.index ? pos : v)) }
            : { ...gv, y: gv.y.map((v, i) => (i === gd.index ? pos : v)) };
        });
        if (out) guideDragRef.current = null; // 删掉之后这根线已不存在，结束拖动
        return;
      }
      // 吸管按住拖动：连续取色，只有颜色真的变了才写状态，免得一路重渲染
      if (pickingRef.current && tool === "eyedropper") {
        const act = activeLayer(doc);
        const src = act && act.kind === "pixel" ? act.surface : compRef.current;
        const q = docXY(e.clientX, e.clientY);
        const k = src && src === compRef.current ? viewDispScale : 1;
        const hex = src
          ? pickColorArea(src, q.x * k, q.y * k, getSampleSize() * k)
          : null;
        if (hex && hex.toLowerCase() !== fg.toLowerCase()) setFg(hex);
        return;
      }
      // 路径工具：自由钢笔记录轨迹，直接选择拖锚点只更新 live
      const pathDraw = pathDrawRef.current;
      if (pathDraw) {
        const raw = docPoint(e);
        const last = pathDraw.points[pathDraw.points.length - 1];
        if (!last || Math.hypot(raw.x - last.x, raw.y - last.y) >= 1.5 / scale) {
          pathDraw.points.push(raw);
        }
        scheduleRender();
        return;
      }
      if (tool === "directSelect" || tool === "pathSelect") {
        const vmEdit = vmEditRef.current;
        if (vmEdit && vmEdit.dragIdx >= 0) {
          vmEdit.live = docPoint(e);
          vmEdit.moved = true;
          scheduleRender();
        }
        return;
      }
      // 钢笔：橡皮筋跟到光标，只改 ref + 重绘浮层
      if (tool === "pen") {
        const raw = docPoint(e);
        const q = snapPoint(raw.x, raw.y);
        penPathCursorRef.current = q;
        // 矢量蒙版锚点拖拽：只更新 live ref，抬笔才落库一次
        const vmEdit = vmEditRef.current;
        if (vmEdit && vmEdit.dragIdx >= 0) {
          vmEdit.live = q;
          vmEdit.moved = true;
        }
        scheduleRender();
        return;
      }
      const sliceDrag = sliceDragRef.current;
      if (sliceDrag) {
        const p = docPoint(e);
        const list = (doc.slices ?? []).map((s, i) =>
          i === sliceDrag.index
            ? {
                ...s,
                x: sliceDrag.box.x + Math.round(p.x - sliceDrag.grab.x),
                y: sliceDrag.box.y + Math.round(p.y - sliceDrag.grab.y),
              }
            : s,
        );
        setSlicePreview(list);
        scheduleRender();
        return;
      }
      // 选区 / 裁剪框：只更新 ref，由浮层那支 rAF 现读现画，不进历史也不重渲染
      const sel = selRef.current;
      if (sel) {
        const raw = docPoint(e);
        // 套索要连续笔迹，不吸附；磁性套索吸到边缘，快速选择只记录采样点。
        const p =
          sel.tool === "lasso" || sel.tool === "quickSelect"
            ? raw
            : sel.tool === "magneticLasso"
              ? snapEdgePoint(raw.x, raw.y, magneticWidth, magneticContrast)
              : snapPoint(raw.x, raw.y);
        if (sel.tool === "lasso") sel.points.push(p);
        else if (sel.tool === "magneticLasso") {
          const last = sel.points[sel.points.length - 1];
          if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 2 / scale) sel.points.push(p);
        } else if (sel.tool === "quickSelect") {
          const last = sel.points[sel.points.length - 1];
          if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= Math.max(2, quickSelectSize * 0.35)) {
            sel.points.push(p);
          }
        }
        sel.b = p;
        return;
      }
      // 形状：同样只更新 ref；按住 Shift 时端点被约束成正方 / 45°
      const sp = shapeRef.current;
      if (sp) {
        if (sp.kind === "leaf") {
          // 柳叶笔收的是整条轨迹；合并事件里的中间点，松手前只改 ref 不进 state
          const native = e.nativeEvent;
          const batch =
            typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
          let raw = leafRawRef.current;
          const feed = (ev: { clientX: number; clientY: number }) => {
            raw = pushLeafPoint(raw, docXY(ev.clientX, ev.clientY), 1.5);
          };
          if (batch.length > 1) for (const ev of batch) feed(ev);
          else feed(native);
          leafRawRef.current = raw;
          const at = raw[raw.length - 1] ?? docPoint(e);
          const end = snapPerspective(
            e.shiftKey && raw.length > 1 ? snapLeafEnd(raw[0], at) : at,
          );
          shapeRef.current = { ...sp, points: [...raw.slice(0, -1), end], b: end };
          return;
        }
        const q = snapPerspective(docPoint(e));
        shapeRef.current = { ...sp, b: constrainEnd({ ...sp, b: q }, e.shiftKey) };
        return;
      }
      const ab = adjustPaintRef.current;
      if (ab) {
        // 与画笔同源的合并事件采样，保证快拖不断笔、预览不跳变
        const native = e.nativeEvent;
        const batch =
          typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
        if (batch.length > 1) {
          for (const ev of batch) {
            const q = docXY(ev.clientX, ev.clientY);
            ab.stroke.setPen(penSampleOf(ev));
            ab.stroke.extend(q.x, q.y, pressureFrom(ev, brush.penPressure !== false), ev.timeStamp);
          }
        } else {
          const q = docXY(native.clientX, native.clientY);
          ab.stroke.setPen(penSampleOf(native));
          ab.stroke.extend(q.x, q.y, pressureFrom(native, brush.penPressure !== false), native.timeStamp);
        }
        scheduleRender();
        return;
      }
      const sm = smudgeRef.current;
      if (sm) {
        const native = e.nativeEvent;
        const batch =
          typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
        if (batch.length > 1) {
          for (const ev of batch) {
            const q = docXY(ev.clientX, ev.clientY);
            sm.extend(q.x, q.y, pressureFrom(ev, brush.penPressure !== false));
          }
        } else {
          const q = docXY(native.clientX, native.clientY);
          sm.extend(q.x, q.y, pressureFrom(native, brush.penPressure !== false));
        }
        scheduleRender();
        return;
      }
      const mx = mixerStrokeRef.current;
      if (mx) {
        const native = e.nativeEvent;
        const batch =
          typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
        if (batch.length > 1) {
          for (const ev of batch) {
            const q = docXY(ev.clientX, ev.clientY);
            mx.setPen(penSampleOf(ev));
            mx.extend(q.x, q.y, pressureFrom(ev, brush.penPressure !== false), ev.timeStamp);
          }
        } else {
          const q = docXY(native.clientX, native.clientY);
          mx.setPen(penSampleOf(native));
          mx.extend(q.x, q.y, pressureFrom(native, brush.penPressure !== false), native.timeStamp);
        }
        scheduleRender();
        return;
      }
      const s = strokeRef.current;
      if (s) {
        // 笔已经由 pointerrawupdate 逐包喂过：pointermove 只是同一批点的迟到副本，
        // 再喂一遍会让笔迹变粗、点数翻倍。40ms 内没有 raw 事件（不支持/断流）就自然回落。
        if (e.nativeEvent.pointerType === "pen" && performance.now() - lastRawAtRef.current < 40)
          return;
        // Shift 直线锁定中：不喂真实轨迹，直线端点严格锁定为按下那一点
        if (lineLockRef.current) return;
        // 指下的移动事件往往被合并成低频的大跨度折线，直接用会画成折角；
        // getCoalescedEvents 能拿回浏览器攒下的全部中间点，配合压感一起喂给样条。
        const native = e.nativeEvent;
        const batch =
          typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
        if (batch.length > 1) {
          for (const ev of batch) {
            const q = docXY(ev.clientX, ev.clientY);
            lastPaintPointRef.current = q;
            s.setPen(penSampleOf(ev));
            s.extend(q.x, q.y, pressureFrom(ev, brush.penPressure !== false), ev.timeStamp);
            emitRecord("move", q, pressureFrom(ev, brush.penPressure !== false), tool as StrokeEvent["tool"], {
              shift: e.shiftKey,
              alt: e.altKey,
              ctrl: e.ctrlKey,
            });
          }
        } else {
          const p = docXY(native.clientX, native.clientY);
          lastPaintPointRef.current = p;
          s.setPen(penSampleOf(native));
          s.extend(p.x, p.y, pressureFrom(native, brush.penPressure !== false), native.timeStamp);
          emitRecord("move", p, pressureFrom(native, brush.penPressure !== false), tool as StrokeEvent["tool"], {
            shift: e.shiftKey,
            alt: e.altKey,
            ctrl: e.ctrlKey,
          });
        }
        scheduleRender();
        return;
      }
      const rt = retouchRef.current;
      if (rt) {
        // 与画笔同一处理：把合并事件里的中间点全部喂进去，避免快拖成折角
        const native = e.nativeEvent;
        const batch =
          typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
        if (batch.length > 1) {
          for (const ev of batch) {
            const q = docXY(ev.clientX, ev.clientY);
            rt.extend(q.x, q.y, pressureFrom(ev, brush.penPressure !== false), ev.timeStamp);
          }
        } else {
          const q = docXY(native.clientX, native.clientY);
          rt.extend(q.x, q.y, pressureFrom(native, brush.penPressure !== false), native.timeStamp);
        }
        rt.pull();
        scheduleRender();
        return;
      }
      const g = gradRef.current;
      if (g) {
        gradRef.current = { from: g.from, to: docPoint(e) };
        scheduleGradientPreview();
        return;
      }
      const start = dragRef.current;
      if (start && tool === "move") {
        const p = docPoint(e);
        moveRef.current = { dx: Math.round(p.x - start.x), dy: Math.round(p.y - start.y) };
        scheduleRender();
      }
    },
    [docPoint, docXY, doc, emitRecord, fg, brush.penPressure, scheduleRender, scheduleGradientPreview, snapPoint, snapPerspective, syncCursor, tool, viewAlpha, quickSelectSize, magneticWidth, magneticContrast, stampPatternId, slicesLocked],
  );

  const onUp = useCallback((e?: ReactPointerEvent<HTMLCanvasElement>) => {
    pickingRef.current = false;
    guideDragRef.current = null;
    releaseVelocityPressure();
    const rotToolDrag = rotToolDragRef.current;
    if (rotToolDrag) {
      rotToolDragRef.current = null;
      // 菜单入口进来的旋转只生效一次；按住 R 的由 keyup 决定生命周期
      rotToolRef.current = false;
      // 松手时把角度收成一位小数，状态栏不会出现 29.9999°
      setViewRotation(Math.round(rotLiveRef.current * 10) / 10);
      return;
    }
    // 矢量蒙版锚点拖完：一步落库（拖动期只走 live ref，不重渲染整壳）
    const vmEdit = vmEditRef.current;
    if (vmEdit && vmEdit.dragIdx >= 0) {
      const idx = vmEdit.dragIdx;
      const live = vmEdit.live;
      vmEdit.dragIdx = -1;
      vmEdit.live = null;
      if (live && vmEdit.moved) {
        const layer = doc.layers.find((l) => l.id === vmEdit.layerId);
        const vm = layer?.vectorMask;
        if (vm) {
          const pts = vm.points.map((p, i) => (i === idx ? { x: live.x, y: live.y } : p));
          onCommit(updateLayer(doc, layer!.id, { vectorMask: { ...vm, points: pts } }), "移动矢量蒙版锚点");
        }
      }
      return;
    }
    const pd = pathDrawRef.current;
    if (pd) {
      pathDrawRef.current = null;
      const target = activeLayer(doc);
      const raw = pd.points;
      if (!target) return;
      if (raw.length < 3) {
        setToast("路径太短，至少拖出 3 个点");
        return;
      }
      // 平滑：弯度钢笔先按平滑度抽稀，再对两种钢笔都做几轮邻点平均。
      const amount = Math.min(1, Math.max(0, pathSmooth / 100));
      let smoothed = raw;
      if (pd.tool === "curvaturePen") {
        const step = 1 + Math.round((1 - amount) * 3);
        smoothed = raw.filter((_p, i) => i === 0 || i === raw.length - 1 || i % step === 0);
      }
      const passes = Math.round(amount * 3);
      for (let pass = 0; pass < passes; pass += 1) {
        smoothed = smoothed.map((p, i) => {
          if (i === 0 || i === smoothed.length - 1) return p;
          const prev = smoothed[i - 1];
          const next = smoothed[i + 1];
          return { x: (prev.x + p.x + next.x) / 3, y: (prev.y + p.y + next.y) / 3 };
        });
      }
      if (smoothed.length < 3) {
        setToast("平滑后锚点不足 3 个，降低平滑度再试");
        return;
      }
      const vm = newVectorMask("path", smoothed, true);
      onCommit(updateLayer(doc, target.id, { vectorMask: vm }), "创建矢量路径");
      setToast(`已创建矢量路径 · ${smoothed.length} 个锚点`);
      return;
    }
    // 径向中心拖完才写回选项：拖动时只走 ref，不重渲染整个编辑器
    if (radialDragRef.current) {
      radialDragRef.current = false;
      setBrush((b) => ({ ...b, radialCenter: radialCenterRef.current }));
      return;
    }
    if (vpDragRef.current !== null) {
      vpDragRef.current = null;
      const points = perspectiveRef.current.points.map((pt) => ({ ...pt }));
      setPerspective((prev) => ({ ...prev, points }));
      return;
    }
    // 调整画笔：整笔一次落库到蒙版；新层时提交的是预览工作文档，一步历史
    const ab = adjustPaintRef.current;
    if (ab) {
      adjustPaintRef.current = null;
      adjustPreviewMaskRef.current = null;
      const mask = cloneSurface(ab.baseMask);
      ab.stroke.finish(mask, null);
      const layers = ab.doc.layers.map((l) =>
        l.id === ab.layerId ? { ...l, mask, maskActive: true } : l,
      );
      onCommit({ ...ab.doc, layers, dirty: true }, zh.tools.adjustmentBrush);
      resetGesture();
      return;
    }
    // 标尺松手：结束这一段（线段留在浮层上，直到再拉一次）
    measureStartRef.current = null;
    if (panRef.current) {
      panRef.current = null;
      // 松手才把实时值写回 state（导航器、后续缩放都读它）
      setPan(panLiveRef.current);
      // 惯性滑行：指数摩擦逐帧衰减，沿用平移的 DOM 直写路径，不触发 React 重渲染。
      const v = flickFromSamples(panSamplesRef.current);
      panSamplesRef.current = [];
      if (motionMode() === "full" && (v.vx !== 0 || v.vy !== 0)) {
        if (flickRafRef.current !== null) cancelAnimationFrame(flickRafRef.current);
        let state = v;
        let last = performance.now();
        const tick = (now: number) => {
          const r = stepFlick(state, (now - last) / 1000);
          last = now;
          state = r.next;
          panLiveRef.current = {
            x: panLiveRef.current.x + r.dx,
            y: panLiveRef.current.y + r.dy,
          };
          applyPanDom();
          if (r.done) {
            flickRafRef.current = null;
            setPan(panLiveRef.current);
          } else {
            flickRafRef.current = requestAnimationFrame(tick);
          }
        };
        flickRafRef.current = requestAnimationFrame(tick);
      }
      return;
    }
    // 自由变换：松手只是结束这一次拖拽，变换本身还挂在浮层上，等 Enter 才落库
    if (freeDragRef.current) {
      freeDragRef.current = null;
      syncFreeNumeric();
      return;
    }

    // 裁剪框调整：松手只结束拖拽，框留在屏上等 Enter
    if (cropDragRef.current) {
      cropDragRef.current = null;
      setSelDragging(false);
      scheduleRenderRef.current();
      return;
    }

    // 切片拖动：松手才落库，拖动期间只更新预览框
    if (sliceDragRef.current) {
      const drag = sliceDragRef.current;
      const end = e ? docPoint(e) : drag.grab;
      const dx = Math.round(end.x - drag.grab.x);
      const dy = Math.round(end.y - drag.grab.y);
      sliceDragRef.current = null;
      const list = (doc.slices ?? []).map((s, i) =>
        i === drag.index ? { ...s, x: drag.box.x + dx, y: drag.box.y + dy } : s,
      );
      setSlicePreview(null);
      onCommit({ ...doc, slices: list, dirty: true }, "移动切片");
      return;
    }

    // 选区 / 裁剪：抬笔才真正落库（拖动过程全在浮层上）
    const sel = selRef.current;
    if (sel) {
      resetGesture();
      if (sel.tool === "artboard") {
        const x = Math.min(sel.a.x, sel.b.x);
        const y = Math.min(sel.a.y, sel.b.y);
        const w = Math.abs(sel.b.x - sel.a.x);
        const h = Math.abs(sel.b.y - sel.a.y);
        if (w < 8 || h < 8) {
          setToast("画板太小，拖大一点");
          return;
        }
        const next = newArtboard(doc, "blank");
        if (next === doc) {
          setError("当前没有可收进画板的图层");
          return;
        }
        const board = next.layers.find((l) => l.id === next.activeLayerId);
        if (board?.kind === "group") {
          onCommit(markArtboard(next, board.id, { x, y, w, h }), "新建画板");
          setToast(`画板已创建 · ${Math.round(w)}×${Math.round(h)}`);
        }
        return;
      }
      if (sel.tool === "slice") {
        const x = Math.min(sel.a.x, sel.b.x);
        const y = Math.min(sel.a.y, sel.b.y);
        const w = Math.abs(sel.b.x - sel.a.x);
        const h = Math.abs(sel.b.y - sel.a.y);
        if (w < 8 || h < 8) {
          setToast("切片太小，拖大一点");
          return;
        }
        const slices = [
          ...(doc.slices ?? []),
          { name: `切片 ${(doc.slices?.length ?? 0) + 1}`, x, y, w, h },
        ];
        onCommit({ ...doc, slices, dirty: true }, "新建切片");
        setToast("切片已创建 · 文件 > 导出 > 存储为 Web 所用格式可单独导出");
        return;
      }
      if (sel.tool === "crop") {
        const x = Math.min(sel.a.x, sel.b.x);
        const y = Math.min(sel.a.y, sel.b.y);
        let width = Math.abs(sel.a.x - sel.b.x);
        let height = Math.abs(sel.a.y - sel.b.y);
        if (width < CROP_MIN || height < CROP_MIN) {
          setCropBox(null);
          setError(zh.selection.cropTooSmall);
          return;
        }
        /*
         * 选了比例预设：拖出来的框立刻按比例收（锚点是左上角），
         * 顶到画布边就回头收窄宽 —— 不能一边出框一边还在拉。
         */
        const fixedRatio = getCropRatio();
        if (fixedRatio != null && fixedRatio > 0) {
          // 用「宽度主导」还是「高度主导」，看用户往哪个方向拉得多
          if (width / height > fixedRatio) width = height * fixedRatio;
          else height = width / fixedRatio;
          if (y + height > docH) {
            height = docH - y;
            width = height * fixedRatio;
          }
          if (x + width > docW) {
            width = docW - x;
            height = width / fixedRatio;
          }
          if (width < CROP_MIN || height < CROP_MIN) {
            setCropBox(null);
            setError(zh.selection.cropTooSmall);
            return;
          }
        }
        // 与 PS 一致：松手先留着框，能继续拖手柄微调，Enter 才真正裁
        setCropBox({ x, y, w: width, h: height });
        setToast(
          fixedRatio != null
            ? "Enter 应用裁剪 · Esc 取消 · 比例已锁定 · Shift 临时解锁 · 方向键微调 1px（Shift 10px）· Alt 拖角从中心缩放"
            : "Enter 应用裁剪 · Esc 取消 · 拖八个手柄可调 · Shift 锁比例 · 方向键微调 1px（Shift 10px）· Alt 拖角从中心缩放",
        );
        scheduleRenderRef.current();
        return;
      }
      if (sel.tool === "quickSelect") {
        const qLayer = activeLayer(doc);
        const src = sampleAllLayers || !qLayer || qLayer.kind !== "pixel" ? fullComposite() : qLayer.surface;
        if (!src) return;
        const acc = createSurface(docW, docH);
        const actx = mustCtx(acc);
        for (const pt of sel.points) {
          const part = wandMask(src, pt, tolerance, true);
          if (part) actx.drawImage(part, 0, 0);
        }
        // 画笔大小决定选区外扩量：小笔只选中边缘附近，大笔整块带进来。
        const grow = Math.max(0, Math.round(quickSelectSize * 0.15));
        const grown = grow > 0 && !isSelectionEmpty(acc) ? expandSelection(acc, grow) : acc;
        commitSelection(combineSelection(doc.selection, grown, sel.mode));
        return;
      }
      const shape =
        sel.tool === "marquee"
          ? rectMask(docW, docH, sel.a, sel.b, feather)
          : sel.tool === "ellipse"
            ? ellipseMask(docW, docH, sel.a, sel.b, feather)
            : lassoMask(docW, docH, sel.points, feather);
      commitSelection(combineSelection(doc.selection, shape, sel.mode));
      return;
    }

    const act = activeLayer(doc);
    if (!act) return;

    // 涂抹：整笔只用一张增量画布，抬笔时一次性盖回本层，保留一步可撤销
    const sm = smudgeRef.current;
    if (sm) {
      // finish 就地改像素；换引用才能让显示合成重新缩图。
      const next = cloneSurface(act.surface);
      sm.finish(next);
      resetGesture();
      onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, zh.tools.smudge);
      return;
    }

    // 混合器画笔：颜色已经在 buffer 里混好，抬笔一次落库并换引用
    const mx = mixerStrokeRef.current;
    if (mx) {
      mx.finish();
      const next = cloneSurface(act.surface);
      mustCtx(next).drawImage(mx.buffer, 0, 0);
      mixerStrokeRef.current = null;
      resetGesture();
      onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, zh.tools.mixerBrush);
      return;
    }

    // 形状：抬笔才真正落库（拖动过程全在浮层上）
    const sp = shapeRef.current;
    if (sp) {
      // sp.points 是 move 里算好的轨迹（含 Shift 吸附后的末端）；
      // leafRawRef 只是采样中转，抬笔时不能用它覆盖，否则吸附白做了。
      resetGesture();
      if (sp.kind === "leaf") {
        leafRawRef.current = [];
        const leaf = sp;
        // 阈值折算回「屏幕感知」：放大视图下画小叶片，文档坐标只有几像素，
        // 不能拿全图 100% 的固定阈值把它静默拒掉 —— 这是「画了却没反应」的根因。
        const minLen = Math.max(2, 8 / scale);
        const minArea = Math.max(0.25, 4 / (scale * scale));
        if (!isLeafDrawable(leaf.points ?? [], minArea, minLen)) {
          setToast(zh.hint.leafTooShort);
          render();
          return;
        }
        const hollow = sp.leafMode === "hollow";
        const blur = sp.leafMode === "blur";
        // 三种模式共用同一张柳叶形遮罩：实心拿它当墨水，空心拿它当橡皮，
        // 模糊拿它当滤镜选区（边缘按 alpha 混合，不出现硬切边）。
        const ink = createSurface(docW, docH);
        if (
          !drawShape(ink, {
            ...leaf,
            leafMode: "solid",
            fillColor: hollow || blur ? "#ffffff" : sp.fillColor,
          })
        ) {
          setError(zh.options.shapeNoPaint);
          return;
        }
        const clip = paintingMask(doc, act);
        if (clip) {
          const ictx = mustCtx(ink);
          ictx.save();
          ictx.globalCompositeOperation = "destination-in";
          ictx.drawImage(clip, 0, 0);
          ictx.restore();
        }
        const next = cloneSurface(act.surface);
        if (blur) {
          const srcImg = readPixels(act.surface);
          const src = toBuffer(srcImg);
          const filtered = gaussianBlur(src, Math.max(1, Math.round(sp.leafBlur ?? 12)));
          const maskImg = readPixels(ink);
          const merged = blendWithSelection(src, filtered, maskImg);
          writePixels(next, new ImageData(new Uint8ClampedArray(merged.data), docW, docH));
        } else {
          const nctx = mustCtx(next);
          nctx.save();
          if (hollow) nctx.globalCompositeOperation = "destination-out";
          nctx.drawImage(ink, 0, 0);
          nctx.restore();
        }
        const layers = doc.layers.map((l) => (l.id === act.id ? { ...l, surface: next } : l));
        onCommit({ ...doc, layers, dirty: true }, zh.tools.leafPen);
        return;
      }
      const b = shapeBounds(sp);
      const tooSmall =
        sp.kind === "line"
          ? Math.hypot(sp.b.x - sp.a.x, sp.b.y - sp.a.y) < 2
          : b.width < 2 || b.height < 2;
      if (tooSmall) {
        render();
        return;
      }
      // 先画在临时画布上，有选区就用遮罩裁一次，再整体盖到图层表面，一步可撤销
      const ink = createSurface(docW, docH);
      if (!drawShape(ink, sp)) {
        setError(zh.options.shapeNoPaint);
        return;
      }
      const clip = paintingMask(doc, act);
      if (clip) {
        const ictx = mustCtx(ink);
        ictx.save();
        ictx.globalCompositeOperation = "destination-in";
        ictx.drawImage(clip, 0, 0);
        ictx.restore();
      }
      const next = cloneSurface(act.surface);
      const nctx = mustCtx(next);
      if (shapePathOp !== "new") {
        // 路径操作：直接在当前层 alpha 上做布尔，颜色沿用新形状的填充。
        nctx.save();
        nctx.globalCompositeOperation =
          shapePathOp === "unite"
            ? "source-over"
            : shapePathOp === "subtract"
              ? "destination-out"
              : shapePathOp === "intersect"
                ? "destination-in"
                : "xor";
        nctx.drawImage(ink, 0, 0);
        nctx.restore();
      } else {
        nctx.drawImage(ink, 0, 0);
      }
      const layers = doc.layers.map((l) => (l.id === act.id ? { ...l, surface: next } : l));
      onCommit({ ...doc, layers, dirty: true }, zh.tools[tool]);
      return;
    }

    const s = strokeRef.current;
    if (s) {
      const end = e ? docPoint(e) : lastPaintPointRef.current ?? { x: 0, y: 0 };
      emitRecord("up", end, 0, tool as StrokeEvent["tool"], {
        shift: e?.shiftKey ?? false,
        alt: e?.altKey ?? false,
        ctrl: e?.ctrlKey ?? false,
      });
      // 快速蒙版：这一笔落在临时蒙版画布上（不进文档、不进历史）
      if (quickMask && qmRef.current) {
        s.finish(qmRef.current, null);
        resetGesture();
        render();
        return;
      }
      // Alpha 通道绘画：笔迹直接写进通道 mask（换引用落库，通道抠图的涂黑白）。
      if (viewAlpha) {
        const ch = alphaChannelsOf(doc).find((x) => x.id === viewAlpha);
        if (ch) {
          const next = cloneSurface(ch.mask);
          s.finish(next, paintingMask(doc, act));
          lineLockRef.current = false;
          resetGesture();
          onCommit(
            { ...updateAlphaChannelMask(doc, viewAlpha, next), dirty: true },
            zh.tools[tool],
          );
          return;
        }
      }
      // 蒙版涂抹只认蒙版，其余笔画被当前选区限制范围。
      // finish() 就地改画布：必须 clone 并换引用，否则显示合成的按引用缩小缓存
      // 会继续画落笔前的旧缩略图 —— 表现为「缩略图变了，主画布没变」。
      const target = maskEdit && act.mask ? act.mask : act.surface;
      const next = cloneSurface(target);
      s.finish(next, maskEdit ? null : paintingMask(doc, act));
      const updated =
        maskEdit && act.mask
          ? replaceLayerMask(doc, act.id, next)
          : replaceLayerSurface(doc, act.id, next);
      // 解除 Shift 直线锁定（落点已在 onDown/onMove 记录）
      lineLockRef.current = false;
      resetGesture();
      onCommit({ ...updated, dirty: true }, zh.tools[tool]);
      return;
    }

    const rt = retouchRef.current;
    if (rt) {
      rt.finish();
      rt.pull();
      const touched = rt.touched;
      const result = rt.result;
      resetGesture();
      if (!touched) {
        // 一笔扫了个空（或者在选区外）—— 不进历史，静静收场
        render();
        return;
      }
      // 结果画布已含整层像素（含选区裁切），直接换掉本层表面
      const layers = doc.layers.map((l) =>
        l.id === act.id ? { ...l, surface: result } : l,
      );
      onCommit({ ...doc, layers, dirty: true }, zh.tools[tool]);
      return;
    }

    const g = gradRef.current;
    if (g) {
      if (gradPreviewRafRef.current) {
        cancelAnimationFrame(gradPreviewRafRef.current);
        gradPreviewRafRef.current = 0;
      }
      const [a, b] = gradientReverse ? [bg, fg] : [fg, bg];
      // 换 surface 引用，让显示合成的按引用缩小缓存必然失效。
      const next = cloneSurface(act.surface);
      gradientFill(next, g.from, g.to, a, b, gradientStyle, doc.selection, {
      dither: gradientDither,
      blend: gradientBlend as BlendId,
      opacity: gradientOpacity,
    });
      resetGesture();
      onCommit({ ...replaceLayerSurface(doc, act.id, next), dirty: true }, zh.tools.gradient);
      return;
    }

    if (dragRef.current && tool === "move") {
      const { dx, dy } = moveRef.current;
      const picked = autoPickRef.current;
      autoPickRef.current = null;
      resetGesture();
      if (dx !== 0 || dy !== 0) {
        // 自动选择这次挑中的层可能还没进 doc 的 activeLayerId，先按 id 切再搬
        const base =
          picked && picked !== doc.activeLayerId ? selectLayer(doc, picked) : doc;
        // 选中组时整棵子树一起搬（layerOps 里判断），普通层就是它自己；
        // 蒙版编辑态只搬蒙版，有选区时只搬选中的像素。
        onCommit(translateLayer(base, dx, dy, { maskEdit }), zh.tools.move);
        return;
      }
      render();
    }
  }, [bg, doc, docH, docW, docPoint, emitRecord, fg, gradientReverse, gradientStyle, gradientDither, gradientBlend, gradientOpacity, onCommit, render, resetGesture, tool, maskEdit, quickMask, viewAlpha, feather, commitSelection, paintingMask, syncFreeNumeric, shapePathOp, pathSmooth, quickSelectSize]);

  /* ------------------------------------------------------------ 标尺拖参考线 */

  /**
   * 从标尺往画布里拉一条新参考线。
   *
   * 按下就先落一条线（贴在画布边缘），指针进画布后跟着走；
   * 松手时若指针始终没进画布，就把这条线删掉 —— 与 PS 的手感一致。
   */
  const onRulerDown = useCallback(
    (axis: "x" | "y") => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const q = docXY(e.clientX, e.clientY);
      const limit = axis === "x" ? docW : docH;
      const raw = axis === "x" ? q.x : q.y;
      const pos = Math.round(Math.min(limit, Math.max(0, raw)));
      setGuides((gv) =>
        axis === "x" ? { ...gv, x: [...gv.x, pos] } : { ...gv, y: [...gv.y, pos] },
      );
      rulerInsideRef.current =
        q.x >= 0 && q.x <= docW && q.y >= 0 && q.y <= docH;
      rulerDragRef.current = { axis };
      setShowGuides(true);
      setExtras(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [docW, docH, docXY],
  );

  const onRulerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const rd = rulerDragRef.current;
      if (!rd) return;
      const q = docXY(e.clientX, e.clientY);
      const limit = rd.axis === "x" ? docW : docH;
      rulerInsideRef.current =
        q.x >= 0 && q.x <= docW && q.y >= 0 && q.y <= docH;
      const raw = Math.round(rd.axis === "x" ? q.x : q.y);
      const pos = Math.min(limit, Math.max(0, raw));
      setGuides((gv) => {
        const arr = rd.axis === "x" ? gv.x : gv.y;
        if (!arr.length) return gv;
        const next = arr.slice();
        next[next.length - 1] = pos;
        return rd.axis === "x" ? { ...gv, x: next } : { ...gv, y: next };
      });
    },
    [docW, docH, docXY],
  );

  const onRulerUp = useCallback(() => {
    const rd = rulerDragRef.current;
    if (!rd) return;
    rulerDragRef.current = null;
    if (rulerInsideRef.current) return;
    // 指针没进画布就松手：这条线不算数
    setGuides((gv) =>
      rd.axis === "x" ? { ...gv, x: gv.x.slice(0, -1) } : { ...gv, y: gv.y.slice(0, -1) },
    );
  }, []);

  /** 「新建参考线…」对话框：校验落点后追加一条线。 */
  const submitGuide = useCallback(() => {
    if (!guideDialog) return;
    const limit = guideDialog.axis === "x" ? docW : docH;
    const n = Math.round(Number(guideDialog.pos));
    if (!Number.isFinite(n) || n < 0 || n > limit) {
      setToast(zh.dialog.guideInvalid);
      return;
    }
    setGuides((gv) =>
      guideDialog.axis === "x" ? { ...gv, x: [...gv.x, n] } : { ...gv, y: [...gv.y, n] },
    );
    setExtras(true);
    setShowGuides(true);
    setGuideDialog(null);
  }, [guideDialog, docW, docH]);

  /** 「新建参考线版面…」：按列 / 行铺线，列宽与行高自动均分剩余空间。 */
  const submitLayout = useCallback(() => {
    if (!layoutDialog) return;
    const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));
    const cols = Math.min(100, num(layoutDialog.cols));
    const rows = Math.min(100, num(layoutDialog.rows));
    const cg = num(layoutDialog.colGutter);
    const rg = num(layoutDialog.rowGutter);
    const m = num(layoutDialog.margin);
    if (cols + rows === 0 || m * 2 >= Math.min(docW, docH)) {
      setToast(zh.dialog.layoutInvalid);
      return;
    }
    // 每列的两条边界各生成一条参考线，列与列之间的间距自然留空
    const edges = (total: number, count: number, gutter: number) => {
      if (count <= 0) return [] as number[];
      const span = (total - 2 * m - gutter * (count - 1)) / count;
      if (span <= 0) return [] as number[];
      const out: number[] = [];
      for (let i = 0; i < count; i += 1) {
        const a = m + i * (span + gutter);
        out.push(Math.round(a), Math.round(a + span));
      }
      return out;
    };
    const xs = edges(docW, cols, cg);
    const ys = edges(docH, rows, rg);
    if (xs.length === 0 && ys.length === 0) {
      setToast(zh.dialog.layoutInvalid);
      return;
    }
    const uniq = (a: number[]) => Array.from(new Set(a)).sort((p, q) => p - q);
    setGuides((gv) => ({
      x: uniq(layoutDialog.clear ? xs : [...gv.x, ...xs]),
      y: uniq(layoutDialog.clear ? ys : [...gv.y, ...ys]),
    }));
    setExtras(true);
    setShowGuides(true);
    setLayoutDialog(null);
    setToast(zh.dialog.layoutDone);
  }, [layoutDialog, docW, docH]);

  /* -------------------------------------------------------------- 自由变换 */

  /** 属性面板式输入：直接改浮层几何并立即重画，Enter / Esc 的语义不变。 */
  const updateFreeNumeric = useCallback(
    (patch: Partial<FreeTransformNumeric>) => {
      const t = freeTRef.current;
      if (!t) return;
      applyFreeTransformNumeric(t, patch);
      syncFreeNumeric();
      render();
    },
    [render, syncFreeNumeric],
  );

  /**
   * 进入自由变换（Ctrl+T）。
   *
   * 只把当前像素层「浮」起来交给浮层，文档一动不动 —— 拖动过程全部现算现画，
   * 按 Enter 才 applyFreeTransform 落成一步可撤销的历史，按 Esc 就当没发生过。
   */
  const beginFreeTransform = useCallback(() => {
    const t = initialFreeTransform(doc);
    if (!t) {
      setError(zh.hint.transformNoLayer);
      setToast(zh.hint.transformNoLayer);
      return;
    }
    freeTRef.current = t;
    freeDragRef.current = null;
    setError("");
    setFreeActive(true);
    syncFreeNumeric();
    // 单选框锁死，省得拖手柄时还去点别的工具；变换没结束前只认 Enter / Esc
    setToast(zh.hint.transformHint);
    render();
  }, [doc, render, syncFreeNumeric]);

  /** 把当前自由变换烘进图层，落一步历史。返回是否真的应用了。 */
  const commitFreeTransform = useCallback(() => {
    const t = freeTRef.current;
    if (!t) return false;
    // 记下相对变换，供「再次变换 / 再次变换并复制」复用。
    // 位移也记：立体字堆叠、万花筒放射复制都靠逐次平移同一向量。
    lastTransformRef.current = {
      sx: t.w / t.src.width,
      sy: t.h / t.src.height,
      dAngle: t.angle,
      flipH: t.flipH,
      flipV: t.flipV,
      dx: t.cx - doc.width / 2,
      dy: t.cy - doc.height / 2,
    };
    freeTRef.current = null;
    freeDragRef.current = null;
    setFreeActive(false);
    setFreeNumeric(null);
    const next = applyFreeTransform(doc, t);
    if (next !== doc) onCommit(next, zh.hint.transformed);
    setToast(zh.hint.transformApplied);
    return true;
  }, [doc, onCommit]);

  /** 放弃自由变换，画面回到变换前的样子。返回是否真的取消了。 */
  const cancelFreeTransform = useCallback(() => {
    if (!freeTRef.current) return false;
    freeTRef.current = null;
    freeDragRef.current = null;
    setFreeActive(false);
    setFreeNumeric(null);
    setToast(zh.hint.transformCanceled);
    render();
    return true;
  }, [render]);

  // 滚轮：Ctrl 缩放（带缓动），其余平移。原生监听是为了能阻止 WebView 页面缩放。
  // 早期是 `zoom(scale * ZOOM_STEP)` 一次性跳变；现在用 RAF 插值到目标倍率，
  // 连续滚轮会从「动画中的实时值」接着走，不会一顿一顿。
  const wheelZoomRef = useRef<(dir: number) => void>(() => {});
  // scale state 提交后才回写实时值：手势中不能让一次无关重渲染把倍率拽回去。
  useEffect(() => {
    zoomLiveRef.current = scale;
    stageRef.current?.style.setProperty("--zoom-scale", String(scale));
  }, [scale]);
  wheelZoomRef.current = (dir: number) => {
    const target = zoomSteps(zoomLiveRef.current, dir);
    if (motionMode() !== "full") {
      zoomAnimRef.current = null;
      zoomLiveRef.current = target;
      zoom(target);
      return;
    }
    zoomAnimRef.current = startZoom(zoomLiveRef.current, target, 160);
    if (zoomRafRef.current !== null) cancelAnimationFrame(zoomRafRef.current);
    let last = performance.now();
    const tick = (now: number) => {
      const a = zoomAnimRef.current;
      if (!a) return;
      const r = stepZoom(a, now - last);
      last = now;
      zoomAnimRef.current = r.anim;
      zoomLiveRef.current = r.scale;
      zoom(r.scale);
      if (r.done) {
        zoomAnimRef.current = null;
        zoomRafRef.current = null;
      } else {
        zoomRafRef.current = requestAnimationFrame(tick);
      }
    };
    zoomRafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      /* Alt + Shift + 滚轮 = 转视角（整块画布跟着转，不动像素），按 15° 吸附。
         这是鼠标用户在桌面上唯一的转画布入口 —— 触屏 / 触控板那条走双指扭转。 */
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const dir = e.deltaY > 0 ? -1 : 1;
        const next = (((rotLiveRef.current + dir * 15) % 360) + 360) % 360;
        const snapped = (Math.round(next / 15) * 15) % 360;
        setViewRotation(snapped);
        applyPanDom();
        return;
      }
      /* Alt + 滚轮调画笔（PS 的数位板习惯，不用把手离开笔）：
         Alt = 大小，Alt+Shift 已被「转视角」占用，Alt+Ctrl = 不透明度。 */
      if (e.altKey && (usesBrush(toolLiveRef.current) || isRetouchTool(toolLiveRef.current))) {
        e.preventDefault();
        const dir = e.deltaY > 0 ? -1 : 1;
        if (e.ctrlKey || e.metaKey) {
          setBrush((b) => ({ ...b, opacity: Math.max(1, Math.min(100, b.opacity + dir * 5)) }));
        } else {
          /* 大小按比例走：细笔一格 1px，大笔一格 8%，两头都不会「一格跳一大截」 */
          setBrush((b) => ({
            ...b,
            size: Math.max(1, Math.min(MAX_BRUSH, b.size + dir * Math.max(1, Math.round(b.size * 0.08)))),
          }));
          setRetouch((r) => ({
            ...r,
            size: Math.max(1, Math.min(MAX_BRUSH, r.size + dir * Math.max(1, Math.round(r.size * 0.08)))),
          }));
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // 触控板捏合（像素模式、增量小而连续）→ 指数平滑连续缩放；
        // 鼠标 Ctrl+滚轮（离散行/页）→ 保留原来的步进+缓动。两种手感互不干扰。
        const pixelMode = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL;
        if (pixelMode && Math.abs(e.deltaY) < 60) {
          // macOS 触控板捏合的事件幅度与 Windows 精准触控板不同，系数按平台换。
          const k = document.documentElement.dataset.os === "macos" ? 0.0035 : 0.0045;
          const target = Math.min(
            MAX_SCALE,
            Math.max(MIN_SCALE, zoomLiveRef.current * Math.exp(-e.deltaY * k)),
          );
          zoomLiveRef.current = target;
          zoom(target);
        } else {
          wheelZoomRef.current(e.deltaY < 0 ? 1 : -1);
        }
        return;
      }
      // 触控板两指滚动（像素模式）原样映射；鼠标滚轮（行/页模式）按每行约 16px 换算。
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
      const dir = prefsRef.current.touchpadNaturalScroll === false ? -1 : 1;
      // 滚动时只改 ref + CSS：以前这里每帧 setPan，整棵编辑壳跟着重渲染，
      // 触控板连续滚动就是一格一格地卡。松手 120ms 后再落 state。
      panLiveRef.current = {
        x: panLiveRef.current.x - dir * (e.shiftKey ? e.deltaY : e.deltaX) * unit,
        y: panLiveRef.current.y - dir * (e.shiftKey ? 0 : e.deltaY) * unit,
      };
      applyPanDom();
      commitGestureView();
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      vp.removeEventListener("wheel", onWheel);
      if (zoomRafRef.current !== null) cancelAnimationFrame(zoomRafRef.current);
    };
  }, [applyPanDom, commitGestureView]);

  /**
   * 交互期性能档：按下画布 / 触摸板滚动时临时关掉玻璃模糊与阴影，
   * 让 WebView2 把每一帧都花在画布合成上，而不是重算十几块 backdrop-filter。
   */
  useEffect(() => {
    let settle = 0;
    const on = () => {
      window.clearTimeout(settle);
      document.body.classList.add("is-interacting");
    };
    const offSoon = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(
        () => document.body.classList.remove("is-interacting"),
        180,
      );
    };
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.(".editor-canvas, .editor-viewport, .ly-row, .dock-panel")) on();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", offSoon, true);
    window.addEventListener("pointercancel", offSoon, true);
    window.addEventListener("wheel", on, { passive: true });
    return () => {
      window.clearTimeout(settle);
      document.body.classList.remove("is-interacting");
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", offSoon, true);
      window.removeEventListener("pointercancel", offSoon, true);
      window.removeEventListener("wheel", on);
    };
  }, []);

  /**
   * 双指手势（手指变换）：捏合缩放 + 双指平移。
   * 用 capture 阶段维护触点；第二根手指落下时置 multiTouchRef，
   * onDown 里早退，避免第二指被当成画笔落笔。
   */
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const points = touchPtsRef.current;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (points.size >= 2) {
        multiTouchRef.current = true;
        const [a, b] = [...points.values()];
        pinchPrevRef.current = pinchMetrics(a, b);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !points.has(e.pointerId)) return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (points.size < 2 || !pinchPrevRef.current) return;
      e.preventDefault();
      const [a, b] = [...points.values()];
      const next = pinchMetrics(a, b);
      const d = pinchDelta(pinchPrevRef.current, next);
      pinchPrevRef.current = next;
      const target = zoomLiveRef.current * d.scale;
      zoomLiveRef.current = target;
      zoom(target);
      panLiveRef.current = {
        x: panLiveRef.current.x + d.dx,
        y: panLiveRef.current.y + d.dy,
      };
      applyPanDom();
      commitGestureView();
      // 双指夹角变化 → 视图旋转（不改像素）；小于 0.3° 的抖动忽略。
      if (Math.abs(d.rotationDeg) > 0.3) {
        setViewRotation(rotLiveRef.current + d.rotationDeg);
        applyPanDom();
      }
    };
    const onUp = (e: PointerEvent) => {
      points.delete(e.pointerId);
      if (points.size < 2) {
        multiTouchRef.current = false;
        pinchPrevRef.current = null;
      }
    };
    vp.addEventListener("pointerdown", onDown, true);
    vp.addEventListener("pointermove", onMove, true);
    vp.addEventListener("pointerup", onUp, true);
    vp.addEventListener("pointercancel", onUp, true);
    return () => {
      vp.removeEventListener("pointerdown", onDown, true);
      vp.removeEventListener("pointermove", onMove, true);
      vp.removeEventListener("pointerup", onUp, true);
      vp.removeEventListener("pointercancel", onUp, true);
    };
  }, [setViewRotation, zoom, applyPanDom, commitGestureView]);

  /* ---------------------------------------------------------------- 命令 */

  const pickTool = useCallback((id: ToolId) => {
    setToolChoice(id);
    setError("");
    resetGesture();
  }, [resetGesture]);

  /**
   * 工作区不是「换个名字」：每个预设真的换工具、换停靠面板组合。
   * Essentials / Photography / Painting / Pixel Art 四套各有各的默认面板。
   */
  const pickWorkspace = useCallback((id: WorkspaceId) => {
    const names: Record<WorkspaceId, string> = {
      essentials: "基本功能",
      photography: "摄影",
      painting: "绘画",
      pixelArt: "像素画",
    };
    setPrefs({ activeWorkspace: names[id] });
    const panels: Record<WorkspaceId, Partial<Record<DockGroupId, boolean>>> = {
      essentials: {
        grade: false, props: true, color: true, layers: true, history: false,
        navigator: false, histogram: false, scopes: false, info: false, guides: false, brushes: false,
      },
      photography: {
        grade: false, props: true, color: true, layers: true, history: true,
        navigator: true, histogram: true, scopes: true, info: true, guides: false, brushes: false,
      },
      painting: {
        grade: false, props: true, color: true, layers: true, history: true,
        navigator: true, histogram: false, scopes: false, info: false, guides: false, brushes: true,
      },
      pixelArt: {
        grade: false, props: true, color: true, layers: true, history: false,
        navigator: true, histogram: false, scopes: false, info: true, guides: true, brushes: true,
      },
    };
    setDockOpen((prev) => ({ ...prev, ...panels[id] }));
    pickTool(id === "painting" ? "brush" : id === "pixelArt" ? "pencil" : "move");
  }, [pickTool]);

  const swapColors = useCallback(() => {
    setFg(bg);
    setBg(fg);
  }, [bg, fg]);

  /** 一键回到「前景黑 / 背景白」——与 PS 的默认色一致。 */
  const resetColors = useCallback(() => {
    setFg("#000000");
    setBg("#ffffff");
  }, []);

  useEffect(() => {
    setBrush((b) => (b.color === fg ? b : { ...b, color: fg }));
  }, [fg]);

  // 画笔参数回写偏好设置，下次打开还是这套手感（颜色不存，跟着前景色走）
  useEffect(() => {
    setPrefs({ brushDefaults: toBrushPrefs(brush) });
  }, [brush]);

  /** 导出对话框开关（选格式 + 质量，确定后才弹系统保存框）。 */
  const [exportOpen, setExportOpen] = useState(false);
  /** 图层 > 导出为：打开导出窗时锁定的像素层 id */
  const [layerExportId, setLayerExportId] = useState<string | null>(null);
  /**
   * 打印源：打开打印窗时把整幅画面拼合一次存这里。
   * 之后调纸张/缩放只重排版，不再重新合成图层（大文档合成一次就够贵了）。
   */
  const [printSrc, setPrintSrc] = useState<HTMLCanvasElement | null>(null);
  /** 图片包源：打开时拼合一次，之后改版式只重排版。 */
  const [packageSrc, setPackageSrc] = useState<HTMLCanvasElement | null>(null);
  /** 纹理贴合目标：打开窗时取活动像素层的一份副本，避免边调边改原层。 */
  const [textureTarget, setTextureTarget] = useState<{ surface: HTMLCanvasElement; name: string } | null>(null);
  /** 天空替换目标：同样取活动像素层副本。 */
  const [skyTarget, setSkyTarget] = useState<{ surface: HTMLCanvasElement; name: string } | null>(null);
  /** 滤镜 > 神经滤镜：拿当前像素层的副本开算 */
  const [neuralTarget, setNeuralTarget] = useState<{ surface: HTMLCanvasElement; name: string } | null>(null);
  /**
   * 导出重入锁。
   *
   * 导出要合成 + 编码 + 写盘，全是异步的；用户在这个空档里连点两下，
   * 就会起两条并行的导出 —— 两条都去弹保存框、都去写同一个文件。
   * 用一把同步的锁挡住：第二个请求直接忽略，不做、也不报错。
   */
  const exportingRef = useRef(false);

  const exportPng = useCallback(() => setExportOpen(true), []);

  /** 真正导出：合成 → 编码 → 写盘。format 已由对话框选定。 */
  const doExport = useCallback(
    async (format: ExportFormat, quality: number) => {
      if (exportingRef.current) return;
      exportingRef.current = true;
      setExportOpen(false);
      // 提到 try 外面：即使中途抛错也能在 finally 里把这块全分辨率画布放掉
      let canvas: HTMLCanvasElement | null = null;
      try {
        const spec = formatSpec(format);
        /**
         * 默认保存目录来自偏好设置（偏好 > 文件与存储）。
         * 路径分隔符按系统补一个反斜杠；没设置时保持原行为。
         */
        const dir = currentPrefs().saveDir?.trim();
        const base = suggestFileName(doc.name, format);
        const target = await save({
          title: zh.dialog.saveTitle,
          defaultPath: dir ? `${dir.replace(/[\\/]+$/, "")}\\${base}` : base,
          filters: [{ name: `${spec.label} 图片`, extensions: [spec.ext] }],
        });
        if (typeof target !== "string") return;
        // 导出永远走「干净的合成」：屏幕上可能正开着通道视图（偏色 / 单通道灰度），
        // 那是给眼睛看的，不能跟着文件一起存下去，所以这里另起一张画布重新合成。
        canvas = createSurface(docW, docH);
        composeDoc(doc, canvas);
        const bytes = await encodeCanvas(canvas, format, quality);
        await writeFileBytes(target, bytes);
        setToast(`${zh.editor.exported} · ${spec.label}`);
      } catch (e) {
        setError(`${zh.error.exportFailed}：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        /**
         * 主动把画布缩成 0：大图上这张是全分辨率（几十 MB），
         * 虽然作用域结束会被 GC，但画布的 backing store 释放得比对象晚得多 ——
         * 连导几张不同尺寸的图，内存会一路堆到峰值再掉下来。显式放掉更干净。
         */
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        exportingRef.current = false;
      }
    },
    [doc, docW, docH],
  );

  /**
   * 快速导出：不经过「导出为」的格式/质量窗，直接按 PNG 原样编码。
   * 系统保存框仍会问存哪里，这是 PS「快速导出为 PNG」的实际行为。
   */
  const quickExportPng = useCallback(() => {
    void doExport("png", 100);
  }, [doExport]);

  /** 选择清单文件 → 解析校验 → 弹权限确认；确认前绝不注册菜单。 */
  const loadPluginManifest = useCallback(async () => {
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: String(zh.plugin.fileFilter), extensions: ["json"] }],
      });
      if (typeof picked !== "string") return;
      const bytes = await invoke<number[]>("read_file_bytes", { path: picked });
      const text = new TextDecoder().decode(new Uint8Array(bytes));
      const parsed = parseManifest(JSON.parse(text) as unknown);
      setPendingPlugin({ path: picked, parsed });
    } catch (e) {
      setError(`${String(zh.plugin.loadFailed)}：${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  const confirmPendingPlugin = useCallback(() => {
    if (!pendingPlugin) return;
    try {
      setPlugins((prev) => registerPlugin(prev, pendingPlugin));
      setToast(String(zh.plugin.loaded).replace("{name}", pendingPlugin.parsed.manifest.name));
    } catch (e) {
      setError(`${String(zh.plugin.loadFailed)}：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPendingPlugin(null);
    }
  }, [pendingPlugin]);

  const unloadPluginById = useCallback(
    (id: string) => {
      const found = plugins.find((p) => p.parsed.manifest.id === id);
      setPlugins((prev) => unregisterPlugin(prev, id));
      if (found) {
        setToast(String(zh.plugin.unloaded).replace("{name}", found.parsed.manifest.name));
      }
    },
    [plugins],
  );

  /** 插件菜单点击：每次执行都重新查权限，动作本身走白名单分派器。 */
  const runPluginMenuAction = useCallback(
    async (plugin: LoadedPlugin, action: Parameters<typeof runPluginAction>[1], label: string) => {
      try {
        const result = await runPluginAction(doc, action, plugin.parsed.manifest.permissions, {
          onExportPng: () => doExport("png", 100),
        });
        if (result.doc) {
          onCommit(result.doc, `${label} · ${result.message}`);
        } else {
          setToast(`${label} · ${result.message}`);
        }
      } catch (e) {
        setError(`${String(zh.plugin.failed)}：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [doc, doExport, onCommit],
  );

  /** 把当前处理好的画布交给 Groma：全分辨率干净合成 → PNG → 启动对方导入。 */
  const sendToGroma = useCallback(async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    let canvas: HTMLCanvasElement | null = null;
    try {
      // 与导出走同一条干净合成路径：通道视图 / 校样色偏都不能跟着送过去。
      canvas = createSurface(docW, docH);
      composeDoc(doc, canvas);
      const bytes = await encodeCanvas(canvas, "png", 100);
      await sendImageToGroma(new Uint8Array(bytes), doc.name || "Strata 图片");
      setToast(zh.editor.sendGromaDone);
    } catch (e) {
      setError(`${zh.editor.sendGromaFail}：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      exportingRef.current = false;
    }
  }, [doc, docW, docH]);

  /**
   * 打开文件的重入锁。
   *
   * 打开要走"解码 → 建文档 → 换文档"三步，全异步。用户连点两下同一个文件时，
   * 两条链会各自解一份、各自 onOpenDoc 一次 —— 后到的那次会覆盖前一次，
   * 而且前一次解出来的画布没人回收，白吃一份内存。
   */
  const openingRef = useRef(false);

  /** 打开指定路径：图片按位图解码，.strata 工程走工程解码。 */
  const openFileAt = useCallback(
    async (path: string) => {
      if (openingRef.current) return;
      openingRef.current = true;
      try {
        // 工程编解码器按需加载：只有真的开 / 存 .strata / .psd 时才拉进来。
        const { decodeProject, isStrataPath } = await import("../engine/project");
        if (isStrataPath(path)) {
          const bytes = await readFileBytes(path);
          const next = await decodeProject(bytes);
          next.sourcePath = path;
          setNewDocOpen(false);
          onOpenDoc(next);
          setToast(zh.editor.projectOpened);
        } else {
          // PSD：ag-psd 按需加载，重建图层栈
          const { isPsdPath, decodePsdToDoc } = await import("../engine/psd");
          if (isPsdPath(path)) {
            const bytes = await readFileBytes(path);
            const next = decodePsdToDoc(bytes, baseName(path), path);
            setNewDocOpen(false);
            onOpenDoc(next);
            setToast(zh.editor.projectOpened);
          } else {
            const bitmap = await loadImage(path);
            const next = docFromBitmap(bitmap, baseName(path), path);
            // 打开 PNG / JPEG 时读嵌入 ICC，把文档标成真实色彩空间（不改像素）
            if (["png", "jpg", "jpeg", "webp", "tif", "tiff"].includes(extOf(path))) {
              const icc = await readEmbeddedProfile(path);
              // 真解析优先，描述文本猜标签只作兜底（与 openFile 统一入口同一套逻辑）。
              const guessed = icc
                ? (profileIdFromIccStructured(icc) ?? profileIdFromIcc(icc))
                : null;
              if (guessed) next.profile = guessed;
            }
            setNewDocOpen(false);
            onOpenDoc(next);
          }
        }
        pushRecent(path);
      } catch (e) {
        setError(`${zh.error.openFailed}：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        openingRef.current = false;
      }
    },
    [onOpenDoc, pushRecent],
  );

  /**
   * 文件 > 打开 / 打开为。
   *
   * 「打开」只列受支持格式；「打开为」不按扩展名过滤，允许强制打开
   * 改了后缀 / 没有常见后缀的文件 —— 这也是 PS 两条命令的实际差别。
   */
  const openImage = useCallback(async (mode: "open" | "as" = "open") => {
    // Web 版没有 Tauri 对话框 / 文件系统：明确告诉用户需桌面版，而不是抛原始报错。
    if (!("__TAURI_INTERNALS__" in window)) {
      setToast(zh.editor.needDesktop);
      return;
    }
    try {
      const { STRATA_EXTENSION } = await import("../engine/project");
      const picked = await open({
        title: mode === "as" ? "打开为" : zh.dialog.openTitle,
        multiple: false,
        directory: false,
        filters:
          mode === "as"
            ? [{ name: "所有文件", extensions: ["*"] }]
            : [
                {
                  name: "图片 / 工程 / PSD",
                  extensions: [...IMAGE_EXTENSIONS, STRATA_EXTENSION, ...PSD_EXTENSIONS],
                },
              ],
      });
      if (typeof picked !== "string") return;
      await openFileAt(picked);
    } catch (e) {
      setError(`${zh.error.openFailed}：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [openFileAt]);

  /**
   * 新建画布：Ctrl+N / 文件菜单打开「新建文档」对话框（预设 / 最近使用 /
   * 保存预设），确认后才落档 —— 与开始页共用同一份预设数字，不在两处各写一套。
   */
  const newCanvas = useCallback(() => {
    setNewDocOpen(true);
  }, []);

  /** 对话框确认：按用户选的宽高 / DPI / 背景落一张空白档。 */
  const createNewDoc = useCallback(
    (s: NewDocSettings, label: string) => {
      setNewDocOpen(false);
      try {
        const base = docFromBlank(s.w, s.h, zh.editor.untitled, s.bg, s.dpi);
        // 颜色模式 / 位深直接写进文档元数据（与「图像 > 模式」菜单同一字段）
        const seeded: StrataDoc = {
          ...base,
          colorMode: s.colorMode ?? "rgb",
          bitsPerChannel: s.bits ?? 8,
        };
        onOpenDoc(seeded);
        setToast(`${zh.menu.newCanvasNow} · ${label}`);
      } catch (e) {
        setError(`${zh.error.openFailed}：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [onOpenDoc],
  );

  /** 关闭全部文档：走 App 层的统一出口，避免这里逐份 delete 撤销栈。 */
  const closeAll = useCallback(() => onCloseAll(), [onCloseAll]);

  /**
   * 图像 > 复制：为当前文档做一份深拷贝并新开一个标签页。
   *
   * 图层像素与选区都克隆过（cloneDoc），两份文档之后互不影响；路径清空，
   * 免得「保存」直接覆盖原文件。
   */
  const duplicateImage = useCallback(() => {
    const copy = cloneDoc(doc);
    copy.id = nextDocId();
    copy.name = `${doc.name} ${zh.editor.copySuffix}`;
    copy.sourcePath = undefined;
    copy.dirty = true;
    onOpenDoc(copy);
    setToast(zh.menu.imageDuplicated);
  }, [doc, onOpenDoc]);

  /** 关闭除当前文档之外的所有文档。 */
  const closeOthers = useCallback(() => {
    for (const d of docs) {
      if (d.id !== doc.id) onCloseDoc(d.id);
    }
  }, [doc.id, docs, onCloseDoc]);

  /**
   * 保存工程。
   *
   * - `save`：有 sourcePath 就原地写回（PS 的 Ctrl+S），没有才弹另存；
   * - `as`：永远弹对话框，并把结果设为新的 sourcePath；
   * - `copy`：永远弹对话框，只写副本，不改 sourcePath / dirty。
   *
   * 之前三条命令共用一个无参函数，Save / Save As / Save a Copy 点下去
   * 行为完全一样，是典型的「菜单有、功能是假的」。
   */
  const saveProject = useCallback(
    async (mode: "save" | "as" | "copy" = "save") => {
      if (!("__TAURI_INTERNALS__" in window)) {
        setToast(zh.editor.needDesktop);
        return;
      }
      try {
        const { STRATA_EXTENSION, encodeProject, isStrataPath } = await import(
          "../engine/project"
        );
        const { encodeDocToPsd } = await import("../engine/psd");
        const isCopy = mode === "copy";

        const writeTo = async (target: string) => {
          if (/\.psd$/i.test(target)) {
            const { bytes, warnings } = await encodeDocToPsd(doc);
            await writeFileBytes(target, bytes);
            setToast(
              warnings.length
                ? `${isCopy ? "副本" : "PSD"} 已保存（${warnings.join("、")}）`
                : isCopy
                  ? "PSD 副本已保存"
                  : "PSD 已保存",
            );
          } else {
            const bytes = await encodeProject(doc);
            await writeFileBytes(target, bytes);
            setToast(isCopy ? "工程副本已保存" : zh.editor.projectSaved);
          }
        };

        // ① 原地保存：只有工程 / PSD 能直接写回。
        //    打开的是 PNG/JPG 时，Ctrl+S 绝不能把工程字节覆盖进图片文件。
        if (
          mode === "save" &&
          doc.sourcePath &&
          /\.(strata|psd)$/i.test(doc.sourcePath)
        ) {
          await writeTo(doc.sourcePath);
          onPreview({ ...doc, dirty: false });
          return;
        }

        // ② 需要选路径。
        const canKeepPath =
          !!doc.sourcePath && /\.(strata|psd)$/i.test(doc.sourcePath);
        const target = await save({
          title: isCopy ? "存储副本" : mode === "as" ? "另存为" : zh.dialog.saveProjectTitle,
          defaultPath: isCopy
            ? `${doc.name} 副本.${STRATA_EXTENSION}`
            : isStrataPath(doc.name)
              ? doc.name
              : canKeepPath
                ? doc.sourcePath!
                : `${doc.name}.${STRATA_EXTENSION}`,
          filters: [
            { name: "Strata 工程", extensions: [STRATA_EXTENSION] },
            { name: "Photoshop PSD", extensions: ["psd"] },
          ],
        });
        if (typeof target !== "string") return;
        await writeTo(target);

        if (isCopy) return; // 副本不认领文档
        // 另存为 / 首次保存才更新文档归属。
        if (/\.strata$/i.test(target)) void deleteRecoverySession(`sess-${doc.id}`);
        onPreview({ ...doc, sourcePath: target, dirty: false });
      } catch (e) {
        setError(`${zh.error.saveFailed}：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [doc, onPreview],
  );

  /**
   * 导出 PSD：像素图层逐层交给 ag-psd 编码（先读后写同一套桥）。
   * 与保存工程不同，这里是单向导出，不改 sourcePath / dirty。
   */
  const exportPsd = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      setToast(zh.editor.needDesktop);
      return;
    }
    try {
      const { encodeDocToPsd, PSD_EXTENSION } = await import("../engine/psd");
      const target = await save({
        title: zh.dialog.exportPsdTitle,
        defaultPath: `${baseName(doc.name) || doc.name}.${PSD_EXTENSION}`,
        filters: [{ name: "Photoshop PSD", extensions: [PSD_EXTENSION] }],
      });
      if (typeof target !== "string") return;
      const { bytes, warnings } = await encodeDocToPsd(doc);
      await writeFileBytes(target, bytes);
      setToast(
        warnings.length
          ? `${zh.editor.psdLossyHint}${warnings.join("、")}`
          : zh.editor.psdExported,
      );
    } catch (e) {
      setError(`${zh.error.exportFailed}：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [doc]);

  const onQuit = useCallback(() => {
    void quitApp().catch(() => setError("退出失败，请直接关闭窗口"));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(""), 4000);
    return () => window.clearTimeout(t);
  }, [error]);

  /* ---------------------------------------------------------------- 选区命令 */

  /** 全选：一圈把整块画布套住（PS 的 Ctrl+A）。 */
  const doSelectAll = useCallback(
    () => onCommit(setSelection(doc, selectAllMask(docW, docH)), zh.selection.all),
    [doc, docW, docH, onCommit],
  );

  /** 取消选择：选区直接丢掉，回到「不限制范围」。 */
  const doDeselect = useCallback(() => {
    if (!doc.selection) return;
    onCommit(setSelection(doc, null), zh.selection.none);
  }, [doc, onCommit]);

  /** 反选：没选区时反选等于全选（对齐 PS）。 */
  const doInvert = useCallback(() => {
    if (!doc.selection) {
      onCommit(setSelection(doc, selectAllMask(docW, docH)), zh.selection.all);
      return;
    }
    onCommit(setSelection(doc, invertSelection(doc.selection)), zh.selection.inverted);
  }, [doc, docW, docH, onCommit]);

  /* ---------------------------------------------- 选区修改（PS 的选择 > 修改） */

  /**
   * 修改半径沿用选项条上的「羽化」数值 —— 一个旋钮管三件事，
   * 菜单里把当前半径印出来，避免用户不知道会改多少。
   */
  const selRadius = feather;

  /** 取当前活动文本层（没有就提示）。 */
  const withText = useCallback(
    (fn: (layer: NonNullable<ReturnType<typeof activeTextLayer>>) => void) => () => {
      const t = activeTextLayer(doc);
      if (!t) {
        setToast("先选中一个文本层（或用文字工具打一段字）");
        return;
      }
      fn(t);
    },
    [doc],
  );

  /**
   * 渐隐：按百分比把「上一步之后」混回「上一步之前」。
   * 不撤销 —— 结果是新的一步，历史里能看到「渐隐 60%」。
   */
  const doFade = useCallback(
    (percent: number) => {
      const before = onPeekHistory(historyIndex - 1);
      if (!before) {
        setToast("没有可渐隐的上一步");
        return;
      }
      onCommit(fadeDocument(before, doc, percent), `渐隐 ${percent}%`);
    },
    [doc, historyIndex, onCommit, onPeekHistory],
  );


  /* ------------------------------------------------------ 文件批处理（二） */

  /** 画布 → JPEG 字节（PDF 与 Web 导出共用）。 */
  const canvasJpeg = useCallback(async (canvas: HTMLCanvasElement, q: number): Promise<Uint8Array> => {
    const blob = await new Promise<Blob | null>((res) =>
      canvas.toBlob((b) => res(b), "image/jpeg", Math.min(1, Math.max(0.1, q))),
    );
    if (!blob) throw new Error("JPEG 编码失败");
    return new Uint8Array(await blob.arrayBuffer());
  }, []);

  /** 干净合成一张整档画布（导出永远不用屏幕上的通道预览）。 */
  const composeClean = useCallback((): HTMLCanvasElement => {
    const canvas = createSurface(docW, docH);
    composeDoc(doc, canvas);
    return canvas;
  }, [doc, docW, docH]);

  /** 把画布裁到指定矩形。 */
  const cropCanvas = useCallback(
    (src: HTMLCanvasElement, b: { x: number; y: number; w: number; h: number }): HTMLCanvasElement => {
      const out = createSurface(Math.max(1, Math.round(b.w)), Math.max(1, Math.round(b.h)));
      mustCtx(out).drawImage(src, -b.x, -b.y);
      return out;
    },
    [],
  );

  /** 安全文件名。 */
  const safeName = useCallback(
    (name: string, i: number): string =>
      name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || `item-${i + 1}`,
    [],
  );

  /** 画板导出为多个 PNG。 */
  const exportArtboards = useCallback(async () => {
    const boards = doc.layers.filter((l) => isArtboard(l) && l.artboard);
    if (boards.length === 0) {
      setToast("文档里没有画板（图层 > 新建 > 画板）");
      return;
    }
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const full = composeClean();
    let n = 0;
    for (const b of boards) {
      const box = b.artboard as { x: number; y: number; w: number; h: number };
      await writeFileBytes(`${dir}/${safeName(b.name, n)}.png`, await encodePng(cropCanvas(full, box)));
      n += 1;
    }
    setToast(`已导出 ${n} 个画板到所选文件夹`);
  }, [doc, composeClean, cropCanvas, safeName]);

  /** 画板导出为一个多页 PDF。 */
  const exportArtboardsPdf = useCallback(async () => {
    const boards = doc.layers.filter((l) => isArtboard(l) && l.artboard);
    if (boards.length === 0) {
      setToast("文档里没有画板");
      return;
    }
    const target = await save({
      defaultPath: `${doc.name}-画板.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (typeof target !== "string") return;
    const full = composeClean();
    const pages = [];
    for (const b of boards) {
      const box = b.artboard as { x: number; y: number; w: number; h: number };
      const canvas = cropCanvas(full, box);
      pages.push({
        jpeg: await canvasJpeg(canvas, 0.92),
        width: canvas.width,
        height: canvas.height,
        dpi: doc.dpi ?? 72,
      });
    }
    await writeFileBytes(target, buildPdf(pages));
    setToast(`已导出 ${pages.length} 页 PDF`);
  }, [doc, composeClean, cropCanvas, canvasJpeg]);

  /** 图层复合导出为多个 PNG。 */
  const exportLayerComps = useCallback(async () => {
    const comps = doc.layerComps ?? [];
    if (comps.length === 0) {
      setToast("还没有图层复合（窗口 > 面板 > 图层复合 里保存）");
      return;
    }
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    let n = 0;
    for (const c of comps) {
      const variant = {
        ...doc,
        layers: doc.layers.map((l) =>
          c.visible[l.id] === undefined ? l : { ...l, visible: c.visible[l.id] },
        ),
      };
      const canvas = createSurface(docW, docH);
      composeDoc(variant, canvas);
      await writeFileBytes(`${dir}/${safeName(c.name, n)}.png`, await encodePng(canvas));
      n += 1;
    }
    setToast(`已导出 ${n} 个图层复合`);
  }, [doc, docW, docH, safeName]);

  /* ------------------------------------------------ 新增导出：JPG / PDF / WPG / Zoomify */

  /** 文件 > 导出 > 快速导出为 JPG（不进导出对话框，直接按 92 品质落盘）。 */
  const quickExportJpg = useCallback(async () => {
    try {
      const target = await save({
        defaultPath: `${doc.name}.jpg`,
        filters: [{ name: "JPEG 图片", extensions: ["jpg", "jpeg"] }],
      });
      if (typeof target !== "string") return;
      const canvas = composeClean();
      await writeFileBytes(target, await encodeCanvas(canvas, "jpeg", 92));
      canvas.width = 0;
      canvas.height = 0;
      setToast("已快速导出 JPG（品质 92）");
    } catch (e) {
      setError(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [doc.name, composeClean]);

  /** 把「当前合成」或「全部画板」写成多页 PDF。 */
  const exportPresentationPdf = useCallback(async () => {
    const target = await save({
      defaultPath: `${doc.name}-演示文稿.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (typeof target !== "string") return;
    const full = composeClean();
    const boards = doc.layers.filter((l) => isArtboard(l) && l.artboard);
    const boxes = boards.length
      ? boards.map((b) => b.artboard as { x: number; y: number; w: number; h: number })
      : [{ x: 0, y: 0, w: docW, h: docH }];
    const pages = [];
    for (const box of boxes) {
      const canvas = cropCanvas(full, box);
      pages.push({
        jpeg: await canvasJpeg(canvas, 0.92),
        width: canvas.width,
        height: canvas.height,
        dpi: doc.dpi ?? 72,
      });
    }
    await writeFileBytes(target, buildPdf(pages));
    setToast(`已导出 PDF 演示文稿 · ${pages.length} 页`);
  }, [doc, docW, docH, composeClean, cropCanvas, canvasJpeg]);

  /** 图层复合 → 多页 PDF。 */
  const exportLayerCompsPdf = useCallback(async () => {
    const comps = doc.layerComps ?? [];
    if (comps.length === 0) {
      setToast("还没有图层复合（窗口 > 图层复合 里保存）");
      return;
    }
    const target = await save({
      defaultPath: `${doc.name}-图层复合.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (typeof target !== "string") return;
    const pages = [];
    for (const c of comps) {
      const variant = {
        ...doc,
        layers: doc.layers.map((l) =>
          c.visible[l.id] === undefined ? l : { ...l, visible: c.visible[l.id] },
        ),
      };
      const canvas = createSurface(docW, docH);
      composeDoc(variant, canvas);
      pages.push({
        jpeg: await canvasJpeg(canvas, 0.92),
        width: canvas.width,
        height: canvas.height,
        dpi: doc.dpi ?? 72,
      });
    }
    await writeFileBytes(target, buildPdf(pages));
    setToast(`已导出 ${pages.length} 页图层复合 PDF`);
  }, [doc, docW, docH, canvasJpeg]);

  /** 图层复合 → Web 照片画廊（PS 的 WPG：一页缩略图 + 每页大图）。 */
  const exportLayerCompsWpg = useCallback(async () => {
    const comps = doc.layerComps ?? [];
    if (comps.length === 0) {
      setToast("还没有图层复合（窗口 > 图层复合 里保存）");
      return;
    }
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const cards: string[] = [];
    for (let i = 0; i < comps.length; i += 1) {
      const c = comps[i];
      const variant = {
        ...doc,
        layers: doc.layers.map((l) =>
          c.visible[l.id] === undefined ? l : { ...l, visible: c.visible[l.id] },
        ),
      };
      const canvas = createSurface(docW, docH);
      composeDoc(variant, canvas);
      const name = `${safeName(c.name, i)}.jpg`;
      await writeFileBytes(`${dir}/images/${name}`, await encodeCanvas(canvas, "jpeg", 92));
      cards.push(
        `<figure><a href="images/${name}"><img src="images/${name}" alt="${c.name}"><figcaption>${c.name}</figcaption></a></figure>`,
      );
    }
    const html = `<!doctype html><meta charset="utf-8"><title>${doc.name} · Web 画廊</title>
<style>body{margin:0;background:#111;color:#eee;font:14px/1.5 system-ui,sans-serif;padding:32px}
h1{font-weight:600;font-size:18px;margin:0 0 24px}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:18px}
figure{margin:0;background:#1b1b1b;border-radius:8px;overflow:hidden}
img{display:block;width:100%;height:auto}
figcaption{padding:8px 10px;color:#bbb}
a{color:inherit;text-decoration:none}</style>
<h1>${doc.name} · 图层复合</h1><div class="gallery">${cards.join("")}</div>`;
    await writeFileBytes(`${dir}/index.html`, new TextEncoder().encode(html));
    setToast(`已导出 Web 画廊 · ${comps.length} 个复合`);
  }, [doc, docW, docH, safeName]);

  /** Zoomify：按 256 像素瓦片切图，并生成可平移缩放的 HTML 查看器。 */
  const exportZoomify = useCallback(async () => {
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const full = composeClean();
    const tile = 256;
    const levels: { scale: number; w: number; h: number }[] = [];
    let w = docW;
    let h = docH;
    while (true) {
      levels.push({ scale: w / docW, w, h });
      if (w <= tile && h <= tile) break;
      w = Math.max(1, Math.ceil(w / 2));
      h = Math.max(1, Math.ceil(h / 2));
    }
    const metaTiles: { level: number; x: number; y: number }[] = [];
    for (let li = 0; li < levels.length; li += 1) {
      const lv = levels[li];
      const canvas = createSurface(lv.w, lv.h);
      mustCtx(canvas).drawImage(full, 0, 0, lv.w, lv.h);
      for (let ty = 0; ty * tile < lv.h; ty += 1) {
        for (let tx = 0; tx * tile < lv.w; tx += 1) {
          const cell = createSurface(tile, tile);
          mustCtx(cell).drawImage(canvas, -tx * tile, -ty * tile);
          await writeFileBytes(
            `${dir}/TileGroup0/${li}-${tx}-${ty}.jpg`,
            await encodeCanvas(cell, "jpeg", 88),
          );
          metaTiles.push({ level: li, x: tx, y: ty });
        }
      }
    }
    const html = `<!doctype html><meta charset="utf-8"><title>${doc.name} · Zoomify</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#0d0d0d;color:#ddd;font:13px system-ui}
#stage{position:absolute;inset:0;cursor:grab}#stage.drag{cursor:grabbing}
#stage img{position:absolute;transform-origin:0 0;image-rendering:auto;user-select:none;-webkit-user-drag:none}
.bar{position:fixed;left:16px;bottom:16px;background:#1c1c1ccc;padding:8px 12px;border-radius:8px;display:flex;gap:10px;align-items:center;backdrop-filter:blur(8px)}
button{background:#333;color:#eee;border:0;border-radius:5px;padding:4px 10px;cursor:pointer}button:hover{background:#444}</style>
<div id="stage"><img id="view" src="TileGroup0/0-0-0.jpg" alt=""></div>
<div class="bar"><button id="out">−</button><span id="zoom">100%</span><button id="in">＋</button><button id="fit">适应</button></div>
<script>
const W=${docW},H=${docH},S=256;let z=1,tx=0,ty=0,img=document.getElementById('view'),stage=document.getElementById('stage');
function draw(){img.style.width=(W*z)+'px';img.style.height=(H*z)+'px';img.style.left=tx+'px';img.style.top=ty+'px';document.getElementById('zoom').textContent=Math.round(z*100)+'%'}
function fit(){z=Math.min(innerWidth/W,innerHeight/H)*0.92;tx=(innerWidth-W*z)/2;ty=(innerHeight-H*z)/2;draw()}
stage.addEventListener('wheel',e=>{e.preventDefault();const k=e.deltaY<0?1.15:0.87;const nx=z*k;if(nx<0.05||nx>8)return;const r=stage.getBoundingClientRect();const mx=e.clientX-r.left,my=e.clientY-r.top;tx=mx-(mx-tx)*(nx/z);ty=my-(my-ty)*(nx/z);z=nx;draw()},{passive:false});
let drag=null;stage.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,tx,ty};stage.classList.add('drag');stage.setPointerCapture(e.pointerId)});
stage.addEventListener('pointermove',e=>{if(!drag)return;tx=drag.tx+e.clientX-drag.x;ty=drag.ty+e.clientY-drag.y;draw()});
stage.addEventListener('pointerup',()=>{drag=null;stage.classList.remove('drag')});
document.getElementById('in').onclick=()=>{z=Math.min(8,z*1.25);draw()};
document.getElementById('out').onclick=()=>{z=Math.max(0.05,z/1.25);draw()};
document.getElementById('fit').onclick=fit;addEventListener('resize',fit);fit();
</script>`;
    await writeFileBytes(`${dir}/index.html`, new TextEncoder().encode(html));
    setToast(`已导出 Zoomify · ${metaTiles.length} 张瓦片`);
  }, [doc.name, docW, docH, composeClean]);

  /** 生成图像资源：按 1x / 2x / 0.5x 各出一张 PNG。 */  const generateImageAssets = useCallback(async () => {
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const full = composeClean();
    const variants: [string, number][] = [
      ["", 1],
      ["@2x", 2],
      ["@0.5x", 0.5],
    ];
    for (const [suffix, k] of variants) {
      const w = Math.max(1, Math.round(docW * k));
      const h = Math.max(1, Math.round(docH * k));
      const c = createSurface(w, h);
      const ctx = mustCtx(c);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(full, 0, 0, w, h);
      await writeFileBytes(`${dir}/${safeName(doc.name, 0)}${suffix}.png`, await encodePng(c));
    }
    setToast("已生成 1x / 2x / 0.5x 三档图像资源");
  }, [doc, docW, docH, composeClean, safeName]);

  /** 打包：把工程与所有链接型智能对象的源文件复制到同一文件夹。 */
  const packageProject = useCallback(async () => {
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const { encodeProject } = await import("../engine/project");
    const bytes = await encodeProject(doc);
    await writeFileBytes(`${dir}/${safeName(doc.name, 0)}.strata`, bytes);
    let copied = 0;
    for (const l of doc.layers) {
      if (!l.smartPath) continue;
      try {
        const data = await readFileBytes(l.smartPath);
        const base = l.smartPath.replace(/^.*[\\/]/, "");
        await writeFileBytes(`${dir}/${base}`, data);
        copied += 1;
      } catch {
        /* 单个文件读不到就跳过 */
      }
    }
    setToast(`已打包工程${copied > 0 ? `，并复制 ${copied} 个链接素材` : ""}`);
  }, [doc, safeName]);

  /** 把多个图片文件作为一个图层堆栈打开。 */
  const loadFilesIntoStack = useCallback(async () => {
    const picked = await open({
      multiple: true,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    if (list.length === 0) return;
    let next = doc;
    let n = 0;
    for (const path of list) {
      try {
        const bytes = await readFileBytes(path);
        const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const name = path.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
        next = insertAboveActive(next, placeAsSmart(next, img, name, undefined));
        n += 1;
      } catch {
        /* 单张失败跳过 */
      }
    }
    if (n === 0) {
      setToast("这些文件都读不出来");
      return;
    }
    onCommit(next, "将文件载入堆栈");
    setToast(`已载入 ${n} 个文件为图层`);
  }, [doc, onCommit]);

  /** 文档统计。 */
  const openStatistics = useCallback(() => {
    const stats = computeHistogram(composeClean());
    if (!stats) {
      setToast("统计不出来（画布为空？）");
      return;
    }
    const whole = (arr: Uint32Array): number => {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < 256; i += 1) {
        sum += i * arr[i];
        cnt += arr[i];
      }
      return cnt > 0 ? sum / cnt : 0;
    };
    setStatsDialog({
      pixels: stats.pixels,
      mean: whole(stats.lum).toFixed(1),
      median: stats.median.toFixed(1),
      r: whole(stats.r).toFixed(1),
      g: whole(stats.g).toFixed(1),
      b: whole(stats.b).toFixed(1),
    });
  }, [composeClean]);

  /** 全景拼接：对齐 + 扩展画布 + 混合。 */
  const photomerge = useCallback(() => {
    const picked = doc.layers.filter((l) => l.kind === "pixel");
    if (picked.length < 2) {
      setToast("至少需要两层像素（把要拼的图先放进同一份文档）");
      return;
    }
    const shifted = autoAlignLayers(doc).doc;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const l of shifted.layers) {
      if (l.kind !== "pixel") continue;
      const b = contentBounds(l.surface);
      if (!b) continue;
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    }
    if (!Number.isFinite(x0)) {
      setToast("图层里没有内容");
      return;
    }
    const w = Math.max(1, Math.round(x1 - x0));
    const h = Math.max(1, Math.round(y1 - y0));
    // 多频段融合代价随像素数线性增长：工作画布限制在 150 万像素内，
    // 结果再放大回原尺寸（低频过渡不受影响，符合全景查看习惯）。
    const workScale = Math.min(1, Math.sqrt(1_500_000 / (w * h)));
    const fw = Math.max(1, Math.round(w * workScale));
    const fh = Math.max(1, Math.round(h * workScale));
    const moved = {
      ...shifted,
      width: w,
      height: h,
      layers: shifted.layers.map((l) => {
        if (l.kind !== "pixel") return l;
        const s2 = createSurface(fw, fh);
        mustCtx(s2).drawImage(l.surface, -x0 * workScale, -y0 * workScale, w * workScale, h * workScale);
        return { ...l, surface: s2 };
      }),
    };

    setToast("正在接缝检测与多频段融合，稍候…");
    setTimeout(() => {
      // 融合（移植自 PhotoCraft panorama/blend.rs）：
      // 1) 各层亮度 + 覆盖 → 最小代价接缝，决定每个重叠像素归哪张图；
      // 2) 归属作为权重跑拉普拉斯金字塔多频段混合 —— 低频大范围过渡、高频保细节，接缝不可见。
      const parts = moved.layers.filter((l) => l.kind === "pixel");
      if (parts.length < 2) {
        setToast("至少需要两层像素来融合");
        return;
      }
      const luma: Float32Array[] = [];
      const cover: Uint8Array[] = [];
      const imgs: RoiImage[] = [];
      for (const l of parts) {
        const img = readPixels(l.surface);
        const gray = new Float32Array(fw * fh);
        const mask = new Uint8Array(fw * fh);
        for (let i = 0; i < fw * fh; i += 1) {
          const p = i * 4;
          gray[i] = (0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]) / 255;
          mask[i] = img.data[p + 3] > 127 ? 1 : 0;
        }
        luma.push(gray);
        cover.push(mask);
        // 紧凑 ROI：只保留有内容的 bbox，避免金字塔在透明区空跑（实测 12s → 2.5s）
        let bx0 = fw, by0 = fh, bx1 = -1, by1 = -1;
        for (let y = 0; y < fh; y += 1) {
          for (let x = 0; x < fw; x += 1) {
            if (!mask[y * fw + x]) continue;
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
          }
        }
        if (bx1 < 0) {
          imgs.push({ x0: 0, y0: 0, w: fw, h: fh, ch: 3, px: new Float32Array(fw * fh * 3), alpha: new Float32Array(fw * fh) });
          continue;
        }
        const rw = bx1 - bx0 + 1;
        const rh = by1 - by0 + 1;
        const px = new Float32Array(rw * rh * 3);
        const alpha = new Float32Array(rw * rh);
        for (let y = 0; y < rh; y += 1) {
          for (let x = 0; x < rw; x += 1) {
            const s = ((y + by0) * fw + x + bx0) * 4;
            const d = y * rw + x;
            alpha[d] = img.data[s + 3] / 255;
            for (let c = 0; c < 3; c += 1) {
              const sv = img.data[s + c] / 255;
              px[d * 3 + c] = sv <= 0.04045 ? sv / 12.92 : Math.pow((sv + 0.055) / 1.055, 2.4);
            }
          }
        }
        imgs.push({ x0: bx0, y0: by0, w: rw, h: rh, ch: 3, px, alpha });
      }
      const labels = seamLabels(fw, fh, luma, cover, parts.map((_, i) => i));
      const weights = imgs.map((im, k) => {
        const wt = new Float32Array(im.w * im.h);
        for (let y = 0; y < im.h; y += 1) {
          for (let x = 0; x < im.w; x += 1) {
            wt[y * im.w + x] = labels[(y + im.y0) * fw + x + im.x0] === k ? 1 : 0;
          }
        }
        return wt;
      });
      const fused = multiband(fw, fh, imgs, weights);
      const outSmall = createSurface(fw, fh);
      const outImg = readPixels(outSmall);
      for (let i = 0; i < fw * fh; i += 1) {
        const p = i * 4;
        for (let c = 0; c < 3; c += 1) {
          const lin = Math.max(0, Math.min(1, fused.color[i * 3 + c]));
          const s = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
          outImg.data[p + c] = Math.round(s * 255);
        }
        outImg.data[p + 3] = Math.round(fused.coverage[i] * 255);
      }
      mustCtx(outSmall).putImageData(outImg, 0, 0);
      // 放大回原尺寸（workScale=1 时直接用小图，避免无谓重采样）
      const out = createSurface(w, h);
      const octx = mustCtx(out);
      octx.imageSmoothingQuality = "high";
      octx.drawImage(outSmall, 0, 0, w, h);
      const first = parts[0].id;
      const nextLayers = moved.layers.map((l) => {
        if (l.id === first && l.kind === "pixel") return { ...l, surface: out };
        if (l.kind === "pixel") return { ...l, visible: false };
        return l;
      });
      onCommit({ ...moved, width: w, height: h, layers: nextLayers, activeLayerId: first, dirty: true }, "Photomerge 全景拼接（多频段融合）");
      setToast(`已拼接：${w}×${h}，接缝 + 多频段融合，${parts.length} 张图${workScale < 1 ? `（${Math.round(workScale * 100)}% 工作分辨率）` : ""}`);
    }, 60);
  }, [doc, onCommit]);

  /**
   * Merge to HDR：多曝光真合并（Debevec 响应曲线 + hat 加权辐射 + ghost removal）。
   *
   * 参与层取多选（≥2）或全部可见像素层，每层当作一张不同曝光的照片，
   * 从图层自身估计相对曝光；结果经 Reinhard 高光压缩映射回 8 位写进顶层。
   * 移植自 PhotoCraft hdr.rs（MIT / Apache-2.0），纯函数内核见 algos/hdr.ts。
   */
  const mergeToHdr = useCallback(() => {
    const ids = doc.selectedLayerIds ?? [];
    const pool =
      ids.length >= 2
        ? doc.layers.filter((l) => ids.includes(l.id) && l.kind === "pixel")
        : doc.layers.filter((l) => l.kind === "pixel" && l.visible);
    if (pool.length < 2) {
      setToast("HDR 合并至少要两层可见像素层（当作不同曝光）");
      return;
    }
    const imgs = pool.map((l) => {
      const img = readPixels(l.surface);
      return { data: img.data, width: img.width, height: img.height };
    });
    // 尺寸不一致时以文档尺寸为准缩放到统一尺寸（简化对齐，MTB 平移对齐留给后续）
    const dw = doc.width;
    const dh = doc.height;
    const aligned = imgs.map((im, k) => {
      if (im.width === dw && im.height === dh) return im;
      const cv = createSurface(dw, dh);
      mustCtx(cv).drawImage(pool[k].surface, 0, 0, dw, dh);
      const img = readPixels(cv);
      return { data: img.data, width: dw, height: dh };
    });
    try {
      const { image, hdr } = mergeAndTone(aligned, { removeGhosts: true });
      const top = pool[pool.length - 1];
      const surface = createSurface(dw, dh);
      const out = readPixels(surface);
      out.data.set(image.data);
      writePixels(surface, out);
      const layers = doc.layers.map((l) => (l.id === top.id ? { ...l, surface } : l));
      onCommit({ ...doc, layers, dirty: true }, "合并到 HDR（Debevec 响应曲线）");
      const stops = hdr.stops.toFixed(1);
      const ghosts = Math.round(hdr.ghostFraction * 100);
      setToast(`HDR 合并完成：动态范围约 ${stops} 档，去鬼影 ${ghosts}%（8 位预览，已色调映射）`);
    } catch (e) {
      setToast(`HDR 合并失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [doc, onCommit]);

  /* ------------------------------------------------------ 文件（收尾五） */

  /** 把当前文档的调整层原样取出来（顺序即堆叠顺序）。 */
  const adjustmentStack = useCallback(
    () => doc.layers.filter((l) => l.kind === "adjust"),
    [doc.layers],
  );

  /**
   * 文件 > 自动 > 裁正照片。
   *
   * 先用 PhotoCraft 的 scancrop 算法（Otsu + 形态学 + 凸包最小外接矩形）
   * 找出扫描图里每张照片的四边形与旋转角，按四角透视展平成直立图层 ——
   * 这是真正的旋转校正，旧版只能切轴对齐矩形。
   * 检测不到（背景太杂）时回退旧的连通域轴对齐切图。
   */
  const cropAndStraighten = useCallback(() => {
    const full = composeClean();
    const detectMax = 800;
    const k = Math.min(1, detectMax / Math.max(full.width, full.height));
    const dw = Math.max(1, Math.round(full.width * k));
    const dh = Math.max(1, Math.round(full.height * k));
    const small = createSurface(dw, dh);
    const sctx = mustCtx(small);
    sctx.imageSmoothingQuality = "medium";
    sctx.drawImage(full, 0, 0, dw, dh);
    const img = sctx.getImageData(0, 0, dw, dh);

    // 新路径：凸包最小外接矩形，能测旋转并按四角展平
    const photos = findPhotos({ data: img.data, width: dw, height: dh });
    if (photos.length > 0) {
      let next = doc;
      photos.forEach((p, i) => {
        // 检测在缩小图上，四角按比例放大回全分辨率
        const quad = p.corners.map(([x, y]) => ({ x: x / k, y: y / k }));
        const outW = Math.max(1, Math.round(p.width / k));
        const outH = Math.max(1, Math.round(p.height / k));
        const upright = rectifyQuadSurface(full, quad, outW, outH);
        next = placeRaster(next, `裁正 ${i + 1}`, upright);
      });
      onCommit(next, "裁正照片（含旋转校正）");
      const rotated = photos.filter((p) => Math.abs(p.angle) > 0.5).length;
      setToast(`切出 ${photos.length} 张并转正（${rotated} 张带旋转，最大 ${Math.max(0, ...photos.map((p) => Math.abs(p.angle))).toFixed(1)}°）`);
      return;
    }

    // 回退：旧的连通域轴对齐切图
    const res = findPhotoRegions(img.data, dw, dh, 32, 0.004);
    if (res.singleBlob || res.boxes.length === 0) {
      setToast("只找到一整块内容，没有多张照片可分（背景可能太杂）");
      return;
    }
    let next = doc;
    let n = 0;
    for (const b of res.boxes) {
      const box = {
        x: Math.round(b.x / k),
        y: Math.round(b.y / k),
        w: Math.round(b.w / k),
        h: Math.round(b.h / k),
      };
      next = placeRaster(next, `裁正 ${n + 1}`, cropCanvas(full, box));
      n += 1;
    }
    onCommit(next, "裁正照片");
    setToast(`切出 ${n} 张（轴对齐，背景 rgb(${res.background.join(", ")})）`);
  }, [doc, composeClean, cropCanvas, onCommit]);

  /** 文件 > 导出 > 颜色查找表：把当前调整层烘成 33³ 的 .cube。 */
  const exportCube = useCallback(async () => {
    const adjusts = adjustmentStack();
    if (adjusts.length === 0) {
      setToast("当前文档没有调整层，导出的只会是恒等 LUT");
    }
    const target = await save({
      defaultPath: `${doc.name}.cube`,
      filters: [{ name: "3D LUT", extensions: ["cube"] }],
    });
    if (typeof target !== "string") return;
    const lut = identityLut(CUBE_SIZE);
    const canvas = createSurface(lut.width, lut.height);
    mustCtx(canvas).putImageData(
      new ImageData(new Uint8ClampedArray(lut.data), lut.width, lut.height),
      0,
      0,
    );
    const temp = buildAdjustedDoc(canvas, adjusts, { name: "LUT", dpi: 72 });
    const out = createSurface(lut.width, lut.height);
    composeDoc(temp, out);
    const data = mustCtx(out).getImageData(0, 0, lut.width, lut.height).data;
    const text = lutToCube(data, lut.width, CUBE_SIZE, doc.name);
    await writeFileBytes(target, new TextEncoder().encode(text));
    setToast(`已导出 ${CUBE_SIZE}³ LUT（${adjusts.length} 个调整层）`);
  }, [doc.name, adjustmentStack]);

  /** 文件 > 自动 > 批处理：把当前调整层批量套到多张图上。 */
  const batchProcess = useCallback(async () => {
    const adjusts = adjustmentStack();
    if (adjusts.length === 0) {
      setToast("当前文档没有调整层可套用（先加几个调整图层）");
      return;
    }
    const picked = await open({
      multiple: true,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    if (list.length === 0) return;
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    const fmt = window.prompt("输出格式：png / jpg", "jpg");
    if (fmt === null) return;
    const format = fmt.trim().toLowerCase() === "png" ? "png" : "jpg";
    let n = 0;
    for (const path of list) {
      try {
        const bytes = await readFileBytes(path);
        const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const base = createSurface(img.width, img.height);
        mustCtx(base).drawImage(img, 0, 0);
        const temp = buildAdjustedDoc(base, adjusts, { name: path });
        const out = createSurface(img.width, img.height);
        composeDoc(temp, out);
        const name = path.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
        const data = format === "png" ? await encodePng(out) : await canvasJpeg(out, 0.92);
        await writeFileBytes(`${dir}/${name}.${format}`, data);
        n += 1;
      } catch {
        /* 单张失败跳过 */
      }
    }
    setToast(n > 0 ? `已按当前调整处理 ${n} 张` : "没有处理成功的文件");
  }, [adjustmentStack, canvasJpeg]);


  /* --------------------------------------------------- 文件（收尾四：联系表/注释/数据组） */

  /** 文件 > 自动 > 联系表 II：把选中的多张图排成网格合到一层。 */
  const contactSheet = useCallback(async () => {
    const picked = await open({
      multiple: true,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    if (list.length === 0) return;
    // 版式参数交给可拖动浮窗，不再用 window.prompt 一问一答。
    setContactSheetPaths(list);
  }, []);

  /** 联系表 II：按浮窗里的列/行、间距、标题、顺序、背景一次性栅格化。 */
  const submitContactSheet = useCallback((opts: ContactSheetOptions) => {
    const list = contactSheetPaths;
    setContactSheetPaths(null);
    if (!list || list.length === 0) return;
    void (async () => {
      const imgs: { img: ImageBitmap; name: string }[] = [];
      for (const path of list) {
        try {
          const bytes = await readFileBytes(path);
          const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
          const img = await decodeImage(bytes, mime);
          imgs.push({ img, name: path.replace(/^.*[\\/]/, "") });
        } catch {
          /* 跳过读不出的 */
        }
      }
      if (imgs.length === 0) {
        setToast("这些图片都读不出来");
        return;
      }
      const cols = Math.max(1, opts.columns);
      const rows = opts.rows > 0 ? opts.rows : Math.ceil(imgs.length / cols);
      const gap = opts.autoSpacing ? 8 : opts.gap;
      const titleH = opts.caption ? 22 : 0;
      const cell = opts.autoSpacing
        ? Math.max(24, Math.floor(Math.min(
            (docW - gap * (cols + 1)) / cols,
            (docH - gap * (rows + 1) - titleH * rows) / Math.max(1, rows),
          )))
        : opts.cell;
      const sheet = createSurface(docW, docH);
      const ctx = mustCtx(sheet);
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, docW, docH);
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillStyle = "#333";
      let y = gap;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          // 「先行后列」与「先列后行」是 PS 放置顺序的两个真选项。
          const index = opts.order === "across" ? r * cols + c : c * rows + r;
          const item = imgs[index];
          if (!item) continue;
          const x = gap + c * (cell + gap);
          const k = Math.min(cell / item.img.width, cell / item.img.height);
          const w = Math.max(1, Math.round(item.img.width * k));
          const h = Math.max(1, Math.round(item.img.height * k));
          ctx.drawImage(item.img, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
          if (opts.caption) ctx.fillText(item.name.slice(0, 18), x, y + cell + 10);
        }
        y += cell + titleH + gap;
        if (y > docH) break;
      }
      onCommit(placeRaster(doc, `联系表（${imgs.length} 张）`, sheet), "联系表 II");
      setToast(`已排入 ${imgs.length} 张缩略图（${cols} 列 × ${rows} 行）`);
    })();
  }, [contactSheetPaths, doc, docW, docH, onCommit]);

  /** 智能滤镜混合选项：只改栈内那一支，重渲染走 filterOps 同一口径。 */
  const submitSmartFilterBlend = useCallback((
    index: number,
    opts: { blend: BlendId; opacity: number; enabled: boolean },
  ) => {
    const next = setSmartFilterOptions(doc, index, opts);
    if (next !== doc) onCommit(next, "智能滤镜混合选项");
    else setToast("当前图层没有这一支智能滤镜");
  }, [doc, onCommit]);

  /** 视频 > 解释素材：浮窗确认帧率后真改写帧序列时序。 */
  const submitInterpretFootage = useCallback((fps: number) => {
    const v = activeVideoLayer(doc);
    setInterpretFootageOpen(false);
    if (!v) return;
    onCommit(setFrameRate(doc, v.id, fps), "解释素材帧率");
  }, [doc, onCommit]);

  /** 文件 > 导入 > 注释：从 .txt / .md 读入文档备注。 */
  const importNotes = useCallback(async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "文本", extensions: ["txt", "md"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    try {
      const bytes = await readFileBytes(picked);
      const text = new TextDecoder().decode(bytes);
      onCommit({ ...doc, note: text.slice(0, 20000) }, "导入注释");
      setToast("已把文件内容读成文档备注（窗口 > 面板 > 注释 可看）");
    } catch {
      setToast("这个文本文件读不出来");
    }
  }, [doc, onCommit]);

  /** 文件 > 导入 > 变量数据组：读 CSV 建数据组；导出则逐个渲染成 PNG。 */
  const importDataSets = useCallback(async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "CSV", extensions: ["csv", "txt"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    try {
      const bytes = await readFileBytes(picked);
      const text = new TextDecoder().decode(bytes).replace(/\r\n?/g, "\n");
      const rows = text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (rows.length < 2) {
        setToast("CSV 至少要有表头 + 一行数据");
        return;
      }
      const header = rows[0].split(",").map((h) => h.trim());
      const sets = rows.slice(1).map((line, i) => {
        const cells = line.split(",").map((c) => c.trim());
        const values: Record<string, string> = {};
        header.forEach((h, k) => {
          values[h] = cells[k] ?? "";
        });
        return { name: values.name || values.Name || `数据组 ${i + 1}`, values };
      });
      onCommit({ ...doc, dataSets: sets }, "导入变量数据组");
      setToast(`已导入 ${sets.length} 组数据（字段：${header.slice(0, 4).join(" / ")}）`);
    } catch {
      setToast("这个 CSV 读不出来");
    }
  }, [doc, onCommit]);

  /** 文件 > 导出 > 数据组为文件：每组渲染一张 PNG。 */
  const exportDataSets = useCallback(async () => {
    const sets = doc.dataSets ?? [];
    if (sets.length === 0) {
      setToast("还没有数据组（文件 > 导入 > 变量数据组）");
      return;
    }
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    let n = 0;
    for (const set of sets) {
      const next = applyDataSet(doc, set.name);
      const canvas = createSurface(docW, docH);
      composeDoc(next ?? doc, canvas);
      await writeFileBytes(`${dir}/${safeName(set.name, n)}.png`, await encodePng(canvas));
      n += 1;
    }
    setToast(`已按数据组导出 ${n} 张`);
  }, [doc, docW, docH, safeName]);


  /* ------------------------------------------------------ 文件（收尾三） */

  /** 文件 > 还原：从磁盘重新读回这份工程，作为一次可撤销的操作。 */
  const revertFile = useCallback(async () => {
    if (!doc.sourcePath) {
      setToast("这份文档还没保存过，没有可还原的文件");
      return;
    }
    try {
      const { decodeProject, isStrataPath } = await import("../engine/project");
      if (!isStrataPath(doc.sourcePath)) {
        setToast("只有 .strata 工程支持还原（图片格式没有可回滚的编辑记录）");
        return;
      }
      const bytes = await readFileBytes(doc.sourcePath);
      const reloaded = await decodeProject(bytes);
      onCommit(
        {
          ...reloaded,
          // 保持当前文档的 id / 名称，历史栈才接得上
          id: doc.id,
          name: doc.name,
          sourcePath: doc.sourcePath,
          width: reloaded.width,
          height: reloaded.height,
        },
        "还原",
      );
      setToast("已从磁盘还原（这一步可以撤销）");
    } catch (e) {
      setToast(`还原失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [doc, onCommit]);

  /** 文件 > 导出 > 存储为 Web 所用格式（旧版）：格式 + 质量 + 缩放。 */
  const [webOpts, setWebOpts] = useState<{ format: "png" | "jpg" | "webp"; quality: number; scale: number } | null>(
    null,
  );

  const saveForWeb = useCallback(async () => {
    if (!webOpts) return;
    const target = await save({
      defaultPath: `${doc.name}.${webOpts.format}`,
      filters: [
        {
          name: webOpts.format === "png" ? "PNG" : webOpts.format === "jpg" ? "JPEG" : "WebP",
          extensions: [webOpts.format === "jpg" ? "jpg" : webOpts.format],
        },
      ],
    });
    if (typeof target !== "string") return;
    const k = webOpts.scale;
    const w = Math.max(1, Math.round(docW * k));
    const h = Math.max(1, Math.round(docH * k));
    const c = createSurface(w, h);
    const ctx = mustCtx(c);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(composeClean(), 0, 0, w, h);
    const bytes =
      webOpts.format === "png"
        ? await encodePng(c)
        : await canvasJpeg(c, webOpts.quality / 100);
    await writeFileBytes(target, bytes);
    setWebOpts(null);
    setToast(`已导出 ${w}×${h}（${(bytes.length / 1024).toFixed(0)} KB）`);
  }, [webOpts, doc, docW, docH, composeClean, canvasJpeg]);

  /**
   * 文件 > 导出 > 渲染视频：把视频图层的帧序列逐帧合成后导出为 GIF。
   *
   * Strata 的视频图层是帧序列模型，没有视频编码器（H.264 那些是几百 KB 起步
   * 的原生依赖，碰体积红线），所以这里的落点是 GIF —— 纯 TS 编码器
   * （engine/gif.ts，经 PIL 实测对账），导出的就是真正能动的动图。
   */
  const [renderVideo, setRenderVideo] = useState<
    { scale: number; maxSide: number } | null
  >(null);

  /** 文件 > 脚本 > 浏览（Bridge 式文件夹浏览）。 */
  const [browseOpen, setBrowseOpen] = useState(false);

  /** 文件 > 打开 EXR 部件：先选文件，再进部件选择弹窗。 */
  const [exrPath, setExrPath] = useState<string | null>(null);

  /** Droplet / 脚本事件管理器两个弹窗共用一个状态。 */
  const [automate, setAutomate] = useState<"droplet" | "events" | null>(null);

  const openExr = useCallback(async () => {
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: "OpenEXR", extensions: ["exr", "exrs"] }],
      });
      if (typeof picked === "string") setExrPath(picked);
    } catch (e) {
      setToast(`选文件失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  /**
   * 文件 > 导入 > WIA 支持：真实的 Windows 图像采集。
   *
   * 先如实检查设备（没有就明说），再由 WIA 弹出系统自带的设备选择与
   * 厂商扫描对话框；扫好的文件落进用户选的文件夹，随后逐张作为文档打开。
   */
  const wiaImport = useCallback(async () => {
    try {
      const count = await invoke<number>("wia_device_count", { all: false });
      if (!count) {
        setToast(
          "本机没有检测到 WIA 扫描仪 / 相机 —— 请先接好设备并装上厂商驱动，再试一次。",
        );
        return;
      }
      const dir = await open({
        directory: true,
        multiple: false,
        title: "选择扫描结果保存的文件夹",
      });
      if (typeof dir !== "string") return;
      setToast("已打开系统扫描对话框，扫好的图会自动进入 Strata…");
      const files = await invoke<string[]>("wia_acquire", {
        folder: dir,
        baseName: `strata-scan-${Date.now()}`,
      });
      if (!files.length) {
        setToast("扫描已取消，没有新文件");
        return;
      }
      for (const f of files) {
        const opened = await openFileToDoc(f);
        onOpenDoc(opened.doc);
      }
      setToast(`已从扫描仪导入 ${files.length} 张图`);
    } catch (e) {
      setToast(`WIA 扫描失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [onOpenDoc]);

  /**
   * 文件 > 导出 > 路径到 Illustrator。
   *
   * Strata 没有矢量路径对象（如实声明过），所以这里导出的是活动图层
   * Alpha 剪影描出来的 SVG 轮廓 —— Illustrator 可以直接打开再加工。
   * Adobe 私有的 .ai 格式写不了，界面上不冒充。
   */
  const exportPathsToIllustrator = useCallback(async () => {
    if (!doc) return;
    const layer = doc.layers.find((l) => l.id === doc.activeLayerId) ?? doc.layers[0];
    if (!layer) {
      setToast("这份文档没有可描的图层");
      return;
    }
    try {
      const ctx = mustCtx(layer.surface);
      const img = ctx.getImageData(0, 0, layer.surface.width, layer.surface.height);
      const loops = traceAlphaLoops(img.data, img.width, img.height);
      if (loops.length === 0) {
        setToast("这个图层没有不透明像素，描不出轮廓");
        return;
      }
      const target = await save({
        defaultPath: `${layer.name}.svg`,
        filters: [{ name: "SVG 轮廓（Illustrator 可打开）", extensions: ["svg"] }],
      });
      if (typeof target !== "string") return;
      const svg = loopsToSvg(loops, img.width, img.height);
      await writeFileBytes(target, new TextEncoder().encode(svg));
      setToast(
        `已导出 ${loops.length} 条轮廓为 SVG（Illustrator 可直接打开；.ai 是 Adobe 私有格式，Strata 不冒充）`,
      );
    } catch (e) {
      setToast(`导出路径失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [doc]);

  const renderVideoGif = useCallback(async () => {
    if (!renderVideo || !doc) return;
    const idx = doc.layers.findIndex((l) => isVideoLayer(l));
    const vid = doc.layers[idx];
    if (!vid || !isVideoLayer(vid)) {
      setToast("这份文档没有视频图层 —— 先用「图层 > 视频图层」建一层，或导入视频帧");
      setRenderVideo(null);
      return;
    }
    try {
      const scale = renderVideo.scale;
      const cap = renderVideo.maxSide;
      const k = Math.min(scale, cap / Math.max(doc.width, doc.height), 1);
      const w = Math.max(1, Math.round(doc.width * k));
      const h = Math.max(1, Math.round(doc.height * k));
      const frames = vid.video.frames.map((fr, fi) => {
        const frameSrc = vid.video.showAltered ? fr.surface : vid.video.originals[fi];
        const full = createSurface(doc.width, doc.height);
        composeDoc(doc, full, { index: idx, layer: { ...vid, surface: frameSrc } });
        const out = createSurface(w, h);
        const ctx = mustCtx(out);
        ctx.imageSmoothingQuality = "high";
        // GIF 没有半透明，垫白底再合成，避免透明区被量化成脏色
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(full, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        return { data: new Uint8ClampedArray(data), width: w, height: h, delay: fr.hold };
      });
      const bytes = encodeGif(frames);
      const target = await save({
        defaultPath: `${doc.name}.gif`,
        filters: [{ name: "GIF 动图", extensions: ["gif"] }],
      });
      if (typeof target !== "string") return;
      await writeFileBytes(target, bytes);
      setRenderVideo(null);
      setToast(
        `已渲染 ${frames.length} 帧（${w}×${h}，共 ${(bytes.length / 1024).toFixed(0)} KB）`,
      );
    } catch (e) {
      setToast(`渲染视频失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [renderVideo, doc]);

  /** 文件 > 导入 > 视频帧到图层：多张图按顺序成为帧。 */
  const importVideoFrames = useCallback(async () => {
    const picked = await open({
      multiple: true,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked) return;
    const list = (Array.isArray(picked) ? picked : [picked]).slice().sort();
    if (list.length === 0) return;
    let first: HTMLCanvasElement | null = null;
    const frames: HTMLCanvasElement[] = [];
    for (const path of list) {
      try {
        const bytes = await readFileBytes(path);
        const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const c = createSurface(docW, docH);
        mustCtx(c).drawImage(img, 0, 0, docW, docH);
        frames.push(c);
        if (!first) first = c;
      } catch {
        /* 单张失败跳过 */
      }
    }
    if (frames.length === 0) {
      setToast("这些图片都读不出来");
      return;
    }
    const layer = makeVideoLayer(docW, docH, "视频帧", first ?? undefined, undefined, 24);
    if (layer.video) {
      layer.video.frames = frames.map((f) => ({ surface: f, hold: 1 / 24 }));
      layer.video.originals = frames.map((f) => cloneSurface(f));
      layer.surface = cloneSurface(frames[0]);
    }
    onCommit(insertAboveActive(doc, layer), "导入视频帧到图层");
    setToast(`已导入 ${frames.length} 帧`);
  }, [doc, docW, docH, onCommit]);

  /** 文件 > 脚本 > 图像处理器：批量缩放 + 转格式。 */
  const imageProcessor = useCallback(async () => {
    const picked = await open({
      multiple: true,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    if (list.length === 0) return;
    const raw = window.prompt("最长边缩放到多少像素？（留空 = 不缩放）", "1600");
    if (raw === null) return;
    const maxSide = raw.trim() ? Math.max(1, Number.parseInt(raw, 10) || 0) : 0;
    const fmt = window.prompt("输出格式：png / jpg", "jpg");
    if (fmt === null) return;
    const format = fmt.trim().toLowerCase() === "png" ? "png" : "jpg";
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    let n = 0;
    for (const path of list) {
      try {
        const bytes = await readFileBytes(path);
        const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(img.width, img.height)) : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = createSurface(w, h);
        const ctx = mustCtx(c);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, w, h);
        const name = path.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
        const out = format === "png" ? await encodePng(c) : await canvasJpeg(c, 0.9);
        await writeFileBytes(`${dir}/${name}.${format}`, out);
        n += 1;
      } catch {
        /* 单张失败跳过 */
      }
    }
    setToast(n > 0 ? `已处理 ${n} 张，输出到所选文件夹` : "没有处理成功的文件");
  }, [canvasJpeg]);


  /* ---------------------------------------------------------- 文件批处理 */

  /** 置入图像：内嵌或链接（链接会记下路径，可用「更新」重读）。 */
  const placeImage = useCallback(
    async (linked: boolean) => {
      const picked = await open({
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      try {
        const bytes = await readFileBytes(picked);
        const mime = /\.jpe?g$/i.test(picked) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const name = picked.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
        const layer = placeAsSmart(doc, img, name, linked ? picked : undefined);
        onCommit(insertAboveActive(doc, layer), linked ? "置入链接的智能对象" : "置入嵌入的智能对象");
        setToast(linked ? `已链接置入：${name}` : `已嵌入置入：${name}`);
      } catch {
        setToast("这张图读不出来");
      }
    },
    [doc, onCommit],
  );

  /** 把每个图层导出成单独的 PNG，写进用户选的文件夹。 */
  const exportLayersToFiles = useCallback(async () => {
    const dir = await open({ directory: true, multiple: false });
    if (!dir || Array.isArray(dir)) return;
    let n = 0;
    for (const l of doc.layers) {
      if (l.kind !== "pixel") continue;
      const canvas = cropToContent(l.surface);
      const bytes = await encodePng(canvas);
      const safe = l.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || `layer-${n + 1}`;
      await writeFileBytes(`${dir}/${safe}.png`, bytes);
      n += 1;
    }
    setToast(n > 0 ? `已导出 ${n} 个图层到所选文件夹` : "没有可导出的像素层");
  }, [doc]);

  /* ------------------------------------------------------- 视频（帧序列） */

  /** 载入一张磁盘图片，按文档尺寸缩放后返回画布。 */
  const loadImageCanvas = useCallback(
    async (path: string): Promise<HTMLCanvasElement | null> => {
      try {
        const bytes = await readFileBytes(path);
        const mime = /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
        const img = await decodeImage(bytes, mime);
        const surface = createSurface(doc.width, doc.height);
        mustCtx(surface).drawImage(img, 0, 0, doc.width, doc.height);
        return surface;
      } catch {
        setToast("这张图读不出来");
        return null;
      }
    },
    [doc.width, doc.height],
  );

  /** 新建视频层（可选：从一张图片开始）。 */
  const newVideoLayer = useCallback(
    async (fromFile: boolean) => {
      let path: string | undefined;
      let first: HTMLCanvasElement | undefined;
      if (fromFile) {
        const picked = await open({
          multiple: false,
          filters: [
            { name: "视频 / 图片", extensions: ["mp4", "mov", "webm", "png", "jpg", "jpeg", "webp"] },
          ],
        });
        if (!picked || Array.isArray(picked)) return;
        if (/\.(mp4|mov|webm)$/i.test(picked)) {
          try {
            setToast("正在解码视频并抽取关键帧…");
            const bytes = await readFileBytes(picked);
            const mime = /\.webm$/i.test(picked) ? "video/webm" : "video/mp4";
            const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
            const video = document.createElement("video");
            video.muted = true;
            video.src = url;
            await new Promise<void>((res, rej) => {
              video.onloadedmetadata = () => res();
              video.onerror = () => rej(new Error("这个视频编码 WebView 解不了"));
            });
            const count = 24;
            const frames: HTMLCanvasElement[] = [];
            for (let i = 0; i < count; i += 1) {
              video.currentTime = Math.min(video.duration - 0.001, (video.duration * i) / count);
              await new Promise<void>((res) => {
                video.onseeked = () => res();
              });
              const c = createSurface(docW, docH);
              const k = Math.min(docW / video.videoWidth, docH / video.videoHeight);
              const w = video.videoWidth * k;
              const h = video.videoHeight * k;
              mustCtx(c).drawImage(video, (docW - w) / 2, (docH - h) / 2, w, h);
              frames.push(c);
            }
            URL.revokeObjectURL(url);
            const layer = makeVideoLayer(docW, docH, "视频图层", frames[0], picked, count / Math.max(1, video.duration));
            if (isVideoLayer(layer)) {
              layer.video.frames = frames.map((f) => ({ surface: cloneSurface(f), hold: video.duration / count }));
              layer.video.originals = frames.map((f) => cloneSurface(f));
              layer.video.index = 0;
            }
            onCommit(insertAboveActive(doc, layer), "导入视频");
            setToast(`已导入视频 · ${count} 帧（${video.duration.toFixed(1)} 秒）`);
            return;
          } catch (e) {
            setError(`视频导入失败：${e instanceof Error ? e.message : String(e)}`);
            return;
          }
        }
        const canvas = await loadImageCanvas(picked);
        if (!canvas) return;
        path = picked;
        first = canvas;
      }
      const name = fromFile ? "视频图层" : "空白视频图层";
      const layer = makeVideoLayer(doc.width, doc.height, name, first, path);
      onCommit(insertAboveActive(doc, layer), "新建视频图层");
      setToast("视频图层按「帧序列」工作：一帧就是一张画面，可用菜单增删帧");
    },
    [doc, loadImageCanvas, onCommit],
  );

  /* -------------------------------------------------------- 智能对象 IO */

  /** 取当前活动的智能对象图层；不是智能对象时给提示并返回 null。 */
  const smartLayer = useCallback(() => {
    const l = activeLayer(doc);
    if (!l || !l.smart) {
      setToast("当前图层不是智能对象");
      return null;
    }
    return l;
  }, [doc]);

  /** 把智能对象里存的内嵌 PNG 导出成文件。 */
  const exportSmartContents = useCallback(async () => {
    const l = smartLayer();
    if (!l?.smart) return;
    const target = await save({
      defaultPath: `${l.name}.png`,
      filters: [{ name: "PNG", extensions: ["png"] }],
    });
    if (!target) return;
    const b64 = l.smart.split(",")[1] ?? "";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    await writeFileBytes(target, bytes);
    setToast("智能对象内容已导出");
  }, [smartLayer]);

  /**
   * 「转换为链接型智能对象」不是「重新链接文件」：
   * 前者把当前内嵌内容真的落到磁盘、再记下路径；后者是换一个已有文件。
   * 以前两个菜单共用一个换文件入口，属于假区分。
   */
  const convertSmartToLinked = useCallback(async () => {
    const l = smartLayer();
    if (!l?.smart) return;
    if (l.smartPath) {
      setToast(`已经是链接型智能对象：${l.smartPath}`);
      return;
    }
    const target = await save({
      title: "将智能对象内容存为链接文件",
      defaultPath: `${l.name}.png`,
      filters: [{ name: "PNG", extensions: ["png"] }],
    });
    if (typeof target !== "string") return;
    const b64 = l.smart.split(",")[1] ?? "";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    await writeFileBytes(target, bytes);
    onCommit(
      updateLayer(doc, l.id, { smartPath: target }),
      "转换为链接型智能对象",
    );
    setToast("已存为外部文件并转换为链接型智能对象");
  }, [doc, onCommit, smartLayer]);

  /**
   * 用一张磁盘图片替换智能对象内容。
   * 传 relink=true 时同时把路径记下来（变成链接型智能对象）。
   */
  const replaceSmartContents = useCallback(
    async (relink: boolean) => {
      const l = smartLayer();
      if (!l) return;
      const picked = await open({
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const bytes = await readFileBytes(picked);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      const mime = /\.jpe?g$/i.test(picked) ? "image/jpeg" : "image/png";
      const dataUrl = `data:${mime};base64,${btoa(bin)}`;
      const img = await decodeImage(bytes, mime);
      const surface = createSurface(doc.width, doc.height);
      mustCtx(surface).drawImage(img, 0, 0, doc.width, doc.height);
      // 同源的所有实例一起更新（PS 智能对象语义）；没有实例 id 的老图层补齐后再广播。
      const instId = l.smartInstanceId ?? newSmartInstanceId();
      let next = updateSmartSource(doc, instId, surface, dataUrl);
      if (relink) {
        next = {
          ...next,
          layers: next.layers.map((x) =>
            x.smartInstanceId === instId ? { ...x, smartPath: picked } : x,
          ),
          dirty: true,
        };
      }
      if (!l.smartInstanceId) {
        next = {
          ...next,
          layers: next.layers.map((x) =>
            x.id === l.id ? { ...x, smartInstanceId: instId } : x,
          ),
          dirty: true,
        };
      }
      onCommit(next, relink ? "链接到文件" : "替换智能对象内容");
      setToast(relink ? "已链接到所选文件" : "智能对象内容已替换");
    },
    [doc, onCommit, smartLayer],
  );

  /** 从链接路径重新读取内容（更新修改过的内容）。 */
  const refreshLinked = useCallback(
    async (all: boolean) => {
      const targets = all
        ? doc.layers.filter((l) => l.smart && l.smartPath)
        : [activeLayer(doc)].filter((l): l is NonNullable<typeof l> => Boolean(l?.smart && l.smartPath));
      if (targets.length === 0) {
        setToast(all ? "文档里没有链接型智能对象" : "当前图层不是链接型智能对象");
        return;
      }
      let next = doc;
      let n = 0;
      for (const l of targets) {
        if (!l.smartPath) continue;
        try {
          const bytes = await readFileBytes(l.smartPath);
          let bin = "";
          for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
          const mime = /\.jpe?g$/i.test(l.smartPath) ? "image/jpeg" : "image/png";
          const dataUrl = `data:${mime};base64,${btoa(bin)}`;
          const img = await decodeImage(bytes, mime);
          const surface = createSurface(doc.width, doc.height);
          mustCtx(surface).drawImage(img, 0, 0, doc.width, doc.height);
          next = updateLayer(next, l.id, { smart: dataUrl, surface });
          n += 1;
        } catch {
          /* 单个文件读不到就跳过 */
        }
      }
      if (n === 0) {
        setToast("链接的文件都读不到");
        return;
      }
      onCommit(next, all ? "更新所有智能对象" : "更新智能对象内容");
      setToast(`已从磁盘更新 ${n} 个智能对象`);
    },
    [doc, onCommit],
  );

  /** 预设导出：把画笔默认参数与自定义画笔写成一份 JSON。 */
  const exportPresets = useCallback(async () => {
    const target = await save({
      defaultPath: "strata-presets.json",
      filters: [{ name: "Strata 预设", extensions: ["json"] }],
    });
    if (!target) return;
    const data = {
      version: 1,
      brushDefaults: prefs.brushDefaults,
      customBrushes: prefs.customBrushes,
    };
    await writeFileBytes(target, new TextEncoder().encode(JSON.stringify(data, null, 2)));
    setToast("预设已导出");
  }, [prefs.brushDefaults, prefs.customBrushes]);

  /** 预设导入：读 JSON，把里面的自定义画笔逐条并入（同名覆盖）。 */
  const importPresets = useCallback(async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "Strata 预设", extensions: ["json"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    try {
      const bytes = await readFileBytes(picked);
      const raw = JSON.parse(new TextDecoder().decode(bytes)) as {
        customBrushes?: { name?: string }[];
        brushDefaults?: Record<string, unknown>;
      };
      const list = Array.isArray(raw.customBrushes) ? raw.customBrushes : [];
      let n = 0;
      for (const item of list) {
        if (!item || typeof item.name !== "string") continue;
        addCustomBrush(item.name, normalizeBrush(item as never));
        n += 1;
      }
      if (raw.brushDefaults) setPrefs({ brushDefaults: normalizeBrush(raw.brushDefaults as never) });
      setToast(n > 0 ? `已导入 ${n} 支画笔预设` : "文件里没有可用的画笔预设");
    } catch {
      setToast("预设文件读不出来");
    }
  }, []);

  /** 迁移预设：把内置的几支常用画笔补进自定义画笔列表。 */
  const migratePresets = useCallback(() => {
    const base = prefs.brushDefaults;
    const builtins: { name: string; patch: Partial<BrushPrefs> }[] = [
      { name: "圆头软笔", patch: { tip: "round", hardness: 45, spacing: 6, flow: 100 } },
      { name: "硬边铅笔", patch: { tip: "pencil", hardness: 95, spacing: 4, flow: 85 } },
      { name: "粉笔", patch: { tip: "chalk", hardness: 70, texture: "paper", textureDepth: 45, spacing: 10 } },
      { name: "喷枪", patch: { tip: "spray", hardness: 20, flow: 35, spacing: 4 } },
    ];
    for (const b of builtins) addCustomBrush(b.name, { ...base, ...b.patch });
    setToast(`已导入 ${builtins.length} 支内置画笔预设`);
  }, [prefs.brushDefaults]);

  const doFeather = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    if (selRadius <= 0) {
      setError(zh.selection.radiusZero);
      return;
    }
    onCommit(
      setSelection(doc, featherSelection(doc.selection, selRadius)),
      zh.selection.feathered,
    );
  }, [doc, hasSelection, onCommit, selRadius]);

  const doExpand = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    if (selRadius <= 0) {
      setError(zh.selection.radiusZero);
      return;
    }
    onCommit(setSelection(doc, expandSelection(doc.selection, selRadius)), zh.selection.expanded);
  }, [doc, hasSelection, onCommit, selRadius]);

  const doContract = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    if (selRadius <= 0) {
      setError(zh.selection.radiusZero);
      return;
    }
    const next = contractSelection(doc.selection, selRadius);
    if (isSelectionEmpty(next)) {
      setError(zh.selection.radiusTooBig);
      return;
    }
    onCommit(setSelection(doc, next), zh.selection.contracted);
  }, [doc, hasSelection, onCommit, selRadius]);

  /** 边界：只留选区边缘一圈，宽度沿用「羽化」半径（PS 的选择 > 修改 > 边界）。 */
  const doBorder = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    if (selRadius <= 0) {
      setError(zh.selection.radiusZero);
      return;
    }
    onCommit(setSelection(doc, borderSelection(doc.selection, selRadius)), zh.selection.bordered);
  }, [doc, hasSelection, onCommit, selRadius]);

  /** 平滑：把选区边缘的毛刺磨圆，半径沿用「羽化」的设置。 */
  const doSmooth = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    if (selRadius <= 0) {
      setError(zh.selection.radiusZero);
      return;
    }
    const next = smoothSelection(doc.selection, selRadius);
    if (isSelectionEmpty(next)) {
      setError(zh.selection.radiusTooBig);
      return;
    }
    onCommit(setSelection(doc, next), zh.selection.smoothed);
  }, [doc, hasSelection, onCommit, selRadius]);

  /**
   * 选取相似：以当前选区包围盒的中心为样本色，按魔棒容差在全图找同色像素
   * （contiguous = false，不要求与样本点相连）。没有样本点可用时不可用。
   */
  const doSimilar = useCallback(() => {
    if (!doc.selection || !hasSelection) return;
    const act = activeLayer(doc);
    const box = selectionBounds(doc.selection);
    if (!act || act.kind !== "pixel" || !box) {
      setError(zh.selection.noPixelLayer);
      return;
    }
    const seed = {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
    };
    const next = wandMask(act.surface, seed, tolerance, false);
    if (isSelectionEmpty(next)) {
      setError(zh.selection.similarEmpty);
      return;
    }
    onCommit(setSelection(doc, next), zh.selection.similar);
  }, [doc, hasSelection, onCommit, tolerance]);

  /** 编辑 > 描边：确认对话框后沿选区边界刷一圈实色。 */
  const submitStroke = useCallback(() => {
    if (!strokeDialog) return;
    const width = Math.round(Number(strokeDialog.width));
    if (!Number.isFinite(width) || width <= 0) {
      setError(zh.dialog.strokeInvalid);
      return;
    }
    const parsed = fillStrokeOpacity(strokeDialog.opacity);
    const next = strokeSelection(doc, {
      color: strokeDialog.color,
      width,
      position: strokeDialog.position,
      opacity: parsed.value,
    });
    if (parsed.clamped) setError(zh.dialog.fillOpacityClamped.replace("{n}", String(parsed.value)));
    if (next === doc) {
      setError(zh.selection.noPixelLayer);
      return;
    }
    onCommit(next, zh.dialog.strokeDone);
    setStrokeDialog(null);
  }, [doc, onCommit, strokeDialog]);

  /** 图层 > 重命名图层：确认后改名字，空名字保持原样。 */
  const submitRename = useCallback(() => {
    if (!renameDialog) return;
    const name = renameDialog.name.trim();
    if (name) onCommit(renameLayer(doc, renameDialog.id, name), zh.menu.renameDone);
    setRenameDialog(null);
  }, [doc, onCommit, renameDialog]);

  /** 在选区内填色；没有像素图层时只提示、不改文档。 */
  const doFill = useCallback(
    (color: string, rawOpacity: number | string = 100, options?: FillOptions) => {
      const parsed = fillStrokeOpacity(rawOpacity);
      if (parsed.clamped) setError(zh.dialog.fillOpacityClamped.replace("{n}", String(parsed.value)));
      const next = fillSelection(doc, color, parsed.value, options);
      if (next === doc) {
        setError(zh.selection.noPixelLayer);
        return;
      }
      onCommit(next, zh.selection.filled);
    },
    [doc, onCommit],
  );

  /**
   * 钢笔「描边路径」：按当前前景色与画笔大小把路径烙到活动像素层。
   * 选区 / Alpha Lock 仍走 paintingMask，绝不绕开这一唯一入口。
   */
  const strokePenPath = useCallback(() => {
    const pts = penPathRef.current;
    if (pts.length < 2) {
      setToast(zh.options.penPathHint);
      return;
    }
    const act = activeLayer(doc);
    if (!act || act.kind !== "pixel") {
      setError(zh.selection.noPixelLayer);
      return;
    }
    const tmp = createSurface(doc.width, doc.height);
    drawPenStroke(tmp, pts, {
      color: fg,
      size: brush.size,
      flow: brush.flow,
      simulatePressure: penSimulatePressure,
    });
    const mask = paintingMask(doc, act);
    if (mask) {
      const tctx = mustCtx(tmp);
      tctx.save();
      tctx.globalCompositeOperation = "destination-in";
      tctx.drawImage(mask, 0, 0);
      tctx.restore();
    }
    const next = cloneSurface(act.surface);
    mustCtx(next).drawImage(tmp, 0, 0);
    penPathRef.current = [];
    penPathCursorRef.current = null;
    scheduleRender();
    onCommit(
      { ...replaceLayerSurface(doc, act.id, next), dirty: true },
      zh.dialog.strokePath,
    );
  }, [
    doc,
    fg,
    brush.size,
    brush.flow,
    penSimulatePressure,
    paintingMask,
    scheduleRender,
    onCommit,
  ]);

  /** 编辑 > 填充：确认对话框后落库；快捷键仍按 PS 习惯直接用前景 / 背景色满不透明填充。 */
  const submitFill = useCallback(() => {
    if (!fillDialog) return;
    const color =
      fillDialog.content === "background"
        ? bg
        : fillDialog.content === "white"
          ? "#ffffff"
          : fillDialog.content === "black"
            ? "#000000"
            : fillDialog.content === "gray"
              ? "#808080"
              : fillDialog.color;
    doFill(color, fillDialog.opacity, {
      pattern: fillDialog.content === "pattern" ? patternTileFor(fillDialog.patternId) : null,
      // 历史记录填充：取样上一步快照里同名层的像素（与历史画笔同一数据源）
      source:
        fillDialog.content === "history"
          ? onPeekHistory(historyIndex - 1)?.layers.find(
              (l) =>
                l.id === (activeLayer(doc)?.id ?? "") ||
                l.name === (activeLayer(doc)?.name ?? ""),
            )?.surface ?? null
          : null,
      blend: fillDialog.blend,
      preserveTransparency: fillDialog.preserveTransparency,
    });
    setFillDialog(null);
  }, [bg, doFill, fillDialog, doc, onPeekHistory, historyIndex]);

  /**
   * 删除像素：有选区删选区，没选区清整层（对齐 PS —— 空选区时 Ctrl+X / Delete
   * 作用对象就是整个图层）。以前这里只认选区，于是没选区时「剪切 / 清除」
   * 两个菜单项一直是灰的，用户看着像功能没做。
   */
  const doDeletePixels = useCallback(() => {
    if (!hasSelection) {
      const act = activeLayer(doc);
      if (!act || act.kind !== "pixel" || act.locked) {
        setError(zh.selection.noPixelLayer);
        return;
      }
      onCommit(
        updateLayer(doc, act.id, { surface: createSurface(doc.width, doc.height) }),
        "清除整层",
      );
      return;
    }
    const next = deleteSelection(doc);
    if (next === doc) {
      setError(zh.selection.noPixelLayer);
      return;
    }
    onCommit(next, zh.selection.deleted);
  }, [doc, hasSelection, onCommit]);

  /* 内容识别填充已交给 ContentAwareFillDialog：工作区里可直接刷取样区，落库走引擎薄壳。 */

  /** 图像 > 裁切：按对话框的基准与四边勾选修掉四周（不依赖选区）。 */
  const submitTrim = useCallback(
    (basedOn: TrimBasedOn, edges: TrimEdges) => {
      const next = trimDocumentEdges(doc, basedOn, edges);
      setTrimOpen(false);
      if (!next) {
        setToast(zh.dialog.trimNothing);
        return;
      }
      onCommit(next, zh.selection.trimmed);
    },
    [doc, onCommit],
  );

  /** 文件 > 自动 > 条件模式更改：命中源模式才真转换，否则明确告诉用户没转。 */
  const submitConditionalMode = useCallback(
    (sources: ColorModeId[], target: ColorModeId, opts: ColorModeOptions) => {
      const { doc: next, result } = applyConditionalMode(doc, sources, target, opts);
      setConditionalModeOpen(false);
      if (result === "convert") {
        onCommit(next, zh.dialog.conditionalModeTitle);
        setToast(`${zh.dialog.cmConverted} ${target}`);
        return;
      }
      setToast(result === "same" ? zh.dialog.cmSame : zh.dialog.cmUnmatched);
    },
    [doc, onCommit],
  );

  /** 文件 > 自动 > 适配图像：宽/高都是上限，等比取较小比例，不放大。 */
  const submitFitImage = useCallback(
    (maxWidth: number, maxHeight: number) => {
      const next = fitImageToBounds(doc, maxWidth, maxHeight);
      setFitImageOpen(false);
      if (next === doc) {
        setToast(zh.dialog.fitImageNothing);
        return;
      }
      onCommit(next, zh.dialog.fitImageTitle);
      setToast(`${zh.dialog.fitImageDone} ${next.width}×${next.height}`);
    },
    [doc, onCommit],
  );

  /* ---------------------------------------------------- 剪切 / 复制 / 粘贴 */

  /** 剪切：先拷进剪贴板，再抹掉选区内的像素。 */
  /** 剪切：无选区时把整层剪进剪贴板（PS 同款行为）。 */
  const doCut = useCallback(() => {
    if (!hasSelection) {
      const act = activeLayer(doc);
      if (!act || act.kind !== "pixel" || act.locked) {
        setError(zh.selection.noPixelLayer);
        return;
      }
      if (!copyToClipboard(doc, false)) {
        setError(zh.selection.noPixelLayer);
        return;
      }
      setClipTick((v) => v + 1);
      onCommit(
        updateLayer(doc, act.id, { surface: createSurface(doc.width, doc.height) }),
        "剪切整层",
      );
      return;
    }
    const next = cutSelection(doc);
    if (next === doc) {
      setError(zh.selection.noPixelLayer);
      return;
    }
    setClipTick((v) => v + 1);
    onCommit(next, zh.hint.cutDone);
  }, [doc, hasSelection, onCommit]);

  /** 复制；merged = true 时连可见图层一起合成（PS 的「复制合并」）。 */
  const doCopy = useCallback(
    (merged: boolean) => {
      if (!copyToClipboard(doc, merged)) {
        setError(zh.selection.noPixelLayer);
        return;
      }
      setClipTick((v) => v + 1);
      const s = clipSize();
      const base = merged ? zh.hint.copied : zh.hint.copiedLayer;
      setToast(s ? `${base}（${s.width} × ${s.height}）` : base);
    },
    [doc],
  );

  /** 粘贴：内容落在新图层上并自动选中它，原位贴合（详见 core/layerOps）。 */
  const doPaste = useCallback(() => {
    if (!canPaste) {
      setError(zh.hint.clipEmpty);
      return;
    }
    onCommit(pasteFromClipboard(doc), zh.hint.pasted);
  }, [canPaste, doc, onCommit]);

      /* -------------------------------------------------- 图像 > 调整（一键） */

      /**
       * 把一条调整当场烙进当前图层的像素。
       *
       * 返回同一引用 = 内核判定「没得改」（没选中图层、图层被锁、或参数恰好中性），
       * 这时给一句提示，别让用户以为点了没反应。
       */
      const doAdjust = useCallback(
        (label: string, state: AdjustState) => {
          const next = applyAdjustToLayer(doc, state);
          if (next === doc) {
            setError(zh.hint.selectLayerFirst);
            return;
          }
          onCommit(next, label);
        },
        [doc, onCommit],
      );

      /**
       * 图像 > 自动色调 / 自动对比度 / 自动颜色。
       *
       * 三者都是「量直方图再拉色阶」，差别只在统计口径（详见 engine/auto.ts）：
       * 自动对比度把三通道合量成一张直方图、共用一组 lo/hi（保住色相）；
       * 自动色调每通道各量各拉（顺带中和偏色）；自动颜色先做克制的灰世界
       * 白平衡再走自动对比度。内核是就地改写像素的，所以先读一份副本交给
       * autoOn，再把结果整层写回 —— 原画布一动不动，撤销才有依据。
       *
       * 图本来就铺满全色域时内核会回一句「没得改」，这时不落历史（免得塞一条
       * 空步骤），只给提示。
       */
      const doAuto = useCallback(
        (kind: "contrast" | "tone" | "color", label: string) => {
          const act = activeLayer(doc);
          if (!act || act.kind !== "pixel" || act.locked) {
            setError(zh.selection.noPixelLayer);
            return;
          }
          const out = readPixels(act.surface);
          const { raster, report } = autoOn(asRaster(out), kind);
          if (!report.changed) {
            setToast(zh.hint.autoBalanced);
            return;
          }
          out.data.set(raster.data);
          const next = cloneSurface(act.surface);
          writePixels(next, out);
          const layers = doc.layers.map((l) => (l.id === act.id ? { ...l, surface: next } : l));
          onCommit({ ...doc, layers, dirty: true }, label);
        },
        [doc, onCommit],
      );

  /* ------------------------------------------------------------ 菜单与面板 */

  const at = doc.layers.findIndex((l) => l.id === doc.activeLayerId);

  /**
   * 向下合并的可用态。
   *
   * 判据与 layerOps.mergeDown 的守卫一一对应：底下得有东西、自己不是组、下层得
   * 是像素层、还得是同层级（不能把组里的层并到组外去）。用数组下标判断会漏掉
   * 「组内最底层」这种情形。
   */
  const mergeOk =
    at > 0 &&
    doc.layers[at].kind !== "group" &&
    doc.layers[at - 1].kind === "pixel" &&
    (doc.layers[at].parent ?? null) === (doc.layers[at - 1].parent ?? null);

  /** 能不能做「图层级」的变换：得选中一个没被锁的像素层。 */
  const canTransform = at >= 0 && doc.layers[at].kind === "pixel" && !doc.layers[at].locked;

  /** 把当前图层一路移到最顶 / 最底（对应「图层 > 排列」的置为顶层 / 置为底层）。 */
  const moveLayerToEdge = useCallback(
    (dir: 1 | -1) => {
      let next = doc;
      while (canShiftLayer(next, dir)) next = moveLayer(next, dir);
      if (next !== doc) onCommit(next, dir === 1 ? "置为顶层" : "置为底层");
    },
    [doc, onCommit],
  );

  /** 「窗口 > 面板」开关：右侧坞由菜单直接控制。 */
  const toggleDock = useCallback((id: DockGroupId) => {
    if (prefs.workspaceLocked) {
      setToast("工作区已锁定（窗口 > 工作区 > 锁定工作区 可解锁）");
      return;
    }
    setDockOpen((v) => ({ ...v, [id]: !v[id] }));
  }, []);

  /* ---------------------------------------------- 右键菜单（对照 PhotoCraft） */

  /**
   * 命令解析器转发：真正的 resolve 在下方 menuGroups 的 useMemo 里定义，
   * 这里用 ref 转发，让右键菜单与顶部菜单共用同一份命令表。
   */
  const resolveRef = useRef<
    ((id: string) => { run?: () => void; hint?: string; checked?: boolean } | undefined) | null
  >(null);

  /** 最近一次的非空选区：Reselect（重新选择）的依据。 */
  const lastSelectionRef = useRef<SelectionMask | null>(null);
  useEffect(() => {
    if (doc.selection) lastSelectionRef.current = doc.selection;
  }, [doc.selection]);

  /** 「铺满屏幕」：缩放到画布恰好盖住视口（允许超出，与「适合屏幕」相对）。 */
  const fillScreen = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !docW || !docH) return;
    const k = Math.max(vp.clientWidth / docW, vp.clientHeight / docH);
    zoom(k);
  }, [docW, docH, zoom]);

  /** 快速导出单个图层为 PNG（Quick Export As PNG）：只画该层自己的像素。 */
  /**
   * 导出单个像素层。
   *
   * `quick` 直接 PNG；带 format/quality 的是「图层 > 导出为」，
   * 以前它和快速导出共用一个 PNG 直出函数，格式根本没法选。
   */
  const doExportLayer = useCallback(
    async (format: ExportFormat, quality: number, layerId?: string) => {
      const cur = layerId
        ? doc.layers.find((l) => l.id === layerId)
        : activeLayer(doc);
      if (!cur || cur.kind !== "pixel") return;
      try {
        const spec = formatSpec(format);
        const target = await save({
          title: format === "png" ? "快速导出为 PNG" : "导出图层为…",
          defaultPath: `${cur.name}.${spec.ext}`,
          filters: [{ name: `${spec.label} 图片`, extensions: [spec.ext] }],
        });
        if (typeof target !== "string") return;
        const canvas = createSurface(docW, docH);
        const c = mustCtx(canvas);
        c.globalAlpha = cur.opacity / 100;
        c.drawImage(cur.surface, 0, 0);
        c.globalAlpha = 1;
        await writeFileBytes(target, await encodeCanvas(canvas, format, quality));
        setToast(`${zh.editor.exported} · ${spec.label}`);
      } catch (e) {
        setError(`${zh.error.exportFailed}：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [doc, docW, docH],
  );

  const doExportLayerPng = useCallback(() => {
    void doExportLayer("png", 100);
  }, [doExportLayer]);

  /** 行数组 → 菜单条目：resolve 给不出命令的行照常显示但置灰，不做假可用。 */
  const entriesFromRows = useCallback(
    (rows: readonly (readonly [string, string] | null)[]): MenuEntry[] => {
      const entries: MenuEntry[] = [];
      for (const row of rows) {
        if (!row) {
          entries.push({ kind: "sep" });
          continue;
        }
        const [label, id] = row;
        const st = resolveRef.current?.(id);
        entries.push(
          st?.run
            ? { label, id, hint: st.hint, checked: st.checked, onSelect: st.run }
            : { label, id, disabled: true },
        );
      }
      return entries;
    },
    [],
  );

  /** 一行 = 「文案 + 命令 id」；null = 分隔线。 */
  type MenuRow = readonly (readonly [string, string] | null)[];

  /**
   * 画布右键：按当前工具 / 状态分流，分支与 PhotoCraft 的 rows() 一一对应。
   */
  const openCanvasMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setCtxMenu(null);

      // 参考线优先：右击贴到某条未锁定的线身上，弹的是参考线菜单，
      // 而不是当前工具的画布菜单 —— 与 PS 一致。
      if (extras && showGuides) {
        const q = docXY(e.clientX, e.clientY);
        const hitR = 4 / scale;
        let axis: "x" | "y" | null = null;
        let index = -1;
        for (let i = 0; i < guides.x.length; i += 1) {
          if (Math.abs(q.x - guides.x[i]) <= hitR) {
            axis = "x";
            index = i;
            break;
          }
        }
        if (axis === null) {
          for (let i = 0; i < guides.y.length; i += 1) {
            if (Math.abs(q.y - guides.y[i]) <= hitR) {
              axis = "y";
              index = i;
              break;
            }
          }
        }
        if (axis !== null && index >= 0) {
          const ax = axis;
          const idx = index;
          const del = () =>
            setGuides((gv) =>
              ax === "x"
                ? { ...gv, x: gv.x.filter((_, i) => i !== idx) }
                : { ...gv, y: gv.y.filter((_, i) => i !== idx) },
            );
          const entries: MenuEntry[] = [
            { label: zh.guide.delete, id: "guide.delete", disabled: guidesLocked, onSelect: del },
            {
              label: zh.guide.clearAll,
              id: "view.clearGuides",
              disabled: guidesLocked,
              onSelect: () => setGuides({ x: [], y: [] }),
            },
            { kind: "sep" },
            {
              label: guidesLocked ? zh.guide.unlock : zh.guide.lock,
              id: "view.lockGuides",
              checked: guidesLocked,
              onSelect: () => setGuidesLocked((v) => !v),
            },
          ];
          setCtxMenu({ x: e.clientX, y: e.clientY, entries });
          return;
        }
      }

      const rows: MenuRow | null = (() => {
        if (freeActive) {
          return [
            ["自由变换", "edit.freeTransform"],
            ["缩放", "edit.transform.scale"],
            ["旋转", "edit.transform.rotate"],
            ["斜切", "edit.transform.skew"],
            ["扭曲", "edit.transform.distort"],
            ["透视", "edit.transform.perspective"],
            ["变形", "edit.transform.warp"],
            null,
            ["内容识别缩放", "edit.contentAwareScale"],
            ["操控变形", "edit.puppetWarp"],
            null,
            ["旋转 180°", "edit.transform.rotate180"],
            ["顺时针旋转 90°", "edit.transform.rotate90Cw"],
            ["逆时针旋转 90°", "edit.transform.rotate90Ccw"],
            null,
            ["水平翻转", "edit.transform.flipHorizontal"],
            ["垂直翻转", "edit.transform.flipVertical"],
          ] as MenuRow;
        }
        if (tool === "zoom" || tool === "hand") {
          return [
            ["放大", "view.zoomIn"],
            ["缩小", "view.zoomOut"],
            null,
            ["适合屏幕", "view.fitOnScreen"],
            ["铺满屏幕", "view.fillScreen"],
            null,
            ["100%", "view.actualPixels"],
            ["200%", "view.twoHundredPercent"],
          ] as MenuRow;
        }
        if (isSelectionTool(tool)) {
          return hasSelection
            ? ([
                ["取消选择", "select.deselect"],
                ["反选", "select.inverse"],
                ["羽化…", "select.modify.feather"],
                ["选择并遮住…", "select.selectAndMask"],
                null,
                ["存储选区…", "select.saveSelection"],
                null,
                ["通过拷贝的图层", "layer.new.layerViaCopy"],
                ["通过剪切的图层", "layer.new.layerViaCut"],
                ["新建图层…", "layer.new.layer"],
                null,
                ["自由变换", "edit.freeTransform"],
                ["变换选区", "select.transformSelection"],
                ["扭曲", "edit.transform.distort"],
                ["透视", "edit.transform.perspective"],
                null,
                ["删除并填充选区", "edit.clear"],
                ["填充…", "edit.fill"],
                ["内容识别填充…", "edit.contentAwareFill"],
              ] as MenuRow)
            : ([
                ["全选", "select.all"],
                ["重新选择", "select.reselect"],
                null,
                ["色彩范围…", "select.colorRange"],
              ] as MenuRow);
        }
        // 绘画工具在画布上右键也必须弹菜单：以前这里返回 null，
        // 只剩 WebView2 的原生菜单，用户就以为「我们根本没有右键菜单」。
        return [
          ["撤销", "edit.undo"],
          ["重做", "edit.redo"],
          null,
          ["拷贝", "edit.copy"],
          ["剪切", "edit.cut"],
          ["粘贴", "edit.paste"],
          null,
          ["全选", "select.all"],
          ["取消选择", "select.deselect"],
          null,
          ["色阶…", "image.adjustments.levels"],
          ["曲线…", "image.adjustments.curves"],
          ["色相/饱和度…", "image.adjustments.hueSaturation"],
          null,
          ["适合屏幕", "view.fitOnScreen"],
          ["100%", "view.actualPixels"],
        ] as MenuRow;
      })();
      if (!rows) return;
      const entries = entriesFromRows(rows);
      if (penPathRef.current.length >= 2) {
        entries.unshift({
          id: "pen.strokePath",
          label: zh.dialog.strokePath,
          onSelect: strokePenPath,
        });
        entries.push(
          { kind: "sep" },
          {
            id: "pen.deletePath",
            label: zh.dialog.deletePath,
            onSelect: () => {
              penPathRef.current = [];
              penPathCursorRef.current = null;
              scheduleRender();
            },
          },
        );
      }
      setCtxMenu({ x: e.clientX, y: e.clientY, entries });
    },
    [
      tool,
      hasSelection,
      freeActive,
      entriesFromRows,
      docXY,
      scale,
      extras,
      showGuides,
      guides,
      guidesLocked,
      strokePenPath,
      scheduleRender,
    ],
  );

  /**
   * 图层行右键：条目与顺序照抄 PhotoCraft 的 layer_menu_ui.rs（PS 2026 顺序）。
   * 智能对象 / 画板 / 链接 / 栅格化等暂无内核能力的行保留占位并置灰。
   */
  /** 右键菜单当前点名的层 id：resolve 的 layer.adjust.* 条目从这里取目标层。 */
  const ctxLayerIdRef = useRef<string | null>(null);

  const openLayerMenu = useCallback(
    (e: React.MouseEvent, layerId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer) return;
      ctxLayerIdRef.current = layerId;
      const isPixel = layer.kind === "pixel";
      const rows: readonly (readonly [string, string] | null)[] = [
        ["混合选项…", "layer.layerStyle.blendingOptions"],
        // 直接调整此层：剪贴调整层只作用于这一层，活动层保持不动（仅像素层）。
        ...(isPixel
          ? ([
              null,
              ["色阶…", "layer.adjust.levels"],
              ["曲线…", "layer.adjust.curves"],
              ["色相/饱和度…", "layer.adjust.huesat"],
              ["自然饱和度…", "layer.adjust.vibrance"],
              ["亮度/对比度…", "layer.adjust.bc"],
              ["黑白…", "layer.adjust.blackwhite"],
            ] as const)
          : []),
        null,
        ["复制图层…", "layer.duplicate"],
        ["删除图层", "layer.delete"],
        ["从图层建立组…", "layer.groupLayers"],
        null,
        ["快速导出为 PNG", "layer.quickExportAsPng"],
        ["导出为…", "layer.exportAs"],
        null,
        ["转换为智能对象", "layer.smartObject.convert"],
        isPixel || layer.kind === "group" ? null : ["栅格化图层", "layer.rasterize"],
        null,
        layer.mask
          ? [
              layer.maskActive ? "停用图层蒙版" : "启用图层蒙版",
              "layer.layerMask.toggle",
            ]
          : null,
        layer.mask ? ["应用图层蒙版", "layer.layerMask.apply"] : null,
        layer.mask ? ["删除图层蒙版", "layer.layerMask.delete"] : null,
        !layer.mask && isPixel ? ["添加图层蒙版", "layer.layerMask.addReveal"] : null,
        !layer.mask && isPixel && hasSelection
          ? ["添加图层蒙版（显示选区）", "layer.layerMask.addSelection"]
          : null,
        ["创建 / 释放剪贴蒙版", "layer.clipping.toggle"],
        ...(isPixel ? ([["纹理贴合…", "layer.textureFit"]] as const) : []),
        null,
        ["拷贝图层样式", "layer.layerStyle.copy"],
        ["粘贴图层样式", "layer.layerStyle.paste"],
        ["清除图层样式", "layer.layerStyle.clear"],
        null,
        layer.kind === "group" ? ["合并组", "layer.mergeLayers"] : ["向下合并", "layer.mergeLayers"],
        ["合并可见图层", "layer.mergeVisible"],
        ["拼合图像", "layer.flattenImage"],
      ];
      setCtxMenu({ x: e.clientX, y: e.clientY, entries: entriesFromRows(rows) });
    },
    [doc, hasSelection, entriesFromRows],
  );

  /**
   * 蒙版缩略图右键（PhotoCraft 同款）：停用 / 删除 / 应用，
   * 再加「蒙版载入选区」三连（加选 / 减选 / 交选由 selectionMode 承担）。
   */
  const openMaskMenu = useCallback(
    (e: React.MouseEvent, layerId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer?.mask) return;
      const rows: readonly (readonly [string, string] | null)[] = [
        [layer.maskActive ? "停用图层蒙版" : "启用图层蒙版", "layer.layerMask.toggle"],
        ["删除图层蒙版", "layer.layerMask.delete"],
        ["应用图层蒙版", "layer.layerMask.apply"],
        null,
        ["添加蒙版到选区", "layer.layerMask.addToSelection"],
        ["从选区减去蒙版", "layer.layerMask.subtractFromSelection"],
        ["蒙版与选区交叉", "layer.layerMask.intersectSelection"],
        null,
        ["选择并遮住…", "select.selectAndMask"],
      ];
      setCtxMenu({ x: e.clientX, y: e.clientY, entries: entriesFromRows(rows) });
    },
    [doc, entriesFromRows],
  );

  // Reelix 联动探测：装着没开 / 开着（5 秒一探，心跳 10 秒过期）。
  // 必须放在组件顶层 —— 之前误写进 menuGroups 的 useMemo 工厂里，memo 不重算
  // 时这两个 Hook 不会执行，Hook 顺序错乱直接把编辑器渲染崩掉（创建画布白屏）。
  const [reelixState, setReelixState] = useState<ReelixLinkState>("absent");
  useEffect(() => {
    let alive = true;
    const probe = async () => {
      const s = await probeReelix();
      if (alive) setReelixState(s);
    };
    void probe();
    const timer = window.setInterval(() => void probe(), 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  /**
   * 顶部菜单：一级 / 二级 / 三级全量对齐 PhotoCraft 的 770 条目录。
   *
   * 能真实执行的绑定到 Strata 内核；尚未实现的照常显示、置灰禁用 ——
   * 不做「看得见点得动但什么也不发生」的假按钮。
   */
  const menuGroups = useMemo<MenuGroup[]>(() => {
    /**
     * 调整类菜单统一进参数弹窗：实时预览、确定才落库、可取消。
     *
     * 以前这里直接 `addAdjustLayer` —— 新建层会抢走 activeLayerId，调色台随即
     * 退回「新建调色台」引导页，用户看到的就是「历史调色全没了」；而且插进去的
     * 是**中性参数**的层，画面不变、参数还藏在属性面板里，成了「起效了又没起效」。
     * 现在两批菜单（图像 > 调整 / 图层 > 新建调整图层）都只开弹窗，真正的图层
     * 只在用户点「确定」时生成，且不会抢活动层。
     */
    const adjustLayer = (kind: AdjustId): MenuState => ({
      run: () => setAdjustFx(kind),
    });

    /**
     * 图层样式菜单：没有就挂上，并**直接打开图层样式对话框停在那一项**；
     * 已有就打开对话框，不弹一句「已有样式」把入口堵死。
     * 调整层没有自己的像素，不提供样式。
     */
    const layerStyleMenu = (style: StyleId): MenuState | undefined => {
      const layer = doc.layers[at];
      if (!layer || layer.kind === "adjust") return undefined;
      if (hasStyle(layer, style)) {
        return {
          run: () => {
            setStyleSel({ kind: "style", id: style });
            setStyleDialog("blend");
          },
          checked: true,
        };
      }
      return {
        run: () => {
          onCommit(addLayerStyle(doc, style), zh.menu.styleAdded);
          setStyleSel({ kind: "style", id: style });
          setStyleDialog("blend");
        },
      };
    };

    /**
     * 菜单解析器。
     *
     * ⚠️ **这里是渲染期，不是点击期。** 它会在每次文档变化时被调用 656 次
     * （menuGroups 是个依赖 doc 的 useMemo）。因此这里只允许做两件事：
     *   ① 返回 `{ run }`（动作放到点击时执行）；
     *   ② 判断"能不能用"（便宜的字段检查，不能时返回 `{ hint }` 说明原因）。
     *
     * **绝对不要**在这里 setToast / setError / onCommit，也不要跑 readPixels
     * 这类整图扫描 —— 否则用户随便动一下，提示就自己往外冒，菜单还会变卡。
     * 「没有缺失字体」「没找到天空区域」两句话曾经就是从这里冒出来的。
     */
    const resolve: MenuResolver = (id) => {
      switch (id) {
        /* ---------------------------------------------------------- 文件 */
        case "file.new":
          return { run: newCanvas };
        case "file.open":
          return { run: () => void openImage("open") };
        case "file.openAs":
          return { run: () => void openImage("as"), hint: "不按扩展名过滤" };
        case "file.openInCameraRaw":
          return { run: () => setCameraRawOpen(true) };
        case "file.remoteConnections":
          return {
            run: () =>
              setToast("远程连接：本机未连接服务器（WebDAV / FTP 在 首选项 > 增效工具 中配置）"),
          };
        case "file.save":
          return { run: () => void saveProject("save"), hint: "Ctrl+S" };
        case "file.saveAs":
          return { run: () => void saveProject("as"), hint: "Ctrl+Shift+S" };
        case "file.saveACopy":
          return { run: () => void saveProject("copy"), hint: "Ctrl+Alt+S" };
        case "file.close":
          return { run: () => onCloseDoc(doc.id) };
        case "file.closeAll":
          return { run: closeAll };
        case "file.closeOthers":
          return docs.length > 1 ? { run: closeOthers } : undefined;
        case "file.export.quickExportAsPng":
          return { run: () => void quickExportPng(), hint: "跳过格式窗，直接存 PNG" };
        case "file.export.quickExportAsJpg":
          return { run: () => void quickExportJpg() };
        case "file.export.pdfPresentation":
          return { run: () => void exportPresentationPdf() };
        case "file.sendToGroma":
          return { run: () => void sendToGroma() };
        case "file.export.exportAs":
          return { run: () => void exportPng(), hint: "格式 / 质量可调" };
        case "file.export.psd":
          return { run: () => void exportPsd() };
        case "file.exit":
          return { run: onQuit };

        /* ---------------------------------------------------------- 编辑 */
        case "edit.toggleLastState": {
          const last = historyLabels.length - 1;
          if (last < 1) return undefined;
          const target = historyIndex === last ? last - 1 : last;
          return {
            run: () => onHistoryJump(target),
            hint: historyLabels[target],
          };
        }
        case "edit.fade": {
          if (historyIndex <= 0) return { hint: "还没有上一步可以渐隐" };
          return {
            run: () => setFadeDialog("60"),
            hint: historyLabels[historyIndex],
          };
        }
        case "edit.autoAlignLayers": {
          if (!canTransform) return undefined;
          return {
            run: () => {
              const res = autoAlignLayers(doc);
              if (res.shifts.length === 0) {
                setToast("没有需要偏移的图层（或多选里只有一层）");
                return;
              }
              const desc = res.shifts
                .map((s2) => {
                  const l = doc.layers.find((x) => x.id === s2.id);
                  return `${l?.name ?? "图层"} Δ(${s2.dx}, ${s2.dy})`;
                })
                .join("，");
              onCommit(res.doc, "自动对齐图层");
              setToast(`已对齐：${desc}`);
            },
          };
        }
        case "edit.autoAlignLayersFeatures": {
          if (!canTransform) return undefined;
          return {
            run: () => {
              setToast("正在特征配准（角点 + 描述子 + RANSAC），稍候…");
              // 让出主线程让 toast 先渲染，再跑重计算（配准在降采样图上进行）
              setTimeout(() => {
                const res = alignLayersByFeatures(doc);
                if (res.transforms.length === 0) {
                  setToast("特征配准失败：角点或内点不足（两张图差异太大或太平坦）");
                  return;
                }
                const desc = res.transforms
                  .map((t) => {
                    const l = doc.layers.find((x) => x.id === t.id);
                    return `${l?.name ?? "图层"}（内点 ${t.inliers}）`;
                  })
                  .join("，");
                onCommit(res.doc, "自动对齐图层（特征配准）");
                setToast(`已按特征对齐：${desc}`);
              }, 60);
            },
          };
        }
        case "edit.autoBlendLayers":
          return {
            run: () => {
              const next = autoBlendLayers(doc);
              if (next === doc) {
                setToast("至少需要两层可见的像素层");
                return;
              }
              onCommit(next, "自动混合图层");
            },
          };
        case "edit.findAndReplaceText":
          return { run: () => setFindDialog({ find: "", replace: "" }) };
        case "edit.definePattern":
          return {
            run: () => {
              const name = definePattern(doc);
              if (!name) {
                setToast("没有可定义的内容：选中一个有像素的图层，或先框出选区");
                return;
              }
              setToast(`已定义图案「${name}」，可用「图层 > 新建填充图层 > 图案」铺开`);
            },
          };
        case "edit.defineBrushPreset":
          return {
            run: () => {
              // PS 的「定义画笔预设」是把当前选区里的像素当笔尖形状，不是存参数快照。
              // 选区存在时只取选区内的像素；没有选区就取活动图层全部非透明像素。
              const layer = activeLayer(doc);
              if (!layer || layer.kind === "adjust") {
                setToast("先选中一个有像素的图层");
                return;
              }
              const src = readPixels(layer.surface);
              let data: Uint8ClampedArray = src.data;
              if (doc.selection) {
                const sel = readPixels(doc.selection);
                const merged = new Uint8ClampedArray(src.data.length);
                merged.set(src.data);
                for (let i = 3; i < merged.length; i += 4) {
                  merged[i] = Math.round((merged[i] * sel.data[i]) / 255);
                }
                data = merged;
              }
              const bounds = alphaBounds(data, layer.surface.width, layer.surface.height);
              if (!bounds) {
                setToast("选区里没有可定义的像素");
                return;
              }
              const mask = pixelsToTipMask(
                data,
                layer.surface.width,
                layer.surface.height,
                bounds,
              );
              const entry = addCustomBrush(`画笔 ${prefs.customBrushes.length + 1}`, {
                ...brushRef.current,
                tipMask: encodeTipMask(mask),
              });
              setBrush({ tipMask: entry.tipMask });
              setToast(`已把选区定义成笔尖「${entry.name}」，当前画笔已切换`);
            },
          };
        case "edit.presets.exportImportPresets":
          return { run: () => setPresetDialog(true) };
        case "edit.presets.migratePresets":
          return { run: migratePresets };
        case "edit.presets.presetManager":
          return {
            run: () => {
              setBrushPanelOpen(true);
              setToast("预设管理在画笔面板里：可删除或另存自定义画笔");
            },
          };
        case "edit.toolbar":
          return {
            run: () => {
              setPrefsPage("tools");
              setPrefsOpen(true);
            },
          };
        case "edit.colorSettings":
          return { run: () => { setProfilePick(doc.profile ?? "srgb"); setProfileDialog("settings"); } };
        case "edit.assignProfile":
          return { run: () => { setProfilePick(doc.profile ?? "srgb"); setProfileDialog("assign"); } };
        case "edit.convertToProfile":
          return { run: () => { setProfilePick(doc.profile ?? "srgb"); setProfileDialog("convert"); } };
        case "edit.menus":
          return { run: () => setMenusDialog(true) };

        /* ---------------------- 第十三批：Layer 组（排列 / 合并 / 堆栈） */
        case "layer.align.topEdges":
          return { run: () => onCommit(alignLayers(doc, "top" as AlignEdge), "对齐图层") };
        case "layer.align.verticalCenters":
          return { run: () => onCommit(alignLayers(doc, "verticalCenters" as AlignEdge), "对齐图层") };
        case "layer.align.bottomEdges":
          return { run: () => onCommit(alignLayers(doc, "bottom" as AlignEdge), "对齐图层") };
        case "layer.align.leftEdges":
          return { run: () => onCommit(alignLayers(doc, "left" as AlignEdge), "对齐图层") };
        case "layer.align.horizontalCenters":
          return { run: () => onCommit(alignLayers(doc, "horizontalCenters" as AlignEdge), "对齐图层") };
        case "layer.align.rightEdges":
          return { run: () => onCommit(alignLayers(doc, "right" as AlignEdge), "对齐图层") };
        case "layer.distribute.topEdges":
          return { run: () => onCommit(distributeLayers(doc, "topEdges" as DistributeEdge), "分布图层") };
        case "layer.distribute.verticalCenters":
          return { run: () => onCommit(distributeLayers(doc, "verticalCenters" as DistributeEdge), "分布图层") };
        case "layer.distribute.bottomEdges":
          return { run: () => onCommit(distributeLayers(doc, "bottomEdges" as DistributeEdge), "分布图层") };
        case "layer.distribute.leftEdges":
          return { run: () => onCommit(distributeLayers(doc, "leftEdges" as DistributeEdge), "分布图层") };
        case "layer.distribute.horizontalCenters":
          return { run: () => onCommit(distributeLayers(doc, "horizontalCenters" as DistributeEdge), "分布图层") };
        case "layer.distribute.rightEdges":
          return { run: () => onCommit(distributeLayers(doc, "rightEdges" as DistributeEdge), "分布图层") };
        case "layer.distribute.horizontally":
          return { run: () => onCommit(distributeLayers(doc, "horizontally" as DistributeEdge), "分布图层") };
        case "layer.distribute.vertically":
          return { run: () => onCommit(distributeLayers(doc, "vertically" as DistributeEdge), "分布图层") };
        case "layer.combineShapes.unite":
          return { run: () => onCommit(combineShapes(doc, "unite" as CombineOp), "合并形状") };
        case "layer.combineShapes.subtractFrontShape":
          return { run: () => onCommit(combineShapes(doc, "subtract" as CombineOp), "减去顶层形状") };
        case "layer.combineShapes.intersectShapeAreas":
          return { run: () => onCommit(combineShapes(doc, "intersect" as CombineOp), "与形状区域相交") };
        case "layer.combineShapes.excludeOverlappingShapes":
          return { run: () => onCommit(combineShapes(doc, "exclude" as CombineOp), "排除重叠形状") };
        case "layer.combineShapes.mergeShapeComponents":
          return { run: () => onCommit(combineShapes(doc, "unite"), "合并形状组件") };
        case "layer.smartObjects.stackMode.entropy":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "entropy" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：熵");
            },
          };
        case "layer.smartObjects.stackMode.kurtosis":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "kurtosis" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：峰度");
            },
          };
        case "layer.smartObjects.stackMode.maximum":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "maximum" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：最大值");
            },
          };
        case "layer.smartObjects.stackMode.mean":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "mean" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：平均值");
            },
          };
        case "layer.smartObjects.stackMode.median":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "median" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：中间值");
            },
          };
        case "layer.smartObjects.stackMode.minimum":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "minimum" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：最小值");
            },
          };
        case "layer.smartObjects.stackMode.range":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "range" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：范围");
            },
          };
        case "layer.smartObjects.stackMode.skewness":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "skewness" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：偏度");
            },
          };
        case "layer.smartObjects.stackMode.standardDeviation":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "standardDeviation" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：标准偏差");
            },
          };
        case "layer.smartObjects.stackMode.summation":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "summation" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：总和");
            },
          };
        case "layer.smartObjects.stackMode.variance":
          return {
            run: () => {
              const next = applyStackModeToDoc(doc, "variance" as StackMode, applyStackMode);
              if (next === doc) {
                setToast("堆栈模式至少需要两层可见像素层（或先多选图层）");
                return;
              }
              onCommit(next, "堆栈模式：方差");
            },
          };

        /* ---------- 第十四批：栅格化 / 蒙版 / 链接 / 内容选项 ---------- */
        case "layer.rasterize.type":
          return {
            run: () => {
              const t = activeTextLayer(doc);
              if (!t) { setToast("当前图层不是文本层"); return; }
              onCommit(rasterizeTextLayer(doc, t.id), "栅格化文字");
            },
          };
        case "layer.rasterize.layerStyle":
          return {
            run: () => {
              const next = bakeStyledLayer(doc);
              if (next === doc) { setToast("当前图层没有图层样式"); return; }
              onCommit(next, "栅格化图层样式");
            },
          };
        case "layer.rasterize.layer":
          return {
            run: () => {
              let next = bakeStyledLayer(doc);
              const t = activeTextLayer(next);
              if (t) next = rasterizeTextLayer(next, t.id);
              const cur0 = activeLayer(next);
              if (cur0 && cur0.mask) next = applyMask(next);
              if (next === doc) { setToast("这一层已经没有可栅格化的内容"); return; }
              onCommit(next, "栅格化图层");
            },
          };
        case "layer.rasterize.allLayers":
          return { run: () => onCommit(flattenImage(doc), "栅格化所有图层") };
        case "layer.rasterize.shape":
          return { run: () => setToast("Strata 的形状本来就画在像素层上，已经是栅格状态") };
        case "layer.rasterize.fillContent":
          return { run: () => setToast("填充图层本身就是像素，没有需要栅格化的内容") };
        case "layer.rasterize.video":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              // 与「视频图层 > 栅格化」同一条真落库路径，菜单之间不许有假入口。
              onCommit(rasterizeVideoLayer(doc, v.id), "栅格化视频图层");
            },
          };
        case "layer.rasterize.vectorMask":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              const vm = normalizeVectorMask(cur0?.vectorMask);
              if (!cur0 || !vm) { setToast("当前层没有矢量蒙版可栅格化"); return; }
              // 栅格化 = 把路径烘成像素蒙版，之后只能在蒙版上用画笔编辑（不再能改路径）。
              const baked = rasterizeVectorMask(vm, doc.width, doc.height);
              const mask = createSurface(doc.width, doc.height);
              if (baked) mustCtx(mask).drawImage(baked, 0, 0);
              // 已有像素蒙版时取交集，两个蒙版合为一个。
              if (cur0.mask) {
                const mc = mustCtx(mask);
                mc.globalCompositeOperation = "destination-in";
                mc.drawImage(cur0.mask, 0, 0);
                mc.globalCompositeOperation = "source-over";
              }
              onCommit(
                updateLayer(doc, cur0.id, {
                  mask,
                  maskActive: vm.enabled,
                  vectorMask: undefined,
                }),
                "栅格化矢量蒙版",
              );
              setToast("矢量蒙版已转成像素蒙版，路径不再可编辑");
            },
          };
        case "layer.vectorMask.revealAll":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              onCommit(updateLayer(doc, cur0.id, { vectorMask: newVectorMask("reveal") }), "矢量蒙版显示全部");
            },
          };
        case "layer.vectorMask.hideAll":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              onCommit(updateLayer(doc, cur0.id, { vectorMask: newVectorMask("hide") }), "矢量蒙版隐藏全部");
            },
          };
        case "layer.vectorMask.currentPath":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              // 优先用文字 > 创建工作路径 生成的真矢量路径；否则用钢笔当前路径。
              const wp = doc.workPathVector;
              const fromWorkPath = wp && wp.mode === "path" && wp.points.length >= 3;
              const pts = fromWorkPath ? wp.points : penPathRef.current;
              if (pts.length < (fromWorkPath ? 3 : 2)) {
                setToast("先用钢笔工具画一条路径，或用「文字 > 创建工作路径」");
                return;
              }
              const vm = newVectorMask("path", pts, true);
              if (fromWorkPath && wp.holes?.length) vm.holes = wp.holes;
              onCommit(
                updateLayer(doc, cur0.id, { vectorMask: vm }),
                "由当前路径建立矢量蒙版",
              );
              if (!fromWorkPath) {
                penPathRef.current = [];
                penPathCursorRef.current = null;
              }
              setToast("已按当前路径建立矢量蒙版；可继续编辑路径");
            },
          };
        case "layer.vectorMask.fromSelection":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              const sel = doc.selection;
              if (!sel || isSelectionEmpty(sel)) {
                setToast("先建立一个选区（或用形状工具画形状）");
                return;
              }
              const img = mustCtx(sel).getImageData(0, 0, sel.width, sel.height);
              const loops = traceAlphaLoops(img.data, img.width, img.height);
              if (loops.length === 0) {
                setToast("选区轮廓为空，建不出矢量蒙版");
                return;
              }
              // 取面积最大的环作主轮廓，其余环作为洞（evenodd 镂空）。
              const shape = splitLoopsForMask(loops);
              const vm = newVectorMask("path", shape.points, true);
              vm.holes = shape.holes.length > 0 ? shape.holes : undefined;
              onCommit(
                updateLayer(doc, cur0.id, { vectorMask: vm }),
                "由选区建立矢量蒙版",
              );
              setToast("已把选区轮廓转成可缩放的矢量蒙版路径");
            },
          };
        case "layer.vectorMask.delete":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0 || !cur0.vectorMask) { setToast("当前层没有矢量蒙版"); return; }
              onCommit(updateLayer(doc, cur0.id, { vectorMask: undefined }), "删除矢量蒙版");
            },
          };
        case "layer.vectorMask.enabled":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              const vm = normalizeVectorMask(cur0.vectorMask);
              if (!vm) { setToast("当前层没有矢量蒙版"); return; }
              onCommit(
                updateLayer(doc, cur0.id, { vectorMask: { ...vm, enabled: !vm.enabled } }),
                "切换矢量蒙版启用",
              );
            },
            checked: vectorMaskActive(activeLayer(doc)?.vectorMask),
          };
        case "layer.vectorMask.linked":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              const vm = normalizeVectorMask(cur0.vectorMask);
              if (!vm) { setToast("当前层没有矢量蒙版"); return; }
              const nextLinked = !vm.linked;
              onCommit(
                updateLayer(doc, cur0.id, { vectorMask: { ...vm, linked: nextLinked } }),
                "矢量蒙版链接",
              );
              setToast(nextLinked ? "矢量蒙版已与内容链接" : "矢量蒙版已取消链接（移动内容时路径不动）");
            },
            checked: normalizeVectorMask(activeLayer(doc)?.vectorMask)?.linked !== false,
          };
        case "layer.layerMask.linked":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0) return;
              const nextLinked = cur0.maskLinked === false;
              onCommit(updateLayer(doc, cur0.id, { maskLinked: nextLinked }), "蒙版链接");
              setToast(nextLinked ? "蒙版已与内容链接" : "蒙版已取消链接（移动内容时蒙版不动）");
            },
            checked: activeLayer(doc)?.maskLinked !== false,
          };
        case "layer.maskAllObjects":
          return {
            run: () => {
              const white = createSurface(doc.width, doc.height);
              const wc = mustCtx(white);
              wc.fillStyle = "#ffffff";
              wc.fillRect(0, 0, doc.width, doc.height);
              let n = 0;
              const layers = doc.layers.map((l) => {
                if (l.kind !== "pixel" || l.mask || !l.visible) return l;
                n += 1;
                return { ...l, mask: cloneSurface(white), maskActive: true };
              });
              if (n === 0) { setToast("可见像素层都已经有蒙版了"); return; }
              onCommit({ ...doc, layers, dirty: true }, "为所有对象添加蒙版");
              setToast(`已给 ${n} 个图层加上蒙版`);
            },
          };
        case "layer.linkLayers":
          return {
            run: () => {
              const ids = doc.selectedLayerIds ?? [doc.activeLayerId];
              if (ids.length < 2) { setToast("先多选两个以上图层再链接"); return; }
              const linkId = `lnk-${Date.now().toString(36)}`;
              const layers = doc.layers.map((l) =>
                ids.includes(l.id) ? { ...l, linkId } : l,
              );
              onCommit({ ...doc, layers, dirty: true }, "链接图层");
              setToast(`已链接 ${ids.length} 个图层`);
            },
          };
        case "layer.selectLinkedLayers":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0?.linkId) { setToast("当前图层没有链接其他图层"); return; }
              const ids = doc.layers.filter((l) => l.linkId === cur0.linkId).map((l) => l.id);
              onCommit(setLayerSelection(doc, ids), "选择链接图层");
            },
          };
        case "layer.layerContentOptions":
          return {
            run: () => {
              const t = activeTextLayer(doc);
              if (t) { setTextPanel("character"); return; }
              setToast("这一层没有可编辑的内容选项（文本层会打开文字面板）");
            },
          };

        /* ---------------------- 第十五批：智能对象 IO ---------------------- */
        case "layer.smartObjects.exportContents":
          return { run: () => void exportSmartContents() };
        case "layer.smartObjects.replaceContents":
          return { run: () => void replaceSmartContents(false) };
        case "layer.smartObjects.relinkToFile":
          return { run: () => void replaceSmartContents(true) };
        case "layer.smartObjects.convertToLinked":
          return { run: () => void convertSmartToLinked() };
        case "layer.smartObjects.convertToEmbedded":
          return {
            run: () => {
              const l = smartLayer();
              if (!l) return;
              if (!l.smartPath) { setToast("当前已是内嵌型智能对象"); return; }
              onCommit(updateLayer(doc, l.id, { smartPath: undefined }), "转换为内嵌");
              setToast("已转为内嵌（内容固定下来，不再跟随磁盘文件）");
            },
          };
        case "layer.smartObjects.updateModifiedContent":
          return { run: () => void refreshLinked(false) };
        case "layer.smartObjects.updateAllModifiedContent":
          return { run: () => void refreshLinked(true) };
        case "layer.smartObjects.revealInFinder":
          return {
            run: () => {
              const l = smartLayer();
              if (!l) return;
              if (!l.smartPath) { setToast("内嵌型智能对象没有磁盘文件可定位"); return; }
              const dir = l.smartPath.replace(/[\\/][^\\/]+$/, "");
              void openUrl(`file:///${dir.replace(/\\/g, "/")}`);
            },
          };
        case "layer.smartObjects.editContents": {
          return {
            run: () => {
              const l = smartLayer();
              if (!l?.smart) return;
              // 真源编辑窗口：改完保存后 updateSmartSource 广播到全部同 id 实例
              const instId = l.smartInstanceId ?? newSmartInstanceId();
              if (!l.smartInstanceId) {
                onCommit(
                  updateLayer(doc, l.id, { smartInstanceId: instId }),
                  "转为智能对象实例",
                );
              }
              setSmartSourceEdit({ instanceId: instId });
            },
          };
        }
        case "layer.smartObjects.warp":
          return {
            run: () => {
              const l = smartLayer();
              if (!l) return;
              setQuadDialog({ mode: "warp", v: ["0", "0", "0", "0", "0", "0", "0", "0"] });
            },
          };

        /* ---------------------- 第十六批：图层样式三项 ---------------------- */
        case "layer.layerStyle.blendingOptions":
          return { run: () => setStyleDialog("blend") };
        case "layer.layerStyle.globalLight":
          return { run: () => setStyleDialog("light") };
        case "layer.layerStyle.scaleEffects":
          return { run: () => setStyleDialog("scale") };
        case "layer.smartFilter.blendingOptions":
          return { run: () => setSmartFilterBlendIndex(0) };

        /* ---------------------- 第十七批：视频图层（帧序列） ---------------- */
        case "layer.videoLayers.newBlankVideoLayer":
          return { run: () => void newVideoLayer(false) };
        case "layer.videoLayers.newVideoLayerFromFile":
          return { run: () => void newVideoLayer(true) };
        case "layer.videoLayers.insertBlankFrame":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              const next = insertBlankFrame(doc, v.id);
              const after = next.layers.find((l) => l.id === v.id);
              onCommit(next, "插入空白帧");
              if (after?.video) setToast(videoSummary(after as never));
            },
          };
        case "layer.videoLayers.duplicateFrame":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              onCommit(duplicateFrame(doc, v.id), "复制帧");
            },
          };
        case "layer.videoLayers.deleteFrame":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              const next = deleteFrame(doc, v.id);
              if (next === doc) { setToast("只剩一帧，删不了"); return; }
              onCommit(next, "删除帧");
            },
          };
        case "layer.videoLayers.replaceFootage":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              void (async () => {
                const picked = await open({
                  multiple: false,
                  filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
                });
                if (!picked || Array.isArray(picked)) return;
                const canvas = await loadImageCanvas(picked);
                if (!canvas) return;
                onCommit(replaceFootage(doc, v.id, canvas), "替换素材");
              })();
            },
          };
        case "layer.videoLayers.interpretFootage":
          return {
            run: () => {
              if (!activeVideoLayer(doc)) { setToast("当前图层不是视频层"); return; }
              setInterpretFootageOpen(true);
            },
          };
        case "layer.videoLayers.showAlteredVideo":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              const on = !v.video.showAltered;
              onCommit(setShowAltered(doc, v.id, on), on ? "显示改动后画面" : "显示原始画面");
            },
            checked: activeVideoLayer(doc)?.video.showAltered === true,
          };
        case "layer.videoLayers.restoreFrame":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              onCommit(restoreFrame(doc, v.id), "还原帧");
            },
          };
        case "layer.videoLayers.restoreAllFrames":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              onCommit(restoreAllFrames(doc, v.id), "还原所有帧");
            },
          };
        case "layer.videoLayers.reloadFrame":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              if (!v.video.footagePath) { setToast("这一层没有磁盘素材可重载"); return; }
              void (async () => {
                const canvas = await loadImageCanvas(v.video.footagePath as string);
                if (!canvas) return;
                onCommit(reloadFrame(doc, v.id, canvas), "重载帧");
              })();
            },
          };
        case "layer.videoLayers.rasterize":
          return {
            run: () => {
              const v = activeVideoLayer(doc);
              if (!v) { setToast("当前图层不是视频层"); return; }
              onCommit(rasterizeVideoLayer(doc, v.id), "栅格化视频图层");
            },
          };

        /* ---------------------- 第十八批：智能滤镜 ------------------------- */
        case "layer.smartFilter.clearSmartFilters":
          return {
            run: () => {
              const next = clearSmartFilters(doc);
              if (next === doc) { setToast("当前图层没有智能滤镜"); return; }
              onCommit(next, "清除智能滤镜");
            },
          };
        case "layer.smartFilter.disableSmartFilters":
          return {
            run: () => {
              const next = toggleSmartFilters(doc);
              if (next === doc) { setToast("当前图层没有智能滤镜（先在智能对象上应用滤镜）"); return; }
              onCommit(next, "停用/启用智能滤镜");
            },
          };
        case "layer.smartFilter.deleteFilterMask":
          return {
            run: () => {
              const next = deleteFilterMask(doc);
              if (next === doc) { setToast("没有智能滤镜蒙版（应用滤镜时先框一个选区就会生成）"); return; }
              onCommit(next, "删除滤镜蒙版");
            },
          };
        case "layer.smartFilter.disableFilterMask":
          return {
            run: () => {
              const next = toggleFilterMask(doc);
              if (next === doc) { setToast("没有智能滤镜蒙版"); return; }
              onCommit(next, "停用/启用滤镜蒙版");
            },
            checked: activeLayer(doc)?.smartFilterMaskActive !== false,
          };

        /* ---------------------- 第十九批：画板 / 切片 ----------------------- */
        case "layer.new.artboard":
          return {
            run: () => {
              const next = newArtboard(doc, "blank");
              if (next === doc) { setToast("先选中一个图层或组"); return; }
              onCommit(next, "新建画板");
            },
          };
        case "layer.new.artboardFromGroup":
          return {
            run: () => {
              const next = newArtboard(doc, "fromGroup");
              if (next === doc) { setToast("请先选中一个组"); return; }
              onCommit(next, "由组建立画板");
            },
          };
        case "layer.new.artboardFromLayers":
          return {
            run: () => {
              const next = newArtboard(doc, "fromLayers");
              if (next === doc) { setToast("先选中图层（可多选）"); return; }
              onCommit(next, "由图层建立画板");
            },
          };
        case "layer.new.frameFromLayers":
          return {
            run: () => {
              const next = newArtboard(doc, "fromLayers");
              if (next === doc) { setToast("先选中图层（可多选）"); return; }
              onCommit(next, "由图层建立边框");
            },
          };
        case "layer.newLayerBasedSlice":
          return {
            run: () => {
              const res = sliceFromLayer(doc);
              if (!res) { setToast("当前图层没有可切的像素内容"); return; }
              onCommit(res.doc, "基于图层新建切片");
              setToast(`已建切片「${res.slice.name}」（${Math.round(res.slice.w)}×${Math.round(res.slice.h)}）`);
            },
          };

        /* ---------------------- 第二十八批：Window 浮动窗口 ------------------ */
        case "window.arrange.floatInWindow":
          return {
            run: () => {
              if (floating.some((f) => f.id === doc.id)) {
                setToast("这份文档已经是浮动窗口了");
                return;
              }
              const i = floating.length;
              setFloating([...floating, {
                id: doc.id,
                rect: {
                  x: 40 + i * 28,
                  y: 40 + i * 28,
                  w: 360,
                  h: 300,
                  zoom: Math.min(1, 320 / Math.max(doc.width, 1)),
                },
              }]);
              setToast("已浮动为窗口：可拖动标题栏、拉右下角改大小");
            },
            checked: floating.some((f) => f.id === doc.id),
          };
        case "window.arrange.floatAllInWindows":
          return {
            run: () => {
              const next = [...floating];
              let i = next.length;
              for (const d of docs) {
                if (next.some((f) => f.id === d.id)) continue;
                next.push({
                  id: d.id,
                  rect: {
                    x: 24 + i * 26,
                    y: 36 + i * 26,
                    w: 320,
                    h: 260,
                    zoom: Math.min(1, 280 / Math.max(d.width, 1)),
                  },
                });
                i += 1;
              }
              setFloating(next);
              setToast(`已浮动 ${next.length} 份文档`);
            },
            checked: floating.length > 0,
          };
        case "window.arrange.newWindowForDocument":
          return {
            run: () => {
              void (async () => {
                try {
                  const { encodeProject } = await import("../engine/project");
                  const bytes = await encodeProject(doc);
                  // base64 塞进 localStorage，新窗口按 key 取回（URL 放不下几 MB 的工程）
                  let bin = "";
                  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
                  const b64 = btoa(bin);
                  const key = `w${Date.now().toString(36)}`;
                  localStorage.setItem(`strata.floatdoc.${key}`, b64);
                  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
                  const label = `strata-${key}`;
                  const win = new WebviewWindow(label, {
                    url: `index.html?float=${key}`,
                    title: `${doc.name} — Strata`,
                    width: 1000,
                    height: 720,
                  });
                  win.once("tauri://error", () => {
                    setToast("新窗口打开失败（浏览器环境不支持多窗口）");
                  });
                  setToast("已在新窗口打开这份文档");
                } catch {
                  setToast("当前环境不支持开新窗口（需要桌面版）");
                }
              })();
            },
          };

        /* ---------------------- 第二十七批：Edit 组收尾 -------------------- */
        case "edit.checkSpelling":
          return {
            run: () => {
              const t = activeTextLayer(doc);
              if (!t) { setToast("先选中一个文本层（检查范围是文本内容）"); return; }
              const issues = checkText(t.text.content);
              setProofread({ layerId: t.id, issues });
              if (issues.length === 0) setToast("没发现可确证的排版问题");
            },
          };
        case "edit.transform.splitWarpHorizontally":
          return {
            run: () => {
              const next = { ...warpGrid, cols: Math.min(8, warpGrid.cols * 2) };
              setWarpGrid(next);
              setToast(`网格拆分为 ${next.cols}×${next.rows}，在「变形」对话框里拖网格点`);
            },
          };
        case "edit.transform.splitWarpVertically":
          return {
            run: () => {
              const next = { ...warpGrid, rows: Math.min(8, warpGrid.rows * 2) };
              setWarpGrid(next);
              setToast(`网格拆分为 ${next.cols}×${next.rows}，在「变形」对话框里拖网格点`);
            },
          };
        case "edit.transform.splitWarpCrosswise":
          return {
            run: () => {
              const next = {
                cols: Math.min(8, warpGrid.cols * 2),
                rows: Math.min(8, warpGrid.rows * 2),
              };
              setWarpGrid(next);
              setToast(`网格交叉拆分为 ${next.cols}×${next.rows}`);
            },
          };
        case "edit.transform.removeWarpSplit":
          return {
            run: () => {
              const next = {
                cols: Math.max(1, Math.floor(warpGrid.cols / 2)),
                rows: Math.max(1, Math.floor(warpGrid.rows / 2)),
              };
              setWarpGrid(next);
              setToast(`已撤销一层拆分，网格回到 ${next.cols}×${next.rows}`);
            },
          };
        case "edit.defineCustomShape":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              if (!cur0 || cur0.kind !== "pixel") { setToast("先选中一个有内容的像素层"); return; }
              const outline = textOutlineSurface(
                // 借字形轮廓那套边缘检测：任意像素层的剪影也能抽出来
                { ...cur0, text: { content: "", settings: DEFAULT_TEXT, color: "#000", x: 0, y: 0, orientation: "horizontal", antiAlias: "smooth", openType: {}, language: "default" } } as never,
              );
              const ink = createSurface(doc.width, doc.height);
              const ictx = mustCtx(ink);
              ictx.drawImage(outline, 0, 0);
              ictx.globalCompositeOperation = "source-in";
              ictx.fillStyle = fg;
              ictx.fillRect(0, 0, doc.width, doc.height);
              ictx.globalCompositeOperation = "source-over";
              onCommit(placeRaster(doc, `自定形状 ${doc.layers.length + 1}`, ink), "定义自定形状");
              setToast("已按当前图层剪影生成自定形状图层（前景色填充）");
            },
          };

        case "file.revert":
          return { run: () => void revertFile() };
        case "file.export.saveForWebLegacy":
          return { run: () => setWebOpts({ format: "jpg", quality: 80, scale: 1 }) };
        case "file.export.renderVideo":
          return { run: () => setRenderVideo({ scale: 1, maxSide: 1024 }) };
        case "file.scripts.browse":
          return { run: () => setBrowseOpen(true) };
        case "file.openExrParts":
          return { run: () => void openExr() };
        case "file.export.pathsToIllustrator":
          return { run: () => void exportPathsToIllustrator() };
        case "file.automate.createDroplet":
          return { run: () => setAutomate("droplet") };
        case "file.scripts.scriptEventsManager":
          return { run: () => setAutomate("events") };
        case "file.import.wiaSupport":
          return { run: () => void wiaImport() };
        case "file.import.videoFramesToLayers":
          return { run: () => void importVideoFrames() };
        case "file.scripts.imageProcessor":
          return { run: () => void imageProcessor() };

        case "file.automate.contactSheetII":
          return { run: () => void contactSheet() };
        case "file.automate.picturePackage":
          return { run: () => setPackageSrc(flattenDoc(doc)) };
        case "file.import.notes":
          return { run: () => void importNotes() };
        case "file.import.variableDataSets":
          return { run: () => void importDataSets() };
        case "file.export.dataSetsAsFiles":
          return { run: () => void exportDataSets() };

        case "file.automate.cropAndStraightenPhotos":
          return { run: () => cropAndStraighten() };
        case "file.export.colorLookupTables":
          return { run: () => void exportCube() };
        case "file.automate.batch":
          return { run: () => void batchProcess() };

        /* ---------------------- 第二十六批：File 组（导出/脚本/自动）------- */
        case "file.export.artboardsToFiles":
          return { run: () => void exportArtboards() };
        case "file.export.artboardsToPdf":
          return { run: () => void exportArtboardsPdf() };
        case "file.export.layerCompsToFiles":
          return { run: () => void exportLayerComps() };
        case "file.export.layerCompsToPdf":
          return { run: () => void exportLayerCompsPdf() };
        case "file.export.layerCompsToWpg":
          return { run: () => void exportLayerCompsWpg() };
        case "file.export.zoomify":
          return { run: () => void exportZoomify() };
        case "file.generate.imageAssets":
          return { run: () => void generateImageAssets() };
        case "file.package":
          return { run: () => void packageProject() };
        case "file.scripts.loadFilesIntoStack":
          return { run: () => void loadFilesIntoStack() };
        case "file.scripts.statistics":
          return { run: () => openStatistics() };
        case "file.automate.photomerge":
          return { run: () => photomerge() };
        case "file.automate.mergeToHdrPro":
          return { run: () => mergeToHdr() };

        /* ---------------------- 第二十四批：File 组（批处理/置入/导出）------- */
        case "file.placeEmbedded":
          return { run: () => void placeImage(false) };
        case "file.placeLinked":
          return { run: () => void placeImage(true) };
        case "file.export.layersToFiles":
          return { run: () => void exportLayersToFiles() };
        case "file.export.exportPreferences":
          return {
            run: () => {
              setPrefsPage("export");
              setPrefsOpen(true);
            },
          };
        case "file.scripts.deleteAllEmptyLayers":
          return {
            run: () => {
              const res = deleteEmptyLayers(doc);
              if (res.removed === 0) { setToast("没有空图层"); return; }
              onCommit(res.doc, "删除所有空图层");
              setToast(`已删除 ${res.removed} 个空图层`);
            },
          };
        case "file.scripts.flattenAllLayerEffects":
          return {
            run: () => {
              const res = flattenAllStyles(doc);
              if (res.count === 0) { setToast("没有带样式的图层"); return; }
              onCommit(res.doc, "拼合所有图层效果");
              setToast(`已拼合 ${res.count} 个图层的效果`);
            },
          };
        case "file.scripts.flattenAllMasks":
          return {
            run: () => {
              const res = flattenAllMasks(doc);
              if (res.count === 0) { setToast("没有带蒙版的图层"); return; }
              onCommit(res.doc, "拼合所有蒙版");
              setToast(`已拼合 ${res.count} 个图层的蒙版`);
            },
          };
        case "file.automate.fitImage":
          return { run: () => setFitImageOpen(true) };
        case "file.automate.conditionalModeChange":
          return { run: () => setConditionalModeOpen(true) };
        case "file.automate.lensCorrection":
          return { run: () => setFilterFx("filter.lensCorrection") };
        case "file.fileInfo":
          return {
            run: () => setInfoDialog({ title: doc.name, author: "", desc: "" }),
          };
        case "file.print":
          return { run: () => setPrintSrc(flattenDoc(doc)) };
        case "file.printOneCopy":
          return {
            run: () => {
              const size = printOneCopySheet(flattenDoc(doc), doc.dpi);
              setToast(`已按 A4 适合介质送出一份（${size.pageW.toFixed(0)}×${size.pageH.toFixed(0)}mm）`);
            },
          };
        case "window.arrange.consolidateAllToTabs":
          return {
            run: () => setToast(`当前 ${historyLabels.length >= 0 ? "所有文档" : ""}都已收在标签页里`),
          };
        case "window.arrange.tileAllVertically":
          return { run: () => setCompareLayout("tileAllVertically"), checked: compareLayout === "tileAllVertically" };
        case "window.arrange.tileAllHorizontally":
          return { run: () => setCompareLayout("tileAllHorizontally"), checked: compareLayout === "tileAllHorizontally" };
        case "window.arrange.twoUpVertical":
          return { run: () => setCompareLayout("twoUpVertical"), checked: compareLayout === "twoUpVertical" };
        case "window.arrange.twoUpHorizontal":
          return { run: () => setCompareLayout("twoUpHorizontal"), checked: compareLayout === "twoUpHorizontal" };
        case "window.arrange.threeUpVertical":
          return { run: () => setCompareLayout("threeUpVertical"), checked: compareLayout === "threeUpVertical" };
        case "window.arrange.threeUpHorizontal":
          return { run: () => setCompareLayout("threeUpHorizontal"), checked: compareLayout === "threeUpHorizontal" };
        case "window.arrange.threeUpStacked":
          return { run: () => setCompareLayout("threeUpStacked"), checked: compareLayout === "threeUpStacked" };
        case "window.arrange.fourUp":
          return { run: () => setCompareLayout("fourUp"), checked: compareLayout === "fourUp" };
        case "window.arrange.sixUp":
          return { run: () => setCompareLayout("sixUp"), checked: compareLayout === "sixUp" };
        case "window.arrange.tile":
          return { run: () => setCompareLayout("tileAllHorizontally"), checked: compareLayout === "tileAllHorizontally" };
        case "window.arrange.cascade":
          return { run: () => setCompareLayout("cascade"), checked: compareLayout === "cascade" };
        case "window.arrange.matchZoom":
        case "window.arrange.matchLocation":
        case "window.arrange.matchRotation":
        case "window.arrange.matchAll":
          return {
            run: () => {
              // 四条命令必须各干各的：以前共用一个分支，Match Rotation / Match All
              // 根本没同步旋转，是典型的「菜单有、功能是假的」。
              const kind = id === "window.arrange.matchZoom" ? "zoom"
                : id === "window.arrange.matchLocation" ? "location"
                : id === "window.arrange.matchRotation" ? "rotation" : "all";
              for (const d of docs) {
                const prev = d.id === docId
                  ? { scale, pan, rotation: rotLiveRef.current }
                  : views.current.get(d.id) ?? { scale: 1, pan: { x: 0, y: 0 }, rotation: 0 };
                views.current.set(d.id, {
                  scale: kind === "location" || kind === "rotation" ? prev.scale : scale,
                  pan: kind === "zoom" || kind === "rotation" ? prev.pan : pan,
                  rotation:
                    kind === "zoom" || kind === "location"
                      ? prev.rotation
                      : rotLiveRef.current,
                });
              }
              const label = kind === "zoom" ? "缩放" : kind === "location" ? "位置"
                : kind === "rotation" ? "旋转" : "缩放 / 位置 / 旋转";
              setToast(`已把当前${label}同步到 ${docs.length} 个文档`);
            },
          };

        /* ---------------------- 第二十三批：Window 面板 --------------------- */
        case "window.panel.tools":
          return { run: () => setShowToolRail((v) => !v), checked: showToolRail };
        case "window.panel.options":
          return { run: () => setShowOptionsBar((v) => !v), checked: showOptionsBar };
        // window.panel.layers / history 的统一切换实现在下方「窗口」段（toggleDock），
        // 这里不再重复定义——重复 case 会让 switch 只命中第一处，导致面板关不掉。
        case "window.panel.channels":
          return {
            run: () => {
              setDockOpen((d) => ({ ...d, layers: true }));
              setLayersPanelTab("channels");
            },
          };
        case "window.panel.brushes":
          return { run: () => toggleDock("brushes"), checked: dockOpen.brushes };
        case "window.panel.brushPresetGallery":
          return { run: () => setBrushPanelOpen(true), checked: brushPanelOpen };
        case "window.panel.character":
          return { run: () => setTextPanel("character") };
        case "window.panel.paragraph":
          return { run: () => setTextPanel("paragraph") };
        case "window.panel.glyphs":
          return { run: () => setTextPanel("glyphs") };
        case "window.panel.characterStyles":
          return { run: () => setTextPanel("charStyles") };
        case "window.panel.paragraphStyles":
          return { run: () => setTextPanel("paraStyles") };
        case "window.panel.cloneSource":
          return { run: () => setUtilPanel("cloneSource"), checked: utilPanel === "cloneSource" };
        case "window.panel.adjustments":
          return { run: () => setUtilPanel("adjustments"), checked: utilPanel === "adjustments" };
        case "window.panel.swatches":
          return { run: () => setUtilPanel("swatches"), checked: utilPanel === "swatches" };
        case "window.panel.styles":
          return { run: () => setUtilPanel("styles"), checked: utilPanel === "styles" };
        case "window.panel.patterns":
          return { run: () => setUtilPanel("patterns"), checked: utilPanel === "patterns" };
        case "window.panel.gradients":
          return { run: () => setUtilPanel("gradients"), checked: utilPanel === "gradients" };
        case "window.panel.shapes":
          return { run: () => setUtilPanel("shapes"), checked: utilPanel === "shapes" };
        case "window.panel.info":
          return { run: () => toggleDock("info"), checked: dockOpen.info };
        case "window.panel.penDiagnostics":
          return { run: () => setPenDiagOpen((v) => !v), checked: penDiagOpen };
        case "window.panel.guides":
          return { run: () => toggleDock("guides"), checked: dockOpen.guides };
        case "window.panel.measurementLog":
          return { run: () => setUtilPanel("measurementLog"), checked: utilPanel === "measurementLog" };
        case "window.panel.notes":
          return { run: () => setUtilPanel("notes"), checked: utilPanel === "notes" };
        case "window.panel.layerComps":
          return { run: () => setUtilPanel("layerComps"), checked: utilPanel === "layerComps" };
        case "window.panel.libraries":
          return { run: () => setUtilPanel("libraries"), checked: utilPanel === "libraries" };
        case "window.panel.threeD":
          return { run: () => setUtilPanel("threeD"), checked: utilPanel === "threeD" };
        case "window.panel.timeline":
          return { run: () => setUtilPanel("timeline"), checked: utilPanel === "timeline" };
        case "window.panel.modifierKeys":
          return { run: () => setUtilPanel("modifierKeys"), checked: utilPanel === "modifierKeys" };
        case "window.panel.toolPresets":
          return { run: () => setUtilPanel("toolPresets"), checked: utilPanel === "toolPresets" };
        case "window.panel.paths":
          return {
            run: () => setLayersPanelTab("paths"),
            checked: layersPanelTab === "paths",
          };
        case "window.panel.actions":
          return { run: () => setUtilPanel("actions"), checked: utilPanel === "actions" };

        /* ---------------------- 第二十二批：Window 工作区 ------------------- */
        case "window.workspace.graphicAndWeb":
          return {
            run: () => {
              setDockOpen({ grade: false, props: true, color: true, layers: true, history: false, navigator: false, histogram: false, scopes: false, info: false, guides: false, brushes: false });
              setPrefs({ activeWorkspace: "平面与 Web" });
              setToast("工作区：平面与 Web（颜色 + 属性 + 图层）");
            },
            checked: prefs.activeWorkspace === "平面与 Web",
          };
        case "window.workspace.motion":
          return {
            run: () => {
              setDockOpen({ grade: false, props: false, color: false, layers: true, history: true, navigator: false, histogram: false, scopes: true, info: false, guides: false, brushes: false });
              setPrefs({ activeWorkspace: "动效" });
              setToast("工作区：动效（图层 + 历史 + 示波器）");
            },
            checked: prefs.activeWorkspace === "动效",
          };
        case "window.workspace.newWorkspace":
          return {
            run: () => {
              const raw = window.prompt("新工作区名称", `工作区 ${prefs.workspaces.length + 1}`);
              if (raw === null) return;
              const name = raw.trim();
              if (!name) { setToast("名字不能为空"); return; }
              const rest = prefs.workspaces.filter((w) => w.name !== name);
              setPrefs({
                workspaces: [
                  ...rest,
                  {
                    name,
                    dock: { ...dockOpen },
                    order: [...dockOrder],
                    detached: { ...dockDetached },
                  },
                ],
                activeWorkspace: name,
              });
              setToast(`已保存工作区「${name}」（开合 / 顺序 / 浮窗全记住）`);
            },
          };
        case "window.workspace.deleteWorkspace":
          return {
            run: () => {
              const name = prefs.activeWorkspace;
              if (!name || !prefs.workspaces.some((w) => w.name === name)) {
                setToast("当前不是命名工作区，没有可删除的");
                return;
              }
              setPrefs({
                workspaces: prefs.workspaces.filter((w) => w.name !== name),
                activeWorkspace: undefined,
              });
              setToast(`已删除工作区「${name}」`);
            },
          };
        case "window.workspace.applySaved":
          return {
            run: () => {
              // 保存了却不给应用，是典型的「菜单有、功能是假的」——这里补上真正的恢复。
              const list = prefs.workspaces;
              if (!list.length) {
                setToast("还没有保存的工作区，先用「新建工作区」存一个");
                return;
              }
              const raw = window.prompt(
                "输入序号应用工作区：\n" + list.map((w, i) => `${i + 1}. ${w.name}`).join("\n"),
                "1",
              );
              if (raw === null) return;
              const w = list[Number(raw.trim()) - 1];
              if (!w) {
                setToast("序号无效");
                return;
              }
              setDockOpen((prev) => ({ ...prev, ...w.dock }) as Record<DockGroupId, boolean>);
              if (Array.isArray(w.order)) {
                const valid = w.order.filter(isDockGroupId);
                const full = [...valid, ...dockOrder.filter((id) => !valid.includes(id))];
                setDockOrder(full);
              }
              if (w.detached) {
                const next: Partial<Record<DockGroupId, DockFloatRect>> = {};
                for (const [k, v] of Object.entries(w.detached)) {
                  if (isDockGroupId(k) && v && [v.x, v.y, v.w, v.h].every((n) => Number.isFinite(n))) {
                    next[k] = v;
                  }
                }
                setDockDetached(next);
              }
              setPrefs({ activeWorkspace: w.name });
              setToast(`已应用工作区「${w.name}」`);
            },
          };
        case "window.workspace.lockWorkspace":
          return {
            run: () => {
              const on = !prefs.workspaceLocked;
              setPrefs({ workspaceLocked: on });
              setToast(on ? "工作区已锁定：面板开关被冻结" : "工作区已解锁");
            },
            checked: prefs.workspaceLocked,
          };

        /* ---------------------- 第二十一批：Window 主题 --------------------- */
        case "window.theme.system":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.system");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.system");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.pro":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.pro");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.pro");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.proMedium":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proMedium");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proMedium");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.proLightGray":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proLightGray");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proLightGray");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.proLight":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proLight");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.proLight");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.studio":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.studio");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.studio");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.studioLight":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.studioLight");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.studioLight");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.classic":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.classic");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.classic");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.solarizedDark":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.solarizedDark");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.solarizedDark");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.adwaita":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.adwaita");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.adwaita");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.adwaitaDark":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.adwaitaDark");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.adwaitaDark");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.breezeLight":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.breezeLight");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.breezeLight");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.breezeDark":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.breezeDark");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.breezeDark");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.softLight":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.softLight");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.softLight");
              return Boolean(def && def.id === themeSkin);
            })(),
          };
        case "window.theme.softDark":
          return {
            run: () => {
              const def = THEMES.find((t) => t.menuId === "window.theme.softDark");
              if (!def) return;
              onSetThemeId(def.id);
              setToast(`主题：${def.label}`);
            },
            checked: (() => {
              const def = THEMES.find((t) => t.menuId === "window.theme.softDark");
              return Boolean(def && def.id === themeSkin);
            })(),
          };

        case "view.rotateViewTool":
          return {
            run: () => {
              rotToolRef.current = true;
              setToast("旋转视图：按住 R 拖动画布（Shift 吸附 15°，双击复位）");
            },
          };
        case "view.show.notes":
          return {
            run: () => {
              if (!doc.note) { setToast("这份文档还没有备注（窗口 > 面板 > 注释 里写）"); return; }
              setShowNotes((v) => !v);
            },
            checked: showNotes,
          };
        case "view.show.targetPath":
          return {
            run: () => {
              if (!doc.workPath) { setToast("还没有工作路径（文字 > 创建工作路径 会生成）"); return; }
              setShowTargetPath((v) => !v);
            },
            checked: showTargetPath,
          };
        case "view.show.mesh":
          return { run: () => setShowWarpMesh((v) => !v), checked: showWarpMesh };
        case "view.show.editPins":
          return { run: () => setShowWarpPins((v) => !v), checked: showWarpPins };
        case "view.show.showExtrasOptions":
          return { run: () => setExtrasDialog(true) };
        case "view.patternPreview":
          return { run: () => setPatternPreviewOn((v) => !v), checked: patternPreviewOn };

        /* ---------------------- 第二十五批：View 校样 ------------------------ */
        case "view.proofSetup.workingCmyk":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "workingCmyk" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：工作 CMYK");
            },
            checked: proofActive && proofSet.kind === "workingCmyk",
          };
        case "view.proofSetup.workingCyanPlate":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "plateCyan" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：青色版");
            },
            checked: proofActive && proofSet.kind === "plateCyan",
          };
        case "view.proofSetup.workingMagentaPlate":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "plateMagenta" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：品红版");
            },
            checked: proofActive && proofSet.kind === "plateMagenta",
          };
        case "view.proofSetup.workingYellowPlate":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "plateYellow" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：黄色版");
            },
            checked: proofActive && proofSet.kind === "plateYellow",
          };
        case "view.proofSetup.workingBlackPlate":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "plateBlack" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：黑色版");
            },
            checked: proofActive && proofSet.kind === "plateBlack",
          };
        case "view.proofSetup.workingCmyPlate":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "plateCmy" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：CMY 合版");
            },
            checked: proofActive && proofSet.kind === "plateCmy",
          };
        case "view.proofSetup.legacyMacintoshRgb":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "legacyMacintoshRgb" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：旧版 Macintosh RGB");
            },
            checked: proofActive && proofSet.kind === "legacyMacintoshRgb",
          };
        case "view.proofSetup.internetStandardRgb":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "internetStandardRgb" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：Internet 标准 RGB（sRGB 管线下等价于不改变）");
            },
            checked: proofActive && proofSet.kind === "internetStandardRgb",
          };
        case "view.proofSetup.monitorRgb":
          return {
            run: () => {
              setProofSet((p) => ({ ...p, kind: "monitorRgb" as ProofKind }));
              setProofActive(true);
              setProofOn(false); // Proof Setup 单选：选 ICC 校样时关掉色盲模拟
              setToast("校样：监视器 RGB（sRGB 管线下等价于不改变）");
            },
            checked: proofActive && proofSet.kind === "monitorRgb",
          };
        case "view.proofSetup.custom":
          return {
            run: () => {
              setProfileDialog("settings");
              setToast("选一个目标配置文件，再用「校样颜色」打开预览");
            },
          };
        case "view.proofColors":
          return {
            run: () => {
              // 色盲模拟走 SVG feColorMatrix（proofOn），ICC 校样走像素管线（proofActive）。
              // Ctrl+Y 必须切「当前生效的那一套」，否则色盲模拟开着时按它关不掉。
              if (proof !== "none") {
                const on = !proofOn;
                setProofOn(on);
                setToast(on ? `校样颜色：${proof === "protanopia" ? "红色盲" : "绿色盲"}模拟 开` : "校样颜色：关");
                return;
              }
              if (proofSet.kind === "none" && !preview32.on) {
                setToast("先在「视图 > 校样设置」里选一个校样条件");
                return;
              }
              const on = !proofActive;
              setProofActive(on);
              setToast(on ? "校样颜色：开" : "校样颜色：关");
            },
            checked: proof !== "none" ? proofOn : proofActive,
          };
        case "view.gamutWarning":
          return {
            run: () => {
              const on = !gamutOn;
              setGamutOn(on);
              setToast(on ? "色域警告：超出 CMYK 色域的像素已标出" : "色域警告：关");
            },
            checked: gamutOn,
          };
        case "view.thirtyTwoBitPreviewOptions":
          return { run: () => setPreview32Dialog(true) };

        /* ---------------------- 第二十批：View 组 -------------------------- */
        case "view.pixelAspectRatio.square":
          return {
            run: () => {
              setPixelAspect(1);
              setAspectCorrection(true);
              setToast("像素长宽比：方形像素 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1) < 0.001,
          };
        case "view.pixelAspectRatio.d1DvNtsc":
          return {
            run: () => {
              setPixelAspect(0.91);
              setAspectCorrection(true);
              setToast("像素长宽比：D1/DV NTSC —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 0.91) < 0.001,
          };
        case "view.pixelAspectRatio.d1DvPal":
          return {
            run: () => {
              setPixelAspect(1.09);
              setAspectCorrection(true);
              setToast("像素长宽比：D1/DV PAL —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1.09) < 0.001,
          };
        case "view.pixelAspectRatio.d1DvNtscWidescreen":
          return {
            run: () => {
              setPixelAspect(1.21);
              setAspectCorrection(true);
              setToast("像素长宽比：D1/DV NTSC 宽屏 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1.21) < 0.001,
          };
        case "view.pixelAspectRatio.hdv1080":
          return {
            run: () => {
              setPixelAspect(1.33);
              setAspectCorrection(true);
              setToast("像素长宽比：HDV 1080 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1.33) < 0.001,
          };
        case "view.pixelAspectRatio.d1DvPalWidescreen":
          return {
            run: () => {
              setPixelAspect(1.46);
              setAspectCorrection(true);
              setToast("像素长宽比：D1/DV PAL 宽屏 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1.46) < 0.001,
          };
        case "view.pixelAspectRatio.dvcproHd1080":
          return {
            run: () => {
              setPixelAspect(1.5);
              setAspectCorrection(true);
              setToast("像素长宽比：DVCPRO HD 1080 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 1.5) < 0.001,
          };
        case "view.pixelAspectRatio.anamorphic2To1":
          return {
            run: () => {
              setPixelAspect(2);
              setAspectCorrection(true);
              setToast("像素长宽比：2:1 变形 —— 只影响显示，像素本身不变");
            },
            checked: aspectCorrection && Math.abs(pixelAspect - 2) < 0.001,
          };
        case "view.pixelAspectRatio.custom":
          return {
            run: () => {
              const raw = window.prompt("自定义像素长宽比（0.5–4）", String(pixelAspect));
              if (raw === null) return;
              const v = Number.parseFloat(raw);
              if (!Number.isFinite(v) || v < 0.5 || v > 4) { setToast("请输入 0.5–4 之间的数值"); return; }
              setPixelAspect(v);
              setAspectCorrection(true);
            },
          };
        case "view.pixelAspectRatioCorrection":
          return {
            run: () => {
              const on = !aspectCorrection;
              setAspectCorrection(on);
              setToast(on ? `已按 ${pixelAspect}:1 校正显示` : "已关闭长宽比校正（按方形像素显示）");
            },
            checked: aspectCorrection,
          };
        case "view.screenMode.standard":
          return {
            run: () => void applyScreenMode("standard"),
            checked: screenMode === "standard",
          };
        case "view.screenMode.fullScreenWithMenuBar":
          return {
            run: () => void applyScreenMode("fullscreenMenu"),
            checked: screenMode === "fullscreenMenu",
          };
        case "view.screenMode.fullScreen":
          return {
            run: () => void applyScreenMode("fullscreen"),
            checked: screenMode === "fullscreen",
          };
        case "view.show.layerEdges":
          return { run: () => setShowLayerEdges((v) => !v), checked: showLayerEdges };
        case "view.show.selectionEdges":
          return { run: () => setShowSelectionEdges((v) => !v), checked: showSelectionEdges };
        case "view.show.canvasGuides":
          return { run: () => setShowCanvasGuides((v) => !v), checked: showCanvasGuides };
        case "view.show.artboardGuides":
          return { run: () => setShowArtboardGuides((v) => !v), checked: showArtboardGuides };
        case "view.show.count":
          return {
            run: () => setShowCountersOverlay((v) => !v),
            checked: showCountersOverlay,
          };
        case "view.show.slices":
          return { run: () => setShowSlicesOverlay((v) => !v), checked: showSlicesOverlay };
        case "view.show.brushPreview":
          return { run: () => setShowBrushPreview((v) => !v), checked: showBrushPreview };
        case "view.fitLayersOnScreen":
          return {
            run: () => {
              const cur0 = activeLayer(doc);
              const b = cur0 && cur0.kind === "pixel" ? contentBounds(cur0.surface) : null;
              if (!b) { setToast("当前图层没有内容"); return; }
              const vp = viewportRef.current;
              if (!vp) return;
              const k = Math.min((vp.clientWidth - 48) / b.w, (vp.clientHeight - 48) / b.h);
              zoom(Math.max(MIN_SCALE, k));
              setPan({ x: -(b.x + b.w / 2) * k + vp.clientWidth / 2, y: -(b.y + b.h / 2) * k + vp.clientHeight / 2 });
            },
          };
        case "view.fitArtboardOnScreen":
          return {
            run: () => {
              const vp = viewportRef.current;
              if (!vp) return;
              const k = Math.min((vp.clientWidth - 48) / doc.width, (vp.clientHeight - 48) / doc.height);
              zoom(Math.max(MIN_SCALE, k));
              setPan({ x: 0, y: 0 });
            },
          };
        case "view.printSize":
          return {
            run: () => {
              // 屏幕上按 96dpi 折算：文档 dpi / 96 就是「打印尺寸」对应的缩放
              const k = Math.max(0.05, (doc.dpi ?? 72) / 96);
              zoom(k);
              setToast(`已按打印尺寸显示（${Math.round(k * 100)}%）`);
            },
          };
        case "view.flipHorizontal":
          return {
            run: () => setViewFlipped((v) => !v),
            checked: viewFlipped,
          };
        case "view.pixelArtPreview":
          return {
            run: () => {
              setPixelArtPreview((v) => !v);
              setToast(pixelArtPreview ? "已退出像素画预览" : "像素画预览：放大时按最近邻显示");
            },
            checked: pixelArtPreview,
          };
        case "view.snapTo.layers":
          return { run: () => setSnapLayers((v) => !v), checked: snapLayers };
        case "view.snapTo.slices":
          return { run: () => setSnapSlices((v) => !v), checked: snapSlices };
        case "view.clearSlices":
          return {
            run: () => {
              if (slicesLocked) {
                setToast("切片已锁定：先在选项栏解锁");
                return;
              }
              if (!doc.slices?.length) { setToast("文档里没有切片"); return; }
              onCommit({ ...doc, slices: [], dirty: true }, "清除切片");
            },
          };
        case "view.lockSlices":
          return { run: () => setSlicesLocked((v) => !v), checked: slicesLocked };
        case "view.proofSetup.colorBlindnessProtanopia":
          return {
            run: () => {
              setProof("protanopia");
              setProofOn(true);
              setProofActive(false); // Proof Setup 单选：色盲模拟与 ICC 校样互斥
              setToast("校样：红色盲（Protanopia）模拟");
            },
            checked: proofOn && proof === "protanopia",
          };
        case "view.proofSetup.colorBlindnessDeuteranopia":
          return {
            run: () => {
              setProof("deuteranopia");
              setProofOn(true);
              setProofActive(false); // Proof Setup 单选：色盲模拟与 ICC 校样互斥
              setToast("校样：绿色盲（Deuteranopia）模拟");
            },
            checked: proofOn && proof === "deuteranopia",
          };
        /* view.proofColors 的统一实现在上方「View 校样」段：
           它同时管 ICC 校样与色盲模拟两套状态，这里不再重复定义。 */

        /* ---------------------- 第十一批：Type 组（可编辑文本层） */
        case "type.panels.character":
          return { run: () => setTextPanel("character") };
        case "type.panels.paragraph":
          return { run: () => setTextPanel("paragraph") };
        case "type.panels.glyphs":
          return { run: () => setTextPanel("glyphs") };
        case "type.panels.characterStyles":
          return { run: () => setTextPanel("charStyles") };
        case "type.panels.paragraphStyles":
          return { run: () => setTextPanel("paraStyles") };
        case "type.antiAlias.none":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "none" }), "抗锯齿：none")),
            checked: activeTextLayer(doc)?.text.antiAlias === "none",
          };
        case "type.antiAlias.sharp":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "sharp" }), "抗锯齿：sharp")),
            checked: activeTextLayer(doc)?.text.antiAlias === "sharp",
          };
        case "type.antiAlias.crisp":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "crisp" }), "抗锯齿：crisp")),
            checked: activeTextLayer(doc)?.text.antiAlias === "crisp",
          };
        case "type.antiAlias.strong":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "strong" }), "抗锯齿：strong")),
            checked: activeTextLayer(doc)?.text.antiAlias === "strong",
          };
        case "type.antiAlias.smooth":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "smooth" }), "抗锯齿：smooth")),
            checked: activeTextLayer(doc)?.text.antiAlias === "smooth",
          };
        case "type.antiAlias.windowsLcd":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "windowsLcd" }), "抗锯齿：windowsLcd")),
            checked: activeTextLayer(doc)?.text.antiAlias === "windowsLcd",
          };
        case "type.antiAlias.windows":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { antiAlias: "windows" }), "抗锯齿：windows")),
            checked: activeTextLayer(doc)?.text.antiAlias === "windows",
          };

        case "type.orientation.horizontal":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { orientation: "horizontal" }), "横排")),
            checked: activeTextLayer(doc)?.text.orientation !== "vertical",
          };
        case "type.orientation.vertical":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { orientation: "vertical" }), "竖排")),
            checked: activeTextLayer(doc)?.text.orientation === "vertical",
          };
        case "type.openType.standardLigatures":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, liga: !t.text.openType.liga } }),
                "OpenType：standardLigatures",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.liga),
          };
        case "type.openType.contextualAlternates":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, calt: !t.text.openType.calt } }),
                "OpenType：contextualAlternates",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.calt),
          };
        case "type.openType.discretionaryLigatures":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, dlig: !t.text.openType.dlig } }),
                "OpenType：discretionaryLigatures",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.dlig),
          };
        case "type.openType.swash":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, swsh: !t.text.openType.swsh } }),
                "OpenType：swash",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.swsh),
          };
        case "type.openType.oldstyle":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, onum: !t.text.openType.onum } }),
                "OpenType：oldstyle",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.onum),
          };
        case "type.openType.stylisticAlternates":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, salt: !t.text.openType.salt } }),
                "OpenType：stylisticAlternates",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.salt),
          };
        case "type.openType.titlingAlternates":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, titl: !t.text.openType.titl } }),
                "OpenType：titlingAlternates",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.titl),
          };
        case "type.openType.ornaments":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, ornm: !t.text.openType.ornm } }),
                "OpenType：ornaments",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.ornm),
          };
        case "type.openType.ordinals":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, ordn: !t.text.openType.ordn } }),
                "OpenType：ordinals",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.ordn),
          };
        case "type.openType.fractions":
          return {
            run: withText((t) =>
              onCommit(
                updateText(doc, t.id, { openType: { ...t.text.openType, frac: !t.text.openType.frac } }),
                "OpenType：fractions",
              ),
            ),
            checked: Boolean(activeTextLayer(doc)?.text.openType.frac),
          };

        case "type.typeOnPath":
          return { run: withText((t) => {
            // 优先用当前钢笔路径；没有路径时按 PS 教程里的 Shift 正圆生成一条真实圆路径。
            const drawn = penPathRef.current;
            const pts =
              drawn.length >= 2
                ? samplePenPath(drawn, 12)
                : Array.from({ length: 73 }, (_, i) => {
                    const a = (i / 72) * Math.PI * 2;
                    const r = Math.max(40, t.text.settings.size * 3);
                    return {
                      x: t.text.x + r + Math.cos(a) * r,
                      y: t.text.y + r + Math.sin(a) * r,
                    };
                  });
            // 把路径栅格成「目标路径」叠加层，打开 视图 > 显示 > 目标路径 就能看到。
            const overlay = createSurface(doc.width, doc.height);
            const g = mustCtx(overlay);
            g.strokeStyle = "#4a9eff";
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y);
            g.stroke();
            onCommit(
              {
                ...updateText(doc, t.id, {
                  pathPoints: pts,
                  pathStart: 0,
                  pathUpsideDown: false,
                }),
                workPath: overlay,
              },
              "沿路径排版文字",
            );
            setToast("文字已沿路径逐字旋转排版；用「翻转路径文字」换到另一侧");
          }) };
        case "type.flipPathText":
          return { run: withText((t) => {
            if (!t.text.pathPoints?.length) {
              setToast("先执行「文字 > 沿路径排版文字」");
              return;
            }
            onCommit(
              updateText(doc, t.id, { pathUpsideDown: !t.text.pathUpsideDown }),
              "翻转路径文字",
            );
          }) };
        case "type.clearPathType":
          return { run: withText((t) => {
            if (!t.text.pathPoints?.length) {
              setToast("当前文字没有使用路径排版");
              return;
            }
            const next = updateText(doc, t.id, {
              pathPoints: undefined,
              pathUpsideDown: false,
            });
            onCommit({ ...next, workPath: undefined }, "清除路径排版");
          }) };
        case "type.createWorkPath":
          return {
            run: withText((t) => {
              // 真·工作路径：把字形轮廓描迹成文档坐标路径点列（分辨率无关、可编辑）。
              const outline = textOutlineSurface(t);
              const img = mustCtx(outline).getImageData(0, 0, outline.width, outline.height);
              const loops = traceAlphaLoops(img.data, img.width, img.height);
              if (loops.length === 0) {
                setToast("这个文字层没有可描的字形轮廓");
                return;
              }
              const shape = splitLoopsForMask(loops);
              if (shape.points.length < 3) {
                setToast("字形轮廓点不足，建不出工作路径");
                return;
              }
              const vm = newVectorMask("path", shape.points, true);
              vm.holes = shape.holes.length > 0 ? shape.holes : undefined;
              onCommit({ ...doc, workPath: outline, workPathVector: vm }, "创建工作路径");
              setToast("已按字形轮廓建立真矢量工作路径；可用「矢量蒙版 > 当前路径」套到图层");
            }),
          };
        case "type.convertToShape":
          return {
            run: withText((t) => {
              const ink = createSurface(doc.width, doc.height);
              const ictx = mustCtx(ink);
              ictx.drawImage(textOutlineSurface(t), 0, 0);
              ictx.globalCompositeOperation = "source-in";
              ictx.fillStyle = t.text.color;
              ictx.fillRect(0, 0, doc.width, doc.height);
              ictx.globalCompositeOperation = "source-over";
              onCommit(placeRaster(doc, "形状", ink), "转换为形状");
            }),
          };
        case "type.rasterizeTypeLayer":
          return {
            run: withText((t) => {
              onCommit(rasterizeTextLayer(doc, t.id), "栅格化文字");
              setToast("已栅格化，之后按普通像素层处理");
            }),
          };
        case "type.convertToParagraphText":
          return {
            run: withText((t) => onCommit(toParagraphText(doc, t.id), "转换为段落文本")),
          };
        case "type.convertToPointText":
          return {
            run: withText((t) => onCommit(toPointText(doc, t.id), "转换为点文本")),
          };
        case "type.warpText":
          return {
            run: withText((t) =>
              setWarpTextDialog({
                warp: t.text.settings.warp,
                amount: String(t.text.settings.warpAmount),
              }),
            ),
          };
        case "type.fontPreviewSize.small":
          return {
            run: () => setPrefs({ fontPreviewSize: 12 }),
            checked: prefs.fontPreviewSize === 12,
          };
        case "type.fontPreviewSize.medium":
          return {
            run: () => setPrefs({ fontPreviewSize: 20 }),
            checked: prefs.fontPreviewSize === 20,
          };
        case "type.fontPreviewSize.large":
          return {
            run: () => setPrefs({ fontPreviewSize: 28 }),
            checked: prefs.fontPreviewSize === 28,
          };
        case "type.fontPreviewSize.extraLarge":
          return {
            run: () => setPrefs({ fontPreviewSize: 36 }),
            checked: prefs.fontPreviewSize === 36,
          };
        case "type.fontPreviewSize.huge":
          return {
            run: () => setPrefs({ fontPreviewSize: 48 }),
            checked: prefs.fontPreviewSize === 48,
          };
        case "type.languageOptions.defaultFeatures":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { language: "default" }), "语言选项")),
            checked: activeTextLayer(doc)?.text.language === "default",
          };
        case "type.languageOptions.eastAsianFeatures":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { language: "eastAsian" }), "语言选项")),
            checked: activeTextLayer(doc)?.text.language === "eastAsian",
          };
        case "type.languageOptions.middleEasternFeatures":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { language: "middleEastern" }), "语言选项")),
            checked: activeTextLayer(doc)?.text.language === "middleEastern",
          };
        case "type.languageOptions.middleEasternAndSouthAsianComposer":
          return {
            run: withText((t) => onCommit(updateText(doc, t.id, { language: "mes" }), "语言选项")),
            checked: activeTextLayer(doc)?.text.language === "mes",
          };

        case "type.updateAllTextLayers":
          return {
            run: () => {
              let n = 0;
              let next = doc;
              for (const l of doc.layers) {
                if (!hasText(l)) continue;
                next = updateText(next, l.id, {});
                n += 1;
              }
              if (n === 0) {
                setToast("文档里没有文本层");
                return;
              }
              onCommit(next, "更新所有文本图层");
              setToast(`已重建 ${n} 个文本图层`);
            },
          };
        case "type.replaceAllMissingFonts":
        case "type.resolveMissingFonts": {
          const known = new Set(TEXT_FAMILIES.map((f) => f.id));
          const broken = doc.layers.filter((l) => hasText(l) && !known.has(l.text.settings.family));
          /**
           * 注意：这里是**菜单解析期**，会在每次文档变化时被调用 656 次。
           * 绝不能在这里弹提示 —— 否则任何操作都会冒一句"没有缺失字体"。
           * 用 hint 让菜单项自己变成灰的并说明原因即可。
           */
          if (broken.length === 0) return { hint: "没有缺失字体（都是内置字体族）" };
          return {
            run: () => {
              let next = doc;
              for (const l of broken) {
                next = updateTextSettings(next, l.id, { family: "sans" });
              }
              onCommit(next, "替换缺失字体");
              setToast(`已把 ${broken.length} 个文本层的字体替换为黑体`);
            },
          };
        }
        case "type.pasteLoremIpsum":
          return {
            run: () => {
              const state: TextLayerState = {
                ...defaultTextState(Math.round(doc.width * 0.12), Math.round(doc.height * 0.35)),
                content:
                  "Lorem ipsum dolor sit amet, consectetur adipiscing elit.\n" +
                  "在这里粘贴示例文字，用来试排版。",
                settings: { ...textSet, size: Math.max(14, Math.round(doc.width / 28)) },
                color: fg,
                boxWidth: Math.round(doc.width * 0.76),
              };
              onCommit(
                insertAboveActive(doc, makeTextLayer(doc.width, doc.height, state, "占位文字")),
                "粘贴 Lorem Ipsum",
              );
            },
          };
        case "type.loadDefaultTypeStyles":
          return {
            run: () => {
              const saved = prefs.typeStylesSaved;
              const builtin: Prefs["typeCharStyles"] = [
                { name: "正文", family: "sans", size: 36, letterSpacing: 0 },
                { name: "标题", family: "sans", size: 72, letterSpacing: -2 },
                { name: "宋体正文", family: "song", size: 36, letterSpacing: 1 },
                { name: "等宽代码", family: "mono", size: 28, letterSpacing: 0 },
              ];
              const builtinPara: Prefs["typeParaStyles"] = [
                { name: "正文段落", align: "left", lineHeight: 1.5, warp: "none", warpAmount: 0 },
                { name: "居中标题", align: "center", lineHeight: 1.2, warp: "none", warpAmount: 0 },
                { name: "扇形标题", align: "center", lineHeight: 1.2, warp: "arc", warpAmount: 40 },
              ];
              setPrefs({
                typeCharStyles: [...builtin, ...(saved?.char ?? [])],
                typeParaStyles: [...builtinPara, ...(saved?.para ?? [])],
              });
              setToast("已载入默认文字样式");
            },
          };
        case "type.saveDefaultTypeStyles":
          return {
            run: () => {
              setPrefs({
                typeStylesSaved: {
                  char: prefs.typeCharStyles,
                  para: prefs.typeParaStyles,
                },
              });
              setToast(
                `已把 ${prefs.typeCharStyles.length + prefs.typeParaStyles.length} 套样式存为默认`,
              );
            },
          };
        case "edit.undo":
          return canUndo
            ? { run: onUndo, hint: "Ctrl+Z" }
            : { hint: "还没有可撤销的步骤" };
        case "edit.redo":
          return canRedo
            ? { run: onRedo, hint: "Ctrl+Shift+Z" }
            : { hint: "没有可重做的步骤" };
        case "edit.cut":
          return { run: doCut, hint: hasSelection ? "Ctrl+X" : "Ctrl+X · 无选区时剪整层" };
        case "edit.copy":
          return { run: () => doCopy(false), hint: "Ctrl+C" };
        case "edit.copyMerged":
          return { run: () => doCopy(true) };
        case "edit.paste":
          return canPaste
            ? { run: doPaste, hint: "Ctrl+V" }
            : { hint: "剪贴板里还没有内容（先拷贝或剪切）" };
        case "edit.clear":
          return {
            run: doDeletePixels,
            hint: hasSelection ? "Delete" : "Delete · 无选区时清整层",
          };
        case "edit.fill":
          return {
            run: () =>
              setFillDialog({
                content: "foreground",
                color: fg,
                patternId: patternList()[0]?.id ?? "builtin:checker",
                blend: "normal",
                opacity: "100",
                preserveTransparency: false,
              }),
          };
        case "edit.stroke":
          // 描边宽度默认给 3px；选项条上的羽化值若已设，顺手沿用
          if (!hasSelection) return { hint: "需要先建立选区" };
          return hasSelection
            ? {
                run: () =>
                  setStrokeDialog({
                    width: String(Math.max(1, Math.round(selRadius) || 3)),
                    color: fg,
                    position: "center",
                    opacity: "100",
                  }),
              }
            : undefined;
        case "edit.search":
          return { run: () => setPalette(true) };
        case "edit.contentAwareFill":
          return hasSelection
            ? { run: () => setCafOpen(true) }
            : { hint: "需要先建立选区（告诉程序补哪一块）" };
        case "edit.freeTransform":
          return freeActive
            ? { run: commitFreeTransform, hint: "Enter" }
            : canTransform
              ? { run: beginFreeTransform, hint: "Ctrl+T" }
              : { hint: "当前图层不能变换（调整层 / 图层组 / 已锁定）" };
        case "edit.transform.rotate90Cw":
          return { run: () => onCommit(rotateLayerQuarter(doc, 90), "图层旋转 90°（顺时针）") };
        case "edit.transform.rotate90Ccw":
          return { run: () => onCommit(rotateLayerQuarter(doc, 270), "图层旋转 90°（逆时针）") };
        case "edit.transform.rotate180":
          return canTransform
            ? { run: () => onCommit(rotateLayerHalf(doc), zh.menu.rotateHalf) }
            : { hint: "当前图层不能变换（调整层 / 图层组 / 已锁定）" };
        case "edit.transform.flipHorizontal":
          return canTransform
            ? { run: () => onCommit(flipLayer(doc, "h"), zh.menu.flipH) }
            : { hint: "当前图层不能变换（调整层 / 图层组 / 已锁定）" };
        case "edit.transform.flipVertical":
          return canTransform
            ? { run: () => onCommit(flipLayer(doc, "v"), zh.menu.flipV) }
            : { hint: "当前图层不能变换（调整层 / 图层组 / 已锁定）" };
        case "edit.keyboardShortcuts":
        case "window.workspace.keyboardShortcuts":
          return { run: () => setModal("shortcuts") };
        case "edit.preferences.general":
          return { run: () => setPrefsOpen(true) };
        case "edit.preferences.personal":
          return { run: () => { setPrefsPage("personal"); setPrefsOpen(true); } };
        case "edit.preferences.integrations":
          return { run: () => { setPrefsPage("integrations"); setPrefsOpen(true); } };
        case "edit.preferences.interface":
          return { run: () => { setPrefsPage("interface"); setPrefsOpen(true); } };
        case "edit.preferences.workspace":
          return { run: () => { setPrefsPage("workspace"); setPrefsOpen(true); } };
        case "edit.preferences.tools":
          return { run: () => { setPrefsPage("tools"); setPrefsOpen(true); } };
        case "edit.preferences.historyLog":
          return { run: () => { setPrefsPage("historyLog"); setPrefsOpen(true); } };
        case "edit.preferences.fileHandling":
          return { run: () => { setPrefsPage("fileHandling"); setPrefsOpen(true); } };
        case "edit.preferences.export":
          return { run: () => { setPrefsPage("export"); setPrefsOpen(true); } };
        case "edit.preferences.performance":
          return { run: () => { setPrefsPage("performance"); setPrefsOpen(true); } };
        case "edit.preferences.scratchDisks":
          return { run: () => { setPrefsPage("scratchDisks"); setPrefsOpen(true); } };
        case "edit.preferences.cursors":
          return { run: () => { setPrefsPage("cursors"); setPrefsOpen(true); } };
        case "edit.preferences.transparencyAndGamut":
          return { run: () => { setPrefsPage("transparencyAndGamut"); setPrefsOpen(true); } };
        case "edit.preferences.unitsAndRulers":
          return { run: () => { setPrefsPage("unitsAndRulers"); setPrefsOpen(true); } };
        case "edit.preferences.guidesGridAndSlices":
          return { run: () => { setPrefsPage("guidesGridAndSlices"); setPrefsOpen(true); } };
        case "edit.preferences.plugIns":
          return { run: () => { setPrefsPage("plugIns"); setPrefsOpen(true); } };
        case "edit.preferences.type":
          return { run: () => { setPrefsPage("type"); setPrefsOpen(true); } };
        case "edit.preferences.enhancedControls":
          return { run: () => { setPrefsPage("enhancedControls"); setPrefsOpen(true); } };
        case "edit.preferences.rawDefaults":
          return { run: () => { setPrefsPage("rawDefaults"); setPrefsOpen(true); } };
        case "edit.preferences.cameraRaw":
          return { run: () => { setPrefsPage("rawDefaults"); setPrefsOpen(true); } };

        /* ---------------------------------------------------------- 图像 */
        // 反相 / 去色 / 均衡是 PS 传统的一键烙印；其余弹出式调整
        // 统一落到「新建调整图层」—— 参数随时可回改，比一次性烙死更强
        case "image.adjustments.brightnessContrast":
          return adjustLayer("bc");
        case "image.adjustments.levels":
          return adjustLayer("levels");
        case "image.adjustments.curves":
          return adjustLayer("curves");
        case "image.adjustments.exposure":
          return adjustLayer("exposure");
        case "image.adjustments.vibrance":
          return adjustLayer("vibrance");
        case "image.adjustments.hueSaturation":
          return adjustLayer("huesat");
        case "image.adjustments.colorBalance":
          return adjustLayer("colorbalance");
        case "image.adjustments.blackWhite":
          return adjustLayer("blackwhite");
        case "image.adjustments.photoFilter":
          return adjustLayer("photofilter");
        case "image.adjustments.channelMixer":
          return adjustLayer("channelmixer");
        case "image.adjustments.colorLookup":
          return adjustLayer("colorlookup");
        case "image.adjustments.invert":
          return { run: () => doAdjust(zh.menu.adjustInvert, preset("invert")), hint: "Ctrl+I" };
        case "image.adjustments.posterize":
          return adjustLayer("posterize");
        case "image.adjustments.threshold":
          return adjustLayer("threshold");
        case "image.adjustments.gradientMap":
          return adjustLayer("gradientmap");
        case "image.adjustments.selectiveColor":
          return adjustLayer("selectivecolor");
        case "image.adjustments.variations":
          return adjustLayer("variations");
        case "image.adjustments.shadowsHighlights":
          return adjustLayer("shadowhighlight");
        case "image.adjustments.hdrToning":
          return adjustLayer("hdtoning");
        case "image.adjustments.desaturate":
          return { run: () => doAdjust(zh.menu.adjustGray, preset("bw")), hint: "Ctrl+Shift+U" };
        case "image.adjustments.matchColor":
          return adjustLayer("matchcolor");
        case "image.adjustments.replaceColor":
          return adjustLayer("replacecolor");
        case "image.adjustments.equalize":
          return { run: () => doAdjust(adjustDef("equalize").label, preset("equalize")) };
        case "image.autoTone":
          return { run: () => doAuto("tone", zh.menu.autoTone) };
        case "image.autoContrast":
          return { run: () => doAuto("contrast", zh.menu.autoContrast) };
        case "image.autoColor":
          return { run: () => doAuto("color", zh.menu.autoColor) };
        case "image.imageSize":
          return { run: () => setSizeDialog("image"), hint: "Ctrl+Alt+I" };
        case "image.canvasSize":
          return { run: () => setSizeDialog("canvas"), hint: "Ctrl+Alt+C" };
        case "image.duplicate":
          return { run: duplicateImage };
        case "image.crop":
          return {
            run: () => {
              setToolChoice("crop");
              setToast(zh.menu.cropReady);
            },
          };
        case "image.trim":
          return { run: () => setTrimOpen(true) };
        /* ------------------------ 第九批：颜色模式 / 应用图像 / 测量 */
        case "image.mode.bitmap":
          return { run: () => setImageOps("bitmap") };
        case "image.mode.duotone":
          return { run: () => setImageOps("duotone") };
        case "image.mode.indexedColor":
          return { run: () => setImageOps("indexed") };
        case "image.mode.cmyk":
          return { run: () => setImageOps("cmyk") };
        case "image.mode.lab":
          return { run: () => setImageOps("lab") };
        case "image.mode.multichannel":
          return {
            run: () => onCommit(setColorMode(doc, "multichannel"), "多通道"),
          };
        case "image.mode.bits8":
          return {
            run: () => {
              onCommit({ ...doc, bitsPerChannel: 8 }, "8 位/通道");
              setToast("已切到 8 位/通道");
            },
            checked: (doc.bitsPerChannel ?? 8) === 8,
          };
        case "image.mode.bits16":
          return {
            run: () => {
              onCommit({ ...doc, bitsPerChannel: 16 }, "16 位/通道");
              setToast("已切到 16 位/通道（渲染按 8 位输出）");
            },
            checked: doc.bitsPerChannel === 16,
          };
        case "image.mode.bits32":
          return {
            run: () => {
              onCommit({ ...doc, bitsPerChannel: 32 }, "32 位/通道");
              setToast("已切到 32 位/通道（渲染按 8 位输出）");
            },
            checked: doc.bitsPerChannel === 32,
          };
        case "image.mode.colorTable":
          return { run: () => setImageOps("colorTable") };
        case "image.revealAll":
          return { run: () => onCommit(revealAll(doc), "显示全部") };
        case "image.applyImage":
          return { run: () => setImageOps("applyImage") };
        case "image.frequencySeparation":
          return { run: () => setImageOps("frequencySeparation") };
        case "image.variables.define":
          return { run: () => setImageOps("variables") };
        case "image.variables.dataSets":
          return { run: () => setImageOps("dataSets") };
        case "image.applyDataSet":
          return { run: () => setImageOps("applyDataSet") };
        case "image.trap":
          return { run: () => setImageOps("trap") };
        case "image.analysis.setMeasurementScale":
          return { run: () => setImageOps("measureScale") };
        case "image.analysis.selectDataPoints":
          return { run: () => setImageOps("dataPoints") };
        case "image.analysis.recordMeasurements":
          return { run: () => setImageOps("recordMeasurements") };
        case "image.analysis.placeScaleMarker":
          return { run: () => setImageOps("placeScaleMarker") };
        case "image.analysis.rulerTool":
          return {
            run: () => {
              setToolChoice("ruler");
              setToast("标尺工具：在画面上拖一段即可量距离与角度");
            },
          };
        case "image.analysis.countTool":
          return {
            run: () => {
              setToolChoice("count");
              setToast("计数工具：单击画面打编号点");
            },
          };
        case "image.mode.grayscale":
          return { run: () => onCommit(grayscaleDocument(doc), zh.menu.grayscale) };
        case "image.mode.rgb": {
          const isRgb = !doc.colorMode || doc.colorMode === "rgb";
          return {
            run: () => {
              const next = toRgbDocument(doc);
              if (next === doc) { setToast(zh.menu.alreadyRgb); return; }
              onCommit(next, zh.menu.rgbColor);
              setToast(zh.menu.toRgb);
            },
            checked: isRgb,
          };
        }
        case "image.imageRotation.180":
          return { run: () => onCommit(rotateDocument(doc, 180), "旋转 180°") };
        case "image.imageRotation.90cw":
          return { run: () => onCommit(rotateDocument(doc, 90), zh.menu.rotateDocCw) };
        case "image.imageRotation.90ccw":
          return { run: () => onCommit(rotateDocument(doc, 270), zh.menu.rotateDocCcw) };
        case "image.imageRotation.flipCanvasHorizontal":
          return { run: () => onCommit(flipDocument(doc, "h"), zh.menu.flipCanvasH) };
        case "image.imageRotation.flipCanvasVertical":
          return { run: () => onCommit(flipDocument(doc, "v"), zh.menu.flipCanvasV) };
        case "image.calculations":
          // 计算：任意图层的原色 / 灰度 / Alpha 通道两两运算，不再要求两个已存通道
          return { run: () => setCalcOpen(true) };

        /* ---------------------------------------------------------- 选择 */
        case "select.editInQuickMaskMode":
          return { run: () => toggleQuickMask(), hint: "Q" };
        case "select.selectAndMask":
          return hasSelection
            ? { run: () => setRefineOpen(true) }
            : { run: () => setToast(zh.dialog.refineEdgeEmpty) };

        /* ---------------------------------------------------------- 图层 */
        case "layer.new.layer":
          return {
            run: () => onCommit(addLayer(doc), zh.menu.newLayer),
            hint: "Ctrl+Shift+N",
          };
        case "layer.newFillLayer.solidColor":
          return { run: () => onCommit(addFillLayer(doc, fg), zh.menu.fillLayer) };
        case "layer.renameLayer": {
          const layer = doc.layers[at];
          return layer
            ? { run: () => setRenameDialog({ id: layer.id, name: layer.name }) }
            : undefined;
        }
        case "layer.new.group": {
          // PS 的「新建组」是空组；「图层编组」才是把选中图层包起来。
          const n = doc.layers.filter((l) => l.kind === "group").length + 1;
          return {
            run: () =>
              onCommit(
                insertAboveActive(doc, createGroupLayer(`组 ${n}`)),
                "新建组",
              ),
          };
        }
        case "layer.groupLayers":
          return { run: () => onCommit(groupLayers(doc), zh.menu.group), hint: "Ctrl+G" };
        case "layer.new.layerViaCopy":
          return hasSelection
            ? { run: () => onCommit(layerViaCopy(doc), zh.menu.layerViaCopy) }
            : undefined;
        case "layer.new.layerViaCut":
          return hasSelection
            ? { run: () => onCommit(layerViaCut(doc), zh.menu.layerViaCut) }
            : undefined;
        case "layer.duplicate":
          return {
            run: () => onCommit(duplicateLayer(doc), zh.menu.duplicateLayer),
            hint: "Ctrl+J",
          };
        /* 图层右键「直接调整此层」：剪贴调整层只作用于该层，活动层不动。
           右键时 openLayerMenu 已把层 id 存进 ctxLayerIdRef。 */
        case "layer.adjust.levels":
        case "layer.adjust.curves":
        case "layer.adjust.huesat":
        case "layer.adjust.vibrance":
        case "layer.adjust.bc":
        case "layer.adjust.blackwhite": {
          const kind = id.slice("layer.adjust.".length) as AdjustId;
          const targetId = ctxLayerIdRef.current;
          return {
            run: () => {
              setAdjustFxTarget(targetId);
              setAdjustFx(kind);
            },
          };
        }
        case "layer.delete":
          return {
            run: () => {
              const many = doc.selectedLayerIds ?? [];
              if (many.length > 1) {
                onCommit(removeLayers(doc, many), `删除 ${many.length} 个图层`);
                return;
              }
              onCommit(removeLayer(doc), zh.menu.deleteLayer);
            },
          };
        case "layer.delete.hiddenLayers":
          return doc.layers.some((l) => !l.visible)
            ? { run: () => onCommit(deleteHiddenLayers(doc), zh.menu.deleteHidden) }
            : undefined;
        case "layer.quickExportAsPng":
          return doc.layers[at]?.kind === "pixel" ? { run: doExportLayerPng } : undefined;
        case "layer.exportAs": {
          const layer = doc.layers[at];
          return layer?.kind === "pixel"
            ? { run: () => setLayerExportId(layer.id) }
            : undefined;
        }
        case "layer.stampVisible":
          return { run: () => onCommit(stampVisible(doc), "盖印可见图层") };
        case "layer.retouch.observationGroup":
          return {
            run: () => onCommit(setupRetouch(doc, "observationGroup"), "建立观察组"),
          };
        case "layer.retouch.neutralGray":
          return {
            run: () => onCommit(setupRetouch(doc, "neutralGray"), "建立 50% 中性灰柔光层"),
          };
        case "layer.retouch.doubleCurve":
          return {
            run: () => onCommit(setupRetouch(doc, "doubleCurve"), "建立双曲线减淡加深层"),
          };
        case "layer.retouch.fullDodgeBurn":
          return {
            run: () => onCommit(setupRetouch(doc, "fullDodgeBurn"), "搭建完整减淡加深工作流"),
          };
        case "layer.mergeVisible":
          return doc.layers.some((l) => l.visible)
            ? { run: () => onCommit(mergeVisible(doc), zh.menu.mergeVisible) }
            : undefined;
        case "layer.layerMask.addReveal":
        case "layer.layerMask.add":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask
            ? { run: () => onCommit(addMask(doc, "reveal"), zh.menu.addMask) }
            : undefined;
        /* 渐变蒙版：一次点击就给当前层挂一张「中间露、四周藏」的蒙版，
           调整层与普通层都能用 —— 这是 PS 里做局部调整最常用的手法。 */
        case "layer.layerMask.radialGradient":
        case "layer.layerMask.linearGradient": {
          const l = doc.layers[at];
          if (!l || l.kind === "group") return undefined;
          const shape = id === "layer.layerMask.radialGradient" ? "radial" : "linear";
          return {
            run: () =>
              onCommit(
                applyGradientMask(doc, l.id, shape),
                shape === "radial" ? "渐变蒙版：径向" : "渐变蒙版：线性",
              ),
          };
        }
        case "layer.layerMask.revealAll":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask
            ? { run: () => onCommit(addMask(doc, "reveal"), zh.menu.addMask) }
            : undefined;
        case "layer.layerMask.hideAll":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask
            ? { run: () => onCommit(addMask(doc, "hide"), zh.menu.maskHideAll) }
            : undefined;
        case "layer.layerMask.addSelection":
        case "layer.layerMask.revealSelection":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask && hasSelection
            ? { run: () => onCommit(addMaskFromSelection(doc), zh.menu.addMask) }
            : undefined;
        case "layer.layerMask.hideSelection":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask && hasSelection
            ? {
                run: () =>
                  onCommit(invertMask(addMaskFromSelection(doc)), zh.menu.maskHideSelection),
              }
            : undefined;
        case "layer.layerMask.fromTransparency":
          return (doc.layers[at]?.kind === "pixel" || doc.layers[at]?.kind === "adjust") && !doc.layers[at]?.mask
            ? { run: () => onCommit(addMaskFromTransparency(doc), zh.menu.addMask) }
            : undefined;
        case "layer.layerMask.toggle":
        case "layer.layerMask.enabled":
          return doc.layers[at]?.mask
            ? { run: () => onCommit(toggleMaskActive(doc), zh.menu.maskToggle), checked: !!doc.layers[at]?.maskActive }
            : undefined;
        case "layer.layerMask.delete":
          return doc.layers[at]?.mask
            ? { run: () => onCommit(removeMask(doc), zh.menu.maskDelete) }
            : undefined;
        case "layer.layerMask.apply":
          return doc.layers[at]?.mask && doc.layers[at]?.maskActive
            ? { run: () => onCommit(applyMask(doc), zh.menu.maskApply) }
            : undefined;
        case "edit.skyReplace": {
          const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
          if (!cur || cur.kind !== "pixel" || cur.locked) return undefined;
          return {
            run: () => setSkyTarget({ surface: cloneSurface(cur.surface), name: cur.name }),
          };
        }
        case "filter.neuralFilters": {
          const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
          if (!cur || cur.kind !== "pixel" || cur.locked) return undefined;
          return {
            run: () => setNeuralTarget({ surface: cloneSurface(cur.surface), name: cur.name }),
          };
        }
        case "layer.textureFit": {
          const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
          // 纹理要落在像素上：调整层/组/锁定的层没有可贴的表面
          if (!cur || cur.kind !== "pixel" || cur.locked) return undefined;
          return {
            run: () =>
              setTextureTarget({
                surface: cloneSurface(cur.surface),
                name: cur.name,
              }),
          };
        }
        case "layer.clipping.toggle": {
          const cur = doc.layers[at];
          return cur && cur.kind !== "adjust"
            ? {
                run: () => onCommit(toggleClip(doc), zh.menu.clippingToggle),
                checked: !!cur.clip,
              }
            : undefined;
        }
        case "layer.createClippingMask": {
          const cur = doc.layers[at];
          if (!cur || cur.kind === "adjust" || at <= 0) return undefined;
          if (cur.clip) return { hint: "这一层已经是剪贴蒙版" };
          return {
            run: () =>
              onCommit(
                updateLayer(doc, cur.id, { clip: true }),
                "创建剪贴蒙版",
              ),
            hint: "Alt+点击图层之间也可创建",
          };
        }
        case "layer.releaseClippingMask": {
          const cur = doc.layers[at];
          if (!cur || !cur.clip) return { hint: "这一层不是剪贴蒙版" };
          return {
            run: () =>
              onCommit(
                updateLayer(doc, cur.id, { clip: false }),
                "释放剪贴蒙版",
              ),
          };
        }
        case "layer.layerStyle.copy":
        case "layer.layerStyle.copyLayerStyle":
          return doc.layers[at]?.styles?.length ? { run: () => copyLayerStyle(doc) } : undefined;
        case "layer.layerStyle.paste":
        case "layer.layerStyle.pasteLayerStyle":
          return { run: () => onCommit(pasteLayerStyle(doc), zh.menu.stylePaste) };
        case "layer.layerStyle.clear":
          return doc.layers[at]?.styles?.length
            ? { run: () => onCommit(clearLayerStyle(doc), zh.menu.styleClear) }
            : undefined;
        case "layer.layerStyle.dropShadow":
          return layerStyleMenu("dropshadow");
        case "layer.layerStyle.innerShadow":
          return layerStyleMenu("innershadow");
        case "layer.layerStyle.outerGlow":
          return layerStyleMenu("outerglow");
        case "layer.layerStyle.innerGlow":
          return layerStyleMenu("innerglow");
        case "layer.layerStyle.stroke":
          return layerStyleMenu("stroke");
        case "layer.layerStyle.colorOverlay":
          return layerStyleMenu("coloroverlay");
        case "layer.layerStyle.hideAllEffects": {
          const layer = doc.layers[at];
          if (!layer?.styles?.length) return undefined;
          const off = layer.styles.map((s) => ({ ...s, enabled: false }));
          return {
            run: () => onCommit(updateLayer(doc, layer.id, { styles: off }), zh.menu.styleHideAll),
          };
        }
        case "layer.mergeLayers":
          return mergeOk
            ? { run: () => onCommit(mergeDown(doc), zh.menu.mergeDown) }
            : undefined;
        case "layer.flattenImage":
          return {
            run: () => {
              // 纯像素层文档优先走 WebGPU 拼合，其余情况静默回退 Canvas2D
              void flattenImageBestEffort(doc).then(({ doc: next, gpu }) => {
                // 用户可能在 GPU 计算期间继续编辑；旧快照绝对不能整体覆盖新文档。
                if (latestDocRef.current !== doc) return;
                onCommit(next, zh.menu.flatten);
                if (gpu) setToast(zh.editor.gpuFlattenDone);
              });
            },
          };
        case "layer.ungroupLayers":
          return doc.layers[at]?.kind === "group"
            ? { run: () => onCommit(ungroupLayers(doc), zh.menu.ungroup) }
            : undefined;
        case "layer.arrange.bringForward":
          return canShiftLayer(doc, 1)
            ? { run: () => onCommit(moveLayer(doc, 1), zh.menu.moveLayerUp) }
            : undefined;
        case "layer.arrange.sendBackward":
          return canShiftLayer(doc, -1)
            ? { run: () => onCommit(moveLayer(doc, -1), zh.menu.moveLayerDown) }
            : undefined;
        case "layer.arrange.bringToFront":
          return canShiftLayer(doc, 1) ? { run: () => moveLayerToEdge(1) } : undefined;
        case "layer.arrange.sendToBack":
          return canShiftLayer(doc, -1) ? { run: () => moveLayerToEdge(-1) } : undefined;
        case "layer.arrange.reverse":
          return doc.layers.length > 1
            ? { run: () => onCommit(reverseLayerOrder(doc), zh.menu.reverseLayers) }
            : undefined;
        case "layer.newAdjustmentLayer.brightnessContrast":
          return adjustLayer("bc");
        case "layer.newAdjustmentLayer.levels":
          return adjustLayer("levels");
        case "layer.newAdjustmentLayer.curves":
          return adjustLayer("curves");
        case "layer.newAdjustmentLayer.exposure":
          return adjustLayer("exposure");
        case "layer.newAdjustmentLayer.hueSaturation":
          return adjustLayer("hs");
        case "layer.newAdjustmentLayer.colorBalance":
          return adjustLayer("colorbalance");
        case "layer.newAdjustmentLayer.blackWhite":
          return adjustLayer("blackwhite");
        case "layer.newAdjustmentLayer.photoFilter":
          return adjustLayer("photofilter");
        case "layer.newAdjustmentLayer.channelMixer":
          return adjustLayer("channelmixer");
        case "layer.newAdjustmentLayer.invert":
          return adjustLayer("invert");
        case "layer.newAdjustmentLayer.posterize":
          return adjustLayer("posterize");
        case "layer.newAdjustmentLayer.threshold":
          return adjustLayer("threshold");
        case "layer.newAdjustmentLayer.gradientMap":
          return adjustLayer("gradientmap");
        case "layer.newAdjustmentLayer.vibrance":
          return adjustLayer("vibrance");
        case "layer.newAdjustmentLayer.selectiveColor":
          return adjustLayer("selectivecolor");
        case "layer.newAdjustmentLayer.variations":
          return adjustLayer("variations");
        case "layer.newAdjustmentLayer.colorLookup":
          return adjustLayer("colorlookup");
        case "layer.newAdjustmentLayer.shadowsHighlights":
          return adjustLayer("shadowhighlight");
        case "layer.newAdjustmentLayer.hdrToning":
          return adjustLayer("hdtoning");
        case "layer.newAdjustmentLayer.matchColor":
          return adjustLayer("matchcolor");
        case "layer.newAdjustmentLayer.replaceColor":
          return adjustLayer("replacecolor");
        case "layer.newAdjustmentLayer.equalize":
          return adjustLayer("equalize");
        case "layer.newAdjustmentLayer.cameraRaw":
          return adjustLayer("cameraraw");

        /* ---------------------------------------------------------- 选择 */
        case "select.saveSelection":
          // 把当前选区存成 Alpha 通道，没有选区时给提示（不弹空对话框）
          return hasSelection
            ? { run: () => setSaveSelOpen(true) }
            : { run: () => setToast(zh.dialog.channelSaveEmpty) };
        case "select.loadSelection":
          // 载入选区需要至少一个 Alpha 通道；挑张猫图前常先存一个，所以这里拦一下
          return alphaChannelsOf(doc).length > 0
            ? { run: () => setLoadSelOpen(true) }
            : { run: () => setToast(zh.dialog.channelLoadEmpty) };
        case "select.all":
          return { run: doSelectAll };
        case "select.deselect":
          return hasSelection ? { run: doDeselect } : undefined;
        case "select.inverse":
          return { run: doInvert };
        case "select.modify.feather":
          return hasSelection ? { run: doFeather, hint: `${selRadius} px` } : undefined;
        case "select.modify.expand":
          return hasSelection ? { run: doExpand, hint: `+${selRadius} px` } : undefined;
        case "select.modify.contract":
          return hasSelection ? { run: doContract, hint: `-${selRadius} px` } : undefined;
        case "select.modify.border":
          return hasSelection ? { run: doBorder, hint: `±${selRadius} px` } : undefined;
        case "select.modify.smooth":
          return hasSelection ? { run: doSmooth, hint: `${selRadius} px` } : undefined;
        case "select.similar":
          return hasSelection ? { run: doSimilar, hint: `±${tolerance}` } : undefined;
        case "select.reselect":
          return !hasSelection && lastSelectionRef.current
            ? {
                run: () =>
                  onCommit(
                    setSelection(doc, cloneSelection(lastSelectionRef.current!)),
                    zh.selection.reselected,
                  ),
              }
            : undefined;
        case "select.allLayers":
          return {
            run: () =>
              onCommit(
                setLayerSelection(doc, doc.layers.map((l) => l.id)),
                "选择所有图层",
              ),
          };
        case "select.deselectLayers":
          return { run: () => onCommit(setLayerSelection(doc, []), "取消选择图层") };
        case "select.findLayers":
          return { run: () => setFindQuery("") };
        case "select.isolateLayers":
          return { run: () => onCommit(isolateLayers(doc), "隔离图层") };
        case "select.convertToShape": {
          if (!doc.selection) return undefined;
          const box = selectionBounds(doc.selection);
          if (!box) return undefined;
          return {
            run: () => {
              // 用前景色铺满整层，再按选区裁掉 —— 得到与选区轮廓一致的形状
              const ink = createSurface(doc.width, doc.height);
              const ictx = mustCtx(ink);
              ictx.fillStyle = fg;
              ictx.fillRect(0, 0, doc.width, doc.height);
              const shaped = applySelection(ink, doc.selection ?? null);
              onCommit(placeRaster(doc, "形状", shaped), "选区转形状");
            },
          };
        }
        case "select.grow":
          if (!doc.selection || !hasSelection) return undefined;
          return {
            run: () => {
              const act = activeLayer(doc);
              if (!act || act.kind !== "pixel") {
                setError(zh.selection.noPixelLayer);
                return;
              }
              const next = growByColor(doc.selection!, act.surface, tolerance);
              if (!next) {
                setError(zh.selection.grownEmpty);
                return;
              }
              onCommit(setSelection(doc, next), zh.selection.grown);
            },
          };
        case "select.colorRange": {
          if (!activeLayer(doc)) return undefined;
          // 真对话框：吸管取样、容差预览、Shift/Alt 加减选。整图扫描放进对话框。
          return { run: () => setColorRangeOpen(true) };
        }
        case "select.subject": {
          const subLayer = activeLayer(doc);
          if (!subLayer || subLayer.kind !== "pixel") return undefined;
          return {
            run: () => {
              setToast(zh.selection.subjectBusy);
              void computeSubjectMask(subLayer).then((full) => {
                if (latestDocRef.current !== doc) return;
                if (!full || isSelectionEmpty(full)) {
                  setError(zh.selection.subjectEmpty);
                  return;
                }
                onCommit(
                  setSelection(doc, smoothSelection(full, 2)),
                  zh.selection.subject,
                );
                full.width = 0;
                full.height = 0;
              });
            },
          };
        }
        case "select.sky": {
          const skyLayer = activeLayer(doc);
          if (!skyLayer || skyLayer.kind !== "pixel") return undefined;
          return {
            run: () => {
              setToast("正在识别天空…（小图计算，不会卡住）");
              window.setTimeout(() => {
                if (latestDocRef.current !== doc) return;
                const next = scaledMask(skyLayer, (small) => skyRobustMask(small));
                if (!next || isSelectionEmpty(next)) {
                  setError(zh.selection.skyEmpty);
                  return;
                }
                onCommit(setSelection(doc, featherSelection(next, 2)), zh.selection.sky);
              }, 24);
            },
          };
        }
        case "select.focusArea": {
          const foLayer = activeLayer(doc);
          if (!foLayer || foLayer.kind !== "pixel") return undefined;
          // focusMask 要 readPixels 整层（24MP 上是几十 MB 的读取），解析期绝不能跑
          return {
            run: () => {
              setToast("正在识别焦点区域…");
              window.setTimeout(() => {
                if (latestDocRef.current !== doc) return;
                const next = scaledMask(foLayer, (small) => focusMask(small, 24));
                if (!next || isSelectionEmpty(next)) {
                  setError(zh.selection.focusEmpty);
                  return;
                }
                onCommit(setSelection(doc, next), zh.selection.focus);
              }, 24);
            },
          };
        }
        case "select.transformSelection":
          // 变换选区 = 把自由变换框开在选区上（PhotoCraft 同名行为）
          return hasSelection && canTransform ? { run: () => beginFreeTransform() } : undefined;
        case "layer.layerMask.addToSelection":
        case "layer.layerMask.subtractFromSelection":
        case "layer.layerMask.intersectSelection": {
          const layer = doc.layers[at];
          if (!layer?.mask) return undefined;
          const mask = cloneSelection(layer.mask);
          // 加选 = sel ∪ mask；减选 = sel ∩ ¬mask；交选 = sel ∩ mask
          if (id === "layer.layerMask.addToSelection") {
            return {
              run: () =>
                onCommit(
                  setSelection(doc, combineSelection(doc.selection, mask, "add")),
                  zh.selection.masked,
                ),
            };
          }
          if (id === "layer.layerMask.subtractFromSelection") {
            return {
              run: () =>
                onCommit(
                  setSelection(
                    doc,
                    combineSelection(doc.selection, invertSelection(mask), "intersect"),
                  ),
                  zh.selection.masked,
                ),
            };
          }
          return {
            run: () =>
              onCommit(
                setSelection(doc, combineSelection(doc.selection, mask, "intersect")),
                zh.selection.masked,
              ),
          };
        }

        /* ---------------------------------------------------------- 滤镜 */
        case "filter.cameraRaw":
          return { run: () => setCameraRawOpen(true) };
        case "filter.filterGallery":
          return { run: () => setGallery(true) };
        case "filter.liquify":
          return { run: () => setLiquify(true) };

        /* ---------------------------------------------------------- 视图 */
        case "view.zoomIn":
          return { run: () => zoom(scale * ZOOM_STEP) };
        case "view.zoomOut":
          return { run: () => zoom(scale / ZOOM_STEP) };
        case "view.fitOnScreen":
          return { run: fit };
        case "view.resetView":
          return {
            run: () => {
              // 重置视图 = 旋转归零 + 适配窗口，不能只是再 fit 一次。
              setViewRotation(0);
              fit();
            },
            hint: "旋转归零并适配窗口",
          };
        case "view.actualPixels":
          return { run: () => zoom(1) };
        case "view.twoHundredPercent":
          return { run: () => zoom(2) };
        case "view.fillScreen":
          return { run: fillScreen };
        case "view.rulers":
          return { run: () => setShowRulers((v) => !v), checked: showRulers };
        case "view.show.grid":
          return { run: () => setShowGrid((v) => !v), checked: showGrid };
        case "view.show.guides":
          return { run: () => setShowGuides((v) => !v), checked: showGuides };
        case "view.show.pixelGrid":
          return { run: () => setShowPixelGrid((v) => !v), checked: showPixelGrid };
        case "view.extras":
          return { run: () => setExtras((v) => !v), checked: extras };
        case "view.lockGuides":
          return { run: () => setGuidesLocked((v) => !v), checked: guidesLocked };
        case "view.clearGuides":
          return {
            run: () => {
              setGuides({ x: [], y: [] });
              setToast("参考线已清除");
            },
          };
        case "view.snap":
          return { run: () => setSnapOn((v) => !v), checked: snapOn };
        case "view.snapTo.guides":
          return { run: () => setSnapGuides((v) => !v), checked: snapGuides };
        case "view.snapTo.grid":
          return { run: () => setSnapGrid((v) => !v), checked: snapGrid };
        case "view.snapTo.documentBounds":
          return { run: () => setSnapBounds((v) => !v), checked: snapBounds };
        case "view.snapTo.all":
          return {
            run: () => {
              setSnapOn(true);
              setSnapGuides(true);
              setSnapGrid(true);
              setSnapBounds(true);
              setSnapLayers(true);
              setSnapSlices(true);
            },
            checked: snapOn && snapGuides && snapGrid && snapBounds && snapLayers && snapSlices,
          };
        case "view.show.all":
          return {
            run: () => {
              setExtras(true);
              setShowGrid(true);
              setShowGuides(true);
              setShowCanvasGuides(true);
              setShowArtboardGuides(true);
              setShowSelectionEdges(true);
              setShowBrushPreview(true);
              setShowSlicesOverlay(true);
              setShowCountersOverlay(true);
              setShowNotes(true);
              setShowTargetPath(true);
              setShowPixelGrid(true);
              setShowLayerEdges(true);
              setShowWarpMesh(true);
              setShowWarpPins(true);
              setSmartGuides(true);
            },
            checked: extras && showGrid && showGuides && showSelectionEdges && showBrushPreview,
          };
        case "view.show.none":
          return {
            run: () => {
              setExtras(false);
              setShowGrid(false);
              setShowGuides(false);
              setShowCanvasGuides(false);
              setShowArtboardGuides(false);
              setShowSelectionEdges(false);
              setShowBrushPreview(false);
              setShowSlicesOverlay(false);
              setShowCountersOverlay(false);
              setShowNotes(false);
              setShowTargetPath(false);
              setShowPixelGrid(false);
              setShowLayerEdges(false);
              setShowWarpMesh(false);
              setShowWarpPins(false);
              setSmartGuides(false);
            },
            checked: !extras && !showGrid && !showGuides && !showSelectionEdges && !showBrushPreview,
          };
        case "view.newGuide":
          return {
            run: () => {
              setShowRulers(true);
              setGuideDialog({ axis: "y", pos: String(Math.round(docH / 2)) });
            },
          };
        case "view.newGuideLayout":
          return {
            run: () =>
              setLayoutDialog({
                cols: "3",
                rows: "3",
                colGutter: "20",
                rowGutter: "20",
                margin: "0",
                clear: true,
              }),
          };
        case "view.newGuidesFromShape":
          return {
            run: () => {
              const b = selectionBounds(doc.selection);
              if (!b) {
                setToast(zh.dialog.guideFromShapeEmpty);
                return;
              }
              const xs = [b.x, b.x + b.width - 1];
              const ys = [b.y, b.y + b.height - 1];
              setGuides((gv) => ({ x: [...gv.x, ...xs], y: [...gv.y, ...ys] }));
              setExtras(true);
              setShowGuides(true);
              setToast(zh.dialog.guideFromShapeDone);
            },
          };
        case "view.show.smartGuides":
          return { run: () => setSmartGuides((v) => !v), checked: smartGuides };

        /* ---------------------------------------------------------- 窗口 */
        case "window.panel.color":
          return { run: () => toggleDock("color"), checked: dockOpen.color };
        case "window.panel.properties":
          return { run: () => toggleDock("props"), checked: dockOpen.props };
        case "window.panel.layers":
          return { run: () => toggleDock("layers"), checked: dockOpen.layers };
        case "window.panel.history":
          return { run: () => toggleDock("history"), checked: dockOpen.history };
        case "window.panel.navigator":
          return { run: () => toggleDock("navigator"), checked: dockOpen.navigator };
        case "window.panel.histogram":
          return { run: () => toggleDock("histogram"), checked: dockOpen.histogram };
        case "window.panel.scopes":
          return { run: () => toggleDock("scopes"), checked: dockOpen.scopes };
        case "window.panel.brushSettings":
          return {
            run: () => setBrushPanelOpen((v) => !v),
            checked: brushPanelOpen,
          };
        case "window.workspace.essentials":
          return { run: () => pickWorkspace("essentials"), checked: (prefs.activeWorkspace ?? "基本功能") === "基本功能" };
        case "window.workspace.photography":
          return { run: () => pickWorkspace("photography"), checked: prefs.activeWorkspace === "摄影" };
        case "window.workspace.painting":
          return { run: () => pickWorkspace("painting"), checked: prefs.activeWorkspace === "绘画" };
        case "window.workspace.pixelArt":
          return { run: () => pickWorkspace("pixelArt"), checked: prefs.activeWorkspace === "像素画" };
        case "window.workspace.resetWorkspace":
          return {
            run: () => {
              pickWorkspace("essentials");
              setDockOpen({ grade: false, props: true, color: true, layers: true, history: false, navigator: false, histogram: false, scopes: false, info: false, guides: false, brushes: false });
            },
          };

        /* ---------------------------------------------- 第四批：利用现成内核补齐 */
        case "layer.new.groupFromLayers":
          return {
            run: () => onCommit(groupLayers(doc), zh.menu.group),
            hint: "Ctrl+G",
          };
        case "layer.hideLayers": {
          const cur = doc.layers[at];
          if (!cur) return undefined;
          return {
            run: () =>
              onCommit(
                updateLayer(doc, cur.id, { visible: !cur.visible }),
                cur.visible ? "隐藏图层" : "显示图层",
              ),
            checked: !cur.visible,
          };
        }
        case "layer.lockLayers": {
          const cur = doc.layers[at];
          if (!cur) return undefined;
          return {
            run: () =>
              onCommit(
                updateLayer(doc, cur.id, { locked: !cur.locked }),
                cur.locked ? "解锁图层" : "锁定图层",
              ),
            checked: cur.locked,
          };
        }
        case "edit.pasteSpecial.pasteInPlace":
          return canPaste ? { run: doPaste } : undefined;

        /* ------------------------------- 第五批：变换 / 修边 / 清理 / 填充层 */
        case "edit.transform.scale":
        case "edit.transform.rotate":
          // PS 的「缩放 / 旋转」都是进入同一套变换手柄
          return { run: beginFreeTransform };
        case "edit.transform.again": {
          const last = lastTransformRef.current;
          const base = initialFreeTransform(doc);
          if (!last || !base) return undefined;
          return {
            run: () => {
              onCommit(applyFreeTransform(doc, repeatTransformStep(base, last)), "再次变换");
            },
          };
        }
        case "edit.transform.againDuplicate": {
          const last = lastTransformRef.current;
          const base = initialFreeTransform(doc);
          if (!last || !base) return undefined;
          return {
            run: () => {
              // PS Ctrl+Alt+Shift+T：先复制当前层，再把上次变换叠加到副本上。
              // 反复按即可堆叠出立体字厚度 / 万花筒放射对称。
              const dup = duplicateLayer(doc);
              onCommit(applyFreeTransform(dup, repeatTransformStep(base, last)), "再次变换并复制");
            },
          };
        }
        case "filter.lastFilter": {
          const last = lastFilterRef.current;
          return last ? { run: () => setFilterFx(last) } : undefined;
        }
        case "edit.pasteSpecial.pasteInto":
          if (!canPaste || !hasSelection) return undefined;
          return {
            run: () => {
              const pasted = pasteFromClipboard(doc, "贴入");
              onCommit(addMaskFromSelection(pasted), "贴入");
            },
          };
        case "edit.pasteSpecial.pasteOutside":
          if (!canPaste || !hasSelection) return undefined;
          return {
            run: () => {
              const pasted = pasteFromClipboard(doc, "贴出");
              onCommit(invertMask(addMaskFromSelection(pasted)), "贴出");
            },
          };
        case "layer.matting.defringe":
          return { run: () => onCommit(defringeLayer(doc, 2), "去边") };
        case "layer.matting.removeBlackMatte":
          return { run: () => onCommit(removeBlackMatte(doc), "移去黑色杂边") };
        case "layer.matting.removeWhiteMatte":
          return { run: () => onCommit(removeWhiteMatte(doc), "移去白色杂边") };
        case "layer.matting.colorDecontaminate":
          return { run: () => onCommit(colorDecontaminate(doc), "净化颜色") };
        case "layer.layerStyle.createLayer":
          return doc.layers[at]?.styles?.length
            ? { run: () => onCommit(bakeStyledLayer(doc), "创建图层") }
            : undefined;
        case "layer.newFillLayer.gradient":
          return {
            run: () => onCommit(addGradientFillLayer(doc, fg, bg, 90), "渐变填充"),
          };
        case "layer.newFillLayer.pattern":
          return {
            run: () =>
              onCommit(addPatternFillLayer(doc, fg, bg, 16, undefined, latestPattern()), "图案填充"),
          };
        case "layer.new.layerFromBackground":
          return { run: () => onCommit(layerFromBackground(doc), "由背景图层") };
        case "layer.new.backgroundFromLayer":
          return { run: () => onCommit(backgroundFromLayer(doc), "转为背景图层") };
        case "edit.purge.clipboard":
          return {
            run: () => {
              clearClipboard();
              setToast("已清理剪贴板");
            },
          };
        case "edit.purge.undo":
        case "edit.purge.histories":
          return {
            run: () => {
              onClearHistory(doc.id);
              setToast("已清理历史记录");
            },
          };
        case "edit.purge.all":
          return {
            run: () => {
              clearClipboard();
              onClearHistory(doc.id);
              setToast("已清理剪贴板与历史记录");
            },
          };
        case "edit.purge.videoCache":
          return { run: () => setToast("Strata 不缓存视频，无需清理") };

        /* ------------------------------- 第七批：内容识别缩放 */
        case "edit.contentAwareScale":
          return {
            run: () =>
              setCasDialog({ w: String(doc.width), h: String(doc.height) }),
          };

        case "filter.convertForSmartFilters":
          return { run: () => onCommit(convertToSmartObject(doc), "转换为智能滤镜") };
        case "filter.vanishingPoint": {
          const inset = 0.05;
          const q = [
            String(Math.round(doc.width * inset)),
            String(Math.round(doc.height * inset)),
            String(Math.round(doc.width * (1 - inset))),
            String(Math.round(doc.height * inset)),
            String(Math.round(doc.width * (1 - inset))),
            String(Math.round(doc.height * (1 - inset))),
            String(Math.round(doc.width * inset)),
            String(Math.round(doc.height * (1 - inset))),
          ];
          return {
            run: () => setVpDialog({ q, w: String(doc.width), h: String(doc.height) }),
          };
        }
        case "edit.puppetWarp":
        case "layer.smartObjects.puppetWarp":
          return { run: () => setPuppet("similarity") };
        case "edit.perspectiveWarp":
        case "layer.smartObjects.perspectiveWarp":
          // 透视变形是四角透视，不是 MLS 仿射木偶 —— 以前两项共用一个窗口，
          // 「透视变形」点开其实是木偶变形，属于假入口。这里走四点透视对话框。
          return {
            run: () =>
              setQuadDialog({
                mode: "perspective",
                v: ["0", "0", "0", "0", "0", "0", "0", "0"],
              }),
          };

        /* ------------------------------- 第六批：四点变形 / 任意角度 / 样式扩展 */
        case "image.rotation.arbitrary":
          return { run: () => setRotateDialog({ angle: "15" }) };
        case "edit.transform.skew":
          return {
            run: () =>
              setQuadDialog({
                mode: "skew",
                v: ["8", "0", "8", "0", "0", "0", "0", "0"],
              }),
          };
        case "edit.transform.distort":
          return {
            run: () =>
              setQuadDialog({
                mode: "distort",
                v: ["0", "0", "0", "0", "0", "0", "0", "0"],
              }),
          };
        case "edit.transform.perspective":
          return {
            run: () =>
              setQuadDialog({
                mode: "perspective",
                v: ["10", "0", "-10", "0", "0", "0", "0", "0"],
              }),
          };
        case "edit.transform.warp":
          return {
            run: () =>
              setQuadDialog({
                mode: "warp",
                v: ["0", "0", "0", "0", "0", "0", "0", "0"],
              }),
          };
        case "layer.layerStyle.bevelEmboss":
          return layerStyleMenu("bevelemboss");
        case "layer.layerStyle.satin":
          return layerStyleMenu("satin");
        case "layer.layerStyle.gradientOverlay":
          return layerStyleMenu("gradientoverlay");
        case "layer.layerStyle.patternOverlay":
          return layerStyleMenu("patternoverlay");

        /* ------------------------------- 智能对象（最小集） */
        case "layer.smartObjects.convertToSmartObject": {
          const cur = doc.layers[at];
          return cur && cur.kind === "pixel" && !cur.smart
            ? { run: () => onCommit(convertToSmartObject(doc), "转为智能对象") }
            : undefined;
        }
        case "layer.smartObjects.rasterize":
        case "layer.rasterize.smartObject":
          return doc.layers[at]?.smart
            ? { run: () => onCommit(rasterizeSmartObject(doc), "栅格化智能对象") }
            : undefined;
        case "layer.smartObjects.newSmartObjectViaCopy":
          return doc.layers[at]?.smart
            ? {
                run: () =>
                  onCommit(newSmartObjectViaCopy(doc), "通过拷贝新建智能对象"),
              }
            : undefined;
        case "layer.smartObjects.convertToLayers":
          return doc.layers[at]?.smart
            ? {
                run: () => onCommit(convertSmartObjectToLayers(doc), "转换为图层"),
              }
            : undefined;

        default: {
          // 已注册的滤镜统一进参数弹窗（实时预览 + 确定才落盘）
          const fx = filterDef(id);
          if (fx) {
            // 模糊画廊 5 项走专用大窗：画布钉点编辑，而不是平铺滑块
            if (isBlurGallery(fx.id)) return { run: () => setBlurGalleryId(fx.id) };
            return { run: () => setFilterFx(fx.id) };
          }
          return undefined;
        }
      }
    };


    /**
     * 「为什么这一项灰着」。
     *
     * 656 个菜单项全都接了入口 —— 剩下的灰不是没做，而是缺前置条件
     * （没有选区 / 图层类型不对 / 没有历史 / 剪贴板空）。以前这些项灰着
     * 又没有任何说明，用户自然会以为"入口没开"。这里给一份集中说明，
     * 悬停就能看到缺什么；判断逻辑一行没改。
     */
    const GREY_REASON: Record<string, string> = {
      "file.closeOthers": "只有一份文档时没有「其它」可关",
      "filter.lastFilter": "还没用过滤镜（用一次之后这里会变成「上次滤镜」）",
      "edit.pasteSpecial.pasteInPlace": "剪贴板里还没有内容（先拷贝或剪切）",
      "edit.pasteSpecial.pasteInto": "需要同时有选区与剪贴板内容",
      "layer.new.layerViaCopy": "需要先建立选区（拷贝出来的新层就是选区内容）",
      "layer.new.layerViaCut": "需要先建立选区（剪切出来的新层就是选区内容）",
      "layer.delete.hiddenLayers": "当前没有隐藏的图层",
      "layer.quickExportAsPng": "选中的不是像素图层（调整层 / 图层组导不出图）",
      "layer.exportAs": "选中的不是像素图层（调整层 / 图层组导不出图）",
      "layer.mergeVisible": "当前没有可见图层",
      "layer.mergeLayers": "需要至少两层，且最底层不能是调整层或组",
      "layer.ungroupLayers": "选中的不是图层组",
      "layer.layerStyle.copy": "这一层还没有图层样式",
      "layer.layerStyle.copyLayerStyle": "这一层还没有图层样式",
      "layer.layerStyle.paste": "剪贴板里还没有图层样式",
      "layer.layerStyle.pasteLayerStyle": "剪贴板里还没有图层样式",
      "layer.layerStyle.clear": "这一层还没有图层样式",
      "layer.layerStyle.createLayer": "这一层还没有图层样式",
      "layer.matting.removeWhiteMatte": "选中的不是像素图层",
      "layer.matting.colorDecontaminate": "选中的不是像素图层",
      "layer.smartObjects.convertToSmartObject": "选中的不是像素图层",
      "layer.smartObjects.rasterize": "选中的不是智能对象",
      "layer.rasterize.smartObject": "选中的不是智能对象",
      "layer.smartObjects.convertToLayers": "选中的不是智能对象",
      "layer.smartObjects.newSmartObjectViaCopy": "选中的不是智能对象",
      "layer.layerMask.add": "需要选中一个没有蒙版的像素图层",
      "layer.layerMask.addReveal": "需要选中一个没有蒙版的像素图层",
      "layer.layerMask.revealAll": "需要选中一个没有蒙版的像素图层",
      "layer.layerMask.hideAll": "需要选中一个没有蒙版的像素图层",
      "layer.layerMask.fromTransparency": "需要选中一个没有蒙版的像素图层",
      "layer.layerMask.addSelection": "需要像素图层 + 选区，且该层还没有蒙版",
      "layer.layerMask.revealSelection": "需要像素图层 + 选区，且该层还没有蒙版",
      "layer.layerMask.hideSelection": "需要像素图层 + 选区，且该层还没有蒙版",
      "layer.layerMask.toggle": "这一层还没有蒙版",
      "layer.layerMask.enabled": "这一层还没有蒙版",
      "layer.layerMask.delete": "这一层还没有蒙版",
      "layer.layerMask.apply": "这一层没有可应用的蒙版",
      "layer.clipping.toggle": "选中的图层不能做剪贴蒙版（调整层不行）",
      "layer.createClippingMask": "选中的图层不能做剪贴蒙版（调整层不行）",
      "layer.releaseClippingMask": "这一层当前不是剪贴蒙版",
      "layer.arrange.bringForward": "已经是最上层，或图层组内无法移动",
      "layer.arrange.bringToFront": "已经是最上层，或图层组内无法移动",
      "layer.arrange.sendBackward": "已经是最下层，或图层组内无法移动",
      "layer.arrange.sendToBack": "已经是最下层，或图层组内无法移动",
      "layer.arrange.reverse": "至少要两层才能反转顺序",
      "select.deselect": "当前没有选区",
      "select.inverse": "当前没有选区（反转需要一个基础选区）",
      "select.modify.feather": "需要先建立选区",
      "select.modify.expand": "需要先建立选区",
      "select.modify.contract": "需要先建立选区",
      "select.modify.border": "需要先建立选区",
      "select.modify.smooth": "需要先建立选区",
      "select.similar": "需要先建立选区",
      "select.transformSelection": "需要选区 + 可变换的像素图层",
    };

    /** 包一层：拿不到可执行动作时，至少给一句「为什么灰」。 */
    const resolveWithReason: MenuResolver = (id) => {
      const st = resolve(id);
      if (st) return st;
      const why = GREY_REASON[id];
      return why ? { hint: why } : undefined;
    };

    const groups = buildMenuGroups(resolveWithReason);

    // 右键菜单与顶部菜单共用同一份命令表：把 resolve 转发给上面的 resolveRef
    resolveRef.current = resolve;

    /* 文件 > 添加到 Reelix：检测到装了 Reelix 才出现（用户要求的联动） */
    if (reelixState !== "absent") {
      insertAfterId(groups, "file.openAs", [
        {
          kind: "item",
          id: "reelix.sendTo",
          label: "添加到 Reelix 当前项目",
          hint: reelixState === "running" ? "直接进素材箱（PNG）" : "Reelix 未运行 · 存入投递箱",
          onSelect: () => {
            void (async () => {
              try {
                const ok = await sendToReelix(doc);
                if (ok) {
                  setToast(
                    reelixState === "running"
                      ? "已发送到 Reelix 素材箱"
                      : "已存入投递箱，Reelix 打开时自动导入"
                  );
                } else {
                  setToast("发送失败：投递箱不可写");
                }
              } catch {
                setToast("发送失败");
              }
            })();
          },
        },
      ]);
    }

    /* 文件 > 最近打开：与开始页共用同一份记录。 */
    const recent: MenuEntry[] = recentItems.length
      ? [
          ...recentItems.map((it) => ({
            kind: "item" as const,
            label: it.name,
            hint: it.missing ? "文件已移动" : it.path,
            onSelect: () => void openFileAt(it.path),
          })),
          { kind: "sep" as const },
          { kind: "item" as const, label: "清除最近打开", onSelect: clearRecent },
        ]
      : [{ kind: "item" as const, label: "暂无最近打开的文件", disabled: true }];
    insertAfterId(groups, "file.openAs", [
      { kind: "item", label: "最近打开", children: recent },
    ]);

    /* 窗口末尾：调色台入口 + 已打开的文档列表，当前文档打勾。 */
    appendToGroup(groups, "window", [
      { kind: "sep" },
      {
        kind: "item",
        label: "调色台",
        checked: dockOpen.grade,
        onSelect: () => setDockOpen((d) => ({ ...d, grade: !d.grade })),
      },
      { kind: "sep" },
      ...docs.map((d) => ({
        kind: "item" as const,
        label: d.name,
        checked: d.id === doc.id,
        onSelect: () => onSelectDoc(d.id),
      })),
    ]);

    /* 帮助：真实链接 + 应用内的快捷键 / 关于。 */
    appendToGroup(groups, "help", [
      { kind: "item", label: zh.menu.shortcuts, onSelect: () => setModal("shortcuts") },
      {
        kind: "item",
        label: zh.menu.palette,
        hint: "Ctrl+K",
        onSelect: () => setPalette(true),
      },
      { kind: "sep" },
      { kind: "item", label: "Strata 项目主页", onSelect: () => void openUrl(REPO_URL) },
      { kind: "item", label: "报告问题…", onSelect: () => void openUrl(ISSUES_URL) },
      {
        kind: "item",
        label: zh.menu.checkUpdates,
        onSelect: () => {
          void (async () => {
            const info = await fetchLatestRelease();
            if (!info) {
              setToast(zh.dialog.updateCheckFail);
              return;
            }
            if (isNewerVersion(info.version, APP_VERSION)) {
              setToast(zh.dialog.updateAvailable.replace("{version}", info.version));
              void openUrl(info.url).catch(() => window.open(info.url, "_blank"));
            } else {
              setToast(zh.dialog.updateLatest.replace("{version}", APP_VERSION));
            }
          })();
        },
      },
      { kind: "sep" },
      { kind: "item", label: "系统信息…", onSelect: () => setModal("system") },
      { kind: "item", label: zh.menu.about, onSelect: () => setModal("about") },
    ]);

    /* 增效工具：菜单完全来自会话内清单，绝不改 656 条生成目录。 */
    groups.push(
      buildPluginMenuGroup(plugins, {
        onLoad: () => void loadPluginManifest(),
        onManage: () => {
          setPrefsPage("plugIns");
          setPrefsOpen(true);
        },
        onRun: (plugin, action, label) => void runPluginMenuAction(plugin, action, label),
      }),
    );

    return groups;
  }, [

    at,
    beginFreeTransform,
    bg,
    brushPanelOpen,
    canPaste,
    canRedo,
    canTransform,
    canUndo,
    clearRecent,
    closeAll,
    closeOthers,
    commitFreeTransform,
    doc,
    docs,
    doAdjust,
    doAuto,
    doContract,
    doCopy,
    doCut,
    doDeletePixels,
    doDeselect,
    doExpand,
    doFeather,
    doFill,
    doInvert,
    doPaste,
    doSelectAll,
    doSmooth,
    submitTrim,
    submitConditionalMode,
    submitFitImage,
    submitContactSheet,
    submitSmartFilterBlend,
    submitInterpretFootage,
    dockOpen,
    exportPng,
    quickExportPng,
    doExportLayerPng,
    scaledMask,
    fg,
    fit,
    freeActive,
    hasSelection,
    mergeOk,
    moveLayerToEdge,
    newCanvas,
    onClearHistory,
    onCloseDoc,
    onCommit,
    onQuit,
    onRedo,
    onSelectDoc,
    onUndo,
    openFileAt,
    openImage,
    pickWorkspace,
    loadPluginManifest,
    plugins,
    runPluginMenuAction,
    recentItems,
    reelixState,
    saveProject,
    scale,
    selRadius,
    showGrid,
    showRulers,
    showGuides,
    guidesLocked,
    showPixelGrid,
    extras,
    themeMode,
    toggleDock,
    prefs.activeWorkspace,
    zoom,
  ]);

  /** 去掉被「编辑 > 菜单」隐藏的顶级菜单（至少保留一个，否则菜单栏就空了） */
  const keptMenus = menuGroups.filter((g) => !prefs.hiddenMenus.includes(g.label));
  const visibleMenuGroups = keptMenus.length > 0 ? keptMenus : menuGroups;

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [];
    for (const g of TOOL_GROUPS) {
      for (const t of toolsInGroup(g)) {
        list.push({
          id: `tool.${t.id}`,
          label: zh.tools[t.id],
          hint: t.shortcut,
          group: GROUP_LABEL[g],
          run: () => pickTool(t.id),
        });
      }
    }
    // 菜单是三级树，命令面板要的是平表：深度优先拍平，只收能真实执行的叶子。
    let seq = 0;
    const walk = (items: MenuEntry[], group: string) => {
      for (const it of items) {
        if (it.kind === "sep") continue;
        if (!it.disabled && it.onSelect) {
          seq += 1;
          list.push({
            id: it.id ? `menu.${it.id}` : `menu.${seq}`,
            label: it.label,
            hint: it.hint,
            group,
            run: it.onSelect,
          });
        }
        if (it.children) walk(it.children, group);
      }
    };
    for (const mg of menuGroups) walk(mg.items, mg.label);
    return list;
  }, [menuGroups, pickTool]);

  /* ---------------------------------------------------------------- 快捷键 */

  /**
   * 按命令 id 找到菜单里已应用状态的那一项。
   *
   * 菜单树本身就是「哪些命令现在可用」的唯一真相（applyState 已经把不可用的
   * onSelect 摘掉、并写上了禁用原因），快捷键没理由另建一套可用性判断。
   */
  const menuCommandFor = (id: string): (() => void) | undefined => {
    const stack: MenuEntry[] = [];
    for (const g of menuGroups) stack.push(...g.items);
    while (stack.length > 0) {
      const it = stack.pop() as MenuEntry & { id?: string; children?: MenuEntry[]; onSelect?: () => void };
      if (it.kind === "sep") continue;
      if (it.id === id) return it.onSelect;
      if (it.children) stack.push(...it.children);
    }
    return undefined;
  };

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    /* 菜单快捷键分发：菜单右侧写着的「Ctrl+I」之类，按下就得真生效。
       放在最前面，且只在有修饰键 / 功能键时接管，不干扰工具字母键。 */
    {
      const t = e.target as HTMLElement | null;
      const typing =
        t?.tagName === "TEXTAREA" ||
        Boolean(t?.isContentEditable) ||
        (t instanceof HTMLInputElement &&
          ["text", "search", "url", "email", "password", "tel", "number"].includes(t.type));
      if (!typing) {
        const acc = eventAccel(e);
        if (acc) {
          const id = ACCEL_MAP.get(acc);
          const run = id ? menuCommandFor(id) : undefined;
          if (run) {
            e.preventDefault();
            e.stopPropagation();
            run();
            return;
          }
        }
      }
    }
    /* 按住 R = 旋转视图（PS 的旋转工具）。放在最前面：后面有一堆分支会抢先 return，
       而且这里不能 return —— 单击 R 仍然要能切到模糊 / 锐化。 */
    {
      const t0 = e.target as HTMLElement | null;
      const typing0 =
        t0?.tagName === "TEXTAREA" ||
        Boolean(t0?.isContentEditable) ||
        (t0 instanceof HTMLInputElement &&
          ["text", "search", "url", "email", "password", "tel"].includes(t0.type));
      if (
        !typing0 &&
        e.key.toLowerCase() === "r" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        rotToolRef.current = true;
      }
    }
    if (e.key === " ") {
      const el = e.target as HTMLElement | null;
      const typing =
        el?.tagName === "INPUT" || el?.tagName === "TEXTAREA" || el?.isContentEditable;
      if (!typing && !spaceDown) setSpaceDown(true);
      return;
    }
    /*
     * 裁剪框方向键微调（PS 的手感）：框已在屏上时，方向键挪 1px、Shift+方向键 10px。
     * 以前只能靠鼠标拖，最后那几像素永远对不齐；框顶到画布边就夹住，不会挪出画布。
     */
    if (
      tool === "crop" &&
      cropHoldRef.current &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")
    ) {
      const el0 = e.target as HTMLElement | null;
      const typing0 =
        el0?.tagName === "INPUT" || el0?.tagName === "TEXTAREA" || el0?.isContentEditable;
      if (!typing0) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const cur = cropHoldRef.current;
        let x = cur.x + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0);
        let y = cur.y + (e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0);
        x = Math.max(0, Math.min(docW - cur.w, x));
        y = Math.max(0, Math.min(docH - cur.h, y));
        setCropBox({ x, y, w: cur.w, h: cur.h });
        scheduleRenderRef.current();
        return;
      }
    }
    if (e.key === "Escape") {
      // 待确认的裁剪框：Esc 取消，文档不动
      if (cropHoldRef.current) {
        setCropBox(null);
        scheduleRenderRef.current();
        setToast("已取消裁剪");
        return;
      }
      // 矢量蒙版路径编辑：Esc 退出，拖拽未提交的改动直接丢弃
      if (vmEditRef.current) {
        vmEditRef.current = null;
        setToast("已退出矢量蒙版路径编辑");
        scheduleRenderRef.current();
        return;
      }
      // 回放中止：清掉临时画布与进度；录制中的这一条也一并作废
      if (playing || recordingActive) {
        setPlaying(false);
        stopRecording();
        playheadRef.current = 0;
        setProgress(0);
        const pc = playbackCanvasRef.current;
        if (pc) mustCtx(pc).clearRect(0, 0, pc.width, pc.height);
        return;
      }
      // 钢笔范围画到一半：Esc 放弃（点的点全丢掉）
      if (penDraw) {
        setPenDraw(null);
        return;
      }
      // 多边形套索画到一半：Esc 先撤掉整段折线（PS 的老规矩）
      if (polyPts) {
        setPolyPts(null);
        return;
      }
      // 色彩取样器模式：反悔时 Esc 直接退出，不用非得先点一下画布
      if (samplerMode) {
        setSamplerMode(false);
        return;
      }
      // 变换进行中：Esc 优先放弃变换（PS 的老规矩）
      if (cancelFreeTransform()) return;
      if (strokeRef.current || smudgeRef.current || mixerStrokeRef.current || adjustPaintRef.current) {
        if (adjustPaintRef.current?.created) previewDocRef.current = null;
        resetGesture();
        render();
      }
      return;
    }
    const el = e.target as HTMLElement | null;
    /**
     * 只有「真的在打字」的控件才让路给浏览器的原生撤销。
     *
     * 之前是一刀切 `INPUT 就 return` —— 于是拖完滑杆（input[type=range]）
     * 焦点还留在滑杆上，Ctrl+Z 被整个吞掉，用户眼里就是「撤销对很多操作无效」。
     * range / checkbox / radio / button / color 这些控件根本没有原生撤销可言，
     * 一律交给应用的撤销栈。
     */
    const inputType = el instanceof HTMLInputElement ? el.type : "";
    const typing =
      el?.tagName === "TEXTAREA" ||
      Boolean(el?.isContentEditable) ||
      ["text", "search", "url", "email", "password", "tel"].includes(inputType);

    // 撤销 / 重做提到输入框判断之前：这是全应用最常用的键，不能被控件吞掉
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const key = e.key.toLowerCase();
      if (key === "z" || key === "y") {
        e.preventDefault();
        if (key === "y" || e.shiftKey) onRedo();
        else onUndo();
        return;
      }
    }

    if (typing) return;

    // Enter：钢笔范围先闭合，其次多边形套索，最后才轮到自由变换落库
    if (e.key === "Enter") {
      // 待确认的裁剪框：Enter 才真正落库
      if (cropHoldRef.current) {
        e.preventDefault();
        const h = cropHoldRef.current;
        setCropBox(null);
        const next = cropDocument(doc, { x: h.x, y: h.y, width: h.w, height: h.h });
        if (next !== doc) onCommit(next, zh.selection.cropped);
        scheduleRenderRef.current();
        return;
      }
      if (penDraw) {
        e.preventDefault();
        closePen();
        return;
      }
      if (polyPts && polyPts.length >= 3) {
        e.preventDefault();
        commitPoly(polyPts);
        return;
      }
      if (commitFreeTransform()) {
        e.preventDefault();
        return;
      }
    }

    const mod = e.ctrlKey || e.metaKey;
    // Ctrl+2/3/4/5：PS 同键位切通道视图（复合 / 红 / 绿 / 蓝）；Ctrl+6 = 第一个 Alpha 通道
    if (mod && /^[2-9]$/.test(e.key)) {
      const n = Number(e.key);
      if (n === 6) {
        const first = alphaChannelsOf(doc)[0];
        if (first) {
          e.preventDefault();
          setChannelVis(DEFAULT_CHANNEL_VIS);
          setActiveChannel("rgb");
          setViewAlpha(first.id);
          return;
        }
      } else {
        e.preventDefault();
        const target = (["rgb", "red", "green", "blue"] as const)[n - 2];
        setChannelVis(DEFAULT_CHANNEL_VIS);
        setActiveChannel(target);
        setViewAlpha(null);
        return;
      }
    }
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        setPalette((v) => !v);
        return;
      }
      // 编辑区通用快捷键：全选 / 复制 / 剪切 / 粘贴（Z / Y 已在上面处理）
      if (k === "a") {
        e.preventDefault();
        doSelectAll();
        return;
      }
      if (k === "c") {
        e.preventDefault();
        doCopy(false);
        return;
      }
      if (k === "x") {
        e.preventDefault();
        doCut();
        return;
      }
      if (k === "v") {
        e.preventDefault();
        doPaste();
        return;
      }
      if (k === "0") {
        e.preventDefault();
        fit();
        return;
      }
      if (k === "1" || k === "=" || k === "+") {
        e.preventDefault();
        zoom(1);
        return;
      }
      if (k === "-") {
        e.preventDefault();
        zoom(scale / ZOOM_STEP);
        return;
      }
      if (k === "w" && e.altKey) {
        e.preventDefault();
        closeAll();
        return;
      }
      if (k === "w") {
        e.preventDefault();
        onCloseDoc(doc.id);
        return;
      }
      // Ctrl+T：自由变换（PS 的老习惯）
      if (k === "t") {
        e.preventDefault();
        beginFreeTransform();
        return;
      }
      // Ctrl+N 新建画布；Ctrl+Shift+N 是新建图层，两者得分开，否则后者被前者吃掉
      if (k === "n" && !e.shiftKey) {
        e.preventDefault();
        newCanvas();
        return;
      }
      if (k === "s" && e.altKey) {
        e.preventDefault();
        void saveProject("copy");
        return;
      }
      if (k === "s" && e.shiftKey) {
        e.preventDefault();
        void saveProject("as");
        return;
      }
      if (k === "s") {
        e.preventDefault();
        void saveProject("save");
        return;
      }
      if (k === "o") {
        e.preventDefault();
        void openImage();
        return;
      }
      if (k === "e" && e.altKey) {
        e.preventDefault();
        void exportPng();
        return;
      }
      if (k === "a") {
        e.preventDefault();
        doSelectAll();
        return;
      }
      if (k === "d") {
        e.preventDefault();
        doDeselect();
        return;
      }
      // Ctrl+L：色阶（PS 老习惯，等同 图像 > 调整 > 色阶）。
      // 与菜单走同一个参数弹窗：以前这里内联新建了一个中性色阶层，既抢活动层
      // 让调色台"变脸"，又看不到参数，就是「Ctrl+L 调不出色阶」的来源。
      if (k === "l" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setAdjustFx("levels");
        return;
      }
      // PS 重复变换：Ctrl+Shift+T 再变换一次；Ctrl+Alt+Shift+T 复制后再变换。
      // 立体字厚度堆叠 / 万花筒 16 片放射复制靠的就是这两个键。
      if (k === "t" && e.shiftKey) {
        e.preventDefault();
        resolveRef.current?.(e.altKey ? "edit.transform.againDuplicate" : "edit.transform.again")?.run?.();
        return;
      }
      if (k === "i" && e.shiftKey) {
        e.preventDefault();
        doInvert();
        return;
      }
      // 图像大小 / 画布大小
      if (k === "i" && e.altKey) {
        e.preventDefault();
        setSizeDialog("image");
        return;
      }
      if (k === "c" && e.altKey) {
        e.preventDefault();
        setSizeDialog("canvas");
        return;
      }
      // 视图 > 网格（Ctrl+'，跟 PS 一致）
      if (k === "'") {
        e.preventDefault();
        setShowGrid((v) => !v);
        return;
      }
      // 视图 > 标尺（Ctrl+R）
      if (k === "r" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setShowRulers((v) => !v);
        return;
      }
      // 视图 > 额外内容（Ctrl+H）
      if (k === "h" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setExtras((v) => !v);
        return;
      }
      // 参考线三连：Ctrl+; 显示 / Ctrl+Shift+; 吸附 / Ctrl+Alt+; 锁定。
      // Shift 会让分号键输出冒号，两个键位都收。
      if (k === ";" || k === ":") {
        e.preventDefault();
        if (e.altKey) setGuidesLocked((v) => !v);
        else if (e.shiftKey) setSnapOn((v) => !v);
        else setShowGuides((v) => !v);
        return;
      }
      // Shift+R：视图旋转归零（双指转过的画布转回正）
      if (k === "r" && e.shiftKey) {
        e.preventDefault();
        if (rotLiveRef.current !== 0) {
          setViewRotation(0);
          applyPanDom();
          setToast("视图已转正");
        }
        return;
      }
      // 剪切 / 复制 / 复制合并 / 粘贴（PS 的老习惯）
      if (k === "x") {
        e.preventDefault();
        if (hasSelection) doCut();
        return;
      }
      if (k === "c") {
        e.preventDefault();
        doCopy(e.shiftKey);
        return;
      }
      if (k === "v") {
        e.preventDefault();
        doPaste();
        return;
      }
      // 图层三连：菜单里既然印了快捷键，按下就得有反应
      if (k === "n" && e.shiftKey) {
        e.preventDefault();
        onCommit(addLayer(doc), zh.menu.newLayer);
        return;
      }
      if (k === "j") {
        e.preventDefault();
        onCommit(duplicateLayer(doc), zh.menu.duplicateLayer);
        return;
      }
      // Ctrl+G 编组 / Ctrl+Shift+G 取消编组（跟 PS 一致）
      if (k === "g") {
        e.preventDefault();
        if (e.shiftKey) onCommit(ungroupLayers(doc), zh.menu.ungroup);
        else onCommit(groupLayers(doc), zh.menu.group);
        return;
      }
      if (k === "e") {
        e.preventDefault();
        if (mergeOk) onCommit(mergeDown(doc), zh.menu.mergeDown);
        return;
      }
      // Ctrl+Shift+A：Camera Raw（与菜单一致，开专用七页签工作窗）
      if (k === "a" && e.shiftKey) {
        e.preventDefault();
        setCameraRawOpen(true);
        return;
      }
      if (k === "backspace") {
        e.preventDefault();
        doFill(bg);
        return;
      }
      return;
    }

    // Tab：沉浸模式，收起全部面板只留画布（PS 的老习惯）
    if (e.key === "Tab") {
      e.preventDefault();
      setHidePanels((v) => !v);
      return;
    }
    // Alt+Backspace：用前景色填充选区（PS 的老习惯，落在 alt 早退之前）
    if (e.altKey && e.key === "Backspace") {
      e.preventDefault();
      doFill(fg);
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      doDeletePixels();
      return;
    }
    if (e.altKey) return;
    // Ctrl+P：打印（与「文件 > 打印…」菜单上的快捷键提示一致）
    if (e.key.toLowerCase() === "p" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      setPrintSrc(flattenDoc(doc));
      return;
    }
    // Ctrl+Alt+P：数位板诊断（P 已被偏好设置占用，带上 Ctrl+Alt 区分）
    if (e.key.toLowerCase() === "p" && e.ctrlKey && e.altKey) {
      e.preventDefault();
      setPenDiagOpen((v) => !v);
      return;
    }
    // P：随时呼出偏好设置（不占 ctrl 组合，PS 的老习惯）
    if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      setPrefsOpen((v) => !v);
      return;
    }
    // F5：画笔设置面板（PS 的 F5 同义）。
    // 无论是否画笔工具都先 preventDefault —— Web / 桌面 webview 里 F5 默认整页刷新，
    // 会丢掉未保存的工作；只在画笔工具下额外切换画笔面板。
    if (e.key === "F5") {
      e.preventDefault();
      if (usesBrush(tool)) setBrushPanelOpen((v) => !v);
      return;
    }
    // Shift + [ / ]：调硬度（PS 的老习惯），画笔与修饰工具共用同一套按键
    if (
      e.shiftKey &&
      (e.key === "[" || e.key === "]") &&
      (usesBrush(tool) || isRetouchTool(tool))
    ) {
      e.preventDefault();
      const d = e.key === "[" ? -10 : 10;
      if (usesBrush(tool)) {
        setBrush((b) => ({ ...b, hardness: Math.min(100, Math.max(0, b.hardness + d)) }));
      } else {
        setRetouch((r) => ({ ...r, hardness: Math.min(100, Math.max(0, r.hardness + d)) }));
      }
      return;
    }
    if (e.key === "[") {
      setBrush((b) => ({ ...b, size: Math.max(1, b.size - 4) }));
      return;
    }
    if (e.key === "]") {
      setBrush((b) => ({ ...b, size: Math.min(MAX_BRUSH, b.size + 4) }));
      return;
    }
    // 按住 R 已在上方登记（这里只负责单击时继续走工具切换）
    if (e.key.toLowerCase() === "x") {
      swapColors();
      return;
    }
    // Q：快速蒙版（PS 同键位）
    if (e.key.toLowerCase() === "q" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleQuickMask();
      return;
    }
    const id = toolByShortcut(e.key);
    if (id) pickTool(id);
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") setSpaceDown(false);
      if (e.key.toLowerCase() === "r") {
        rotToolRef.current = false;
        rotToolDragRef.current = null;
      }
    };
    const blur = () => {
      setSpaceDown(false);
      rotToolRef.current = false;
      rotToolDragRef.current = null;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /**
   * 拖拽兜底收尾。
   *
   * 画布上的平移 / 旋转 / 移动图层都靠 pointerup 结束。指针在窗口外松开、
   * 系统弹窗抢焦点、或 setPointerCapture 失败时，这个 pointerup 可能永远
   * 到不了画布，panRef / rotToolDragRef 就会一直留着；之后鼠标一动，画布
   * 就继续跟着平移或旋转，看起来像「鼠标被钉死在画布上」。
   *
   * 这里在 window 冒泡阶段兜底：画布自己的 onUp 先跑完（提交笔迹 / 位移），
   * 再统一清掉残留手势。blur / 页面隐藏也走同一条路。
   */
  useEffect(() => {
    const endGesture = () => {
      panRef.current = null;
      rulerDragRef.current = null;
      guideDragRef.current = null;
      rotToolDragRef.current = null;
      rotToolRef.current = false;
      cropDragRef.current = null;
      freeDragRef.current = null;
      resetGesture();
    };
    // 桌面编辑器不需要浏览器的中键自动滚动：它会在画布上落一个四向锚点，
    // 指针像被钉住一样，直到再点一下才解除。整窗范围内直接取消默认动作。
    const stopMiddle = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") endGesture();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") endGesture();
    };
    document.addEventListener("mousedown", stopMiddle, true);
    document.addEventListener("auxclick", stopMiddle, true);
    window.addEventListener("pointerup", endGesture);
    window.addEventListener("pointercancel", endGesture);
    window.addEventListener("blur", endGesture);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("mousedown", stopMiddle, true);
      document.removeEventListener("auxclick", stopMiddle, true);
      window.removeEventListener("pointerup", endGesture);
      window.removeEventListener("pointercancel", endGesture);
      window.removeEventListener("blur", endGesture);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [resetGesture]);

  /* ------------------------------------------------------------------ 渲染 */

  const panning = spaceDown || tool === "hand";

  // 文本框贴着落点走：宽到画布右沿为止，字号与行距都跟着缩放，
  // 所见即所得 —— 输入框里看到的行宽与确认后落在画布上的像素一一对应。
  const textBoxWidth = textEdit
    ? Math.max(200, docW * scale - textEdit.x * scale - 8)
    : 0;
  const textBoxFont = textEdit ? fontString({ ...textSet, size: textSet.size * scale }) : "";
  const textBoxLine = textEdit
    ? Math.max(1, Math.round(textSet.size * textSet.lineHeight)) * scale
    : 0;
  const textBoxRows = textEdit ? Math.max(1, textEdit.value.split("\n").length) : 1;

  /**
   * 历史缩略图（PS 历史面板的「快照格」）。
   *
   * 每步都拿合成图会拖慢画笔，所以：只做最近 30 步、只取该步最上面一个
   * 可见像素层、缩到 68px 宽、并且延后 90ms 才跑 —— 连续下笔时这个
   * 定时器会被不断重置，等于「等你手停下来再拍快照」。
   */
  const [historyThumbs, setHistoryThumbs] = useState<(string | null)[]>([]);
  const histCount = historyLabels.length;
  useEffect(() => {
    if (!histCount) {
      setHistoryThumbs((prev) => (prev.length ? [] : prev));
      return;
    }
    let stopped = false;
    const timers: number[] = [];
    /**
     * 缩略图只在「手停下来」之后算，而且分批算。
     *
     * 一帧里连算 30 步的 getImageData + toDataURL 会占掉 30~40ms，
     * 正好压在抬笔那一帧 —— 表现就是"一松笔画面顿一下"。
     * 现在延后 420ms 起算、每批 2 步、批间隔 8ms，单帧最多 2 个小图的成本。
     */
    const timer = window.setTimeout(() => {
      const out: (string | null)[] = new Array(histCount).fill(null);
      const start = Math.max(0, histCount - 30);
      const idx: number[] = [];
      for (let i = start; i < histCount; i++) idx.push(i);
      let cursor = 0;
      const step = () => {
        if (stopped) return;
        const till = Math.min(idx.length, cursor + 2);
        for (; cursor < till; cursor++) {
          const i = idx[cursor];
          const hd = onPeekHistory(i);
          if (!hd) continue;
          let top: (typeof hd.layers)[number] | undefined;
          for (const l of hd.layers) {
            if (l.kind === "pixel" && l.visible) top = l;
          }
          if (!top || top.kind !== "pixel" || !top.surface || !top.surface.width) continue;
          const src = top.surface;
          const w = 68;
          const h = Math.max(1, Math.round((w * src.height) / src.width));
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const g = c.getContext("2d");
          if (!g) continue;
          g.imageSmoothingEnabled = true;
          g.imageSmoothingQuality = "low";
          try {
            g.drawImage(src, 0, 0, w, h);
          } catch {
            continue;
          }
          try {
            out[i] = c.toDataURL("image/jpeg", 0.72);
          } catch {
            /* 画布被污染（极少见）就退回圆点 */
          }
        }
        if (cursor < idx.length) {
          const t = window.setTimeout(step, 8);
          timers.push(t);
          return;
        }
        if (!stopped) setHistoryThumbs(out);
      };
      step();
    }, 420);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const t of timers) window.clearTimeout(t);
    };
  }, [histCount, historyIndex, revision, onPeekHistory]);

  return (
    <div className={hidePanels ? "editor is-immersive" : "editor"}>
      {/* 校样滤镜：色盲模拟用 feColorMatrix（LMS 空间的标准矩阵） */}
      <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
        <defs>
          <filter id="strata-proof-protanopia" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="0.567 0.433 0 0 0  0.558 0.442 0 0 0  0 0.242 0.758 0 0  0 0 0 1 0"
            />
          </filter>
          <filter id="strata-proof-deuteranopia" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="0.625 0.375 0 0 0  0.7 0.3 0 0 0  0 0.3 0.7 0 0  0 0 0 1 0"
            />
          </filter>
        </defs>
      </svg>
      <header className="editor-top">
        <BrandMark size={22} />
        <AppMenuBar groups={visibleMenuGroups} />
        <span className="editor-gap" />
        <div className="editor-top-actions">
          <span className="zoom-label">{Math.round(scale * 100)}%</span>
          <button type="button" className="btn-ghost btn-sm" onClick={fit} title={zh.editor.fit}>
            {zh.editor.fit}
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => zoom(1)} title={zh.editor.zoom100}>
            {zh.editor.zoom100}
          </button>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setPalette(true)}
            title={zh.palette.open}
          >
            Ctrl+K
          </button>
          <span className="top-divider" />
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setPrefsOpen(true)}
            title={`${zh.preferences.title}（P）`}
          >
            {zh.preferences.title}
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={() => void exportPng()}>
            {zh.editor.exportPng}
          </button>
        </div>
      </header>

      <div className="editor-tabs" role="tablist" aria-label={zh.editor.tabs}>
        {docs.map((d) => (
          <div
            key={d.id}
            role="tab"
            aria-selected={d.id === doc.id}
            className={d.id === doc.id ? "tab is-on" : "tab"}
            onClick={() => onSelectDoc(d.id)}
          >
            <span className="tab-name" title={d.name}>
              {d.name}
            </span>
            {d.dirty && <span className="tab-dot" aria-hidden="true" />}
            <button
              type="button"
              className="tab-x"
              aria-label={zh.editor.closeTab}
              onClick={(e) => {
                e.stopPropagation();
                onCloseDoc(d.id);
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <div className="editor-main">
        {floating.map((f) => {
          const d = docs.find((x) => x.id === f.id);
          if (!d) return null;
          return (
            <FloatingDoc
              key={f.id}
              doc={d}
              rect={f.rect}
              active={f.id === doc.id}
              version={revision}
              onMove={(rect) =>
                setFloating((prev) => prev.map((x) => (x.id === f.id ? { ...x, rect } : x)))
              }
              onActivate={() => {
                if (f.id !== doc.id) onSelectDoc(f.id);
              }}
              onClose={() => setFloating((prev) => prev.filter((x) => x.id !== f.id))}
            />
          );
        })}
        {compareLayout && (
          <CompareView
            layout={compareLayout}
            docs={docs}
            activeId={doc.id}
            version={revision}
            onActivate={(id) => {
              onSelectDoc(id);
              setCompareLayout(null);
            }}
            onClose={() => setCompareLayout(null)}
          />
        )}
        {showToolRail && (
          <ToolRail
          tool={toolChoice}
          onSelect={pickTool}
          fg={fg}
          bg={bg}
          onFg={setFg}
          onBg={setBg}
          onSwap={swapColors}
          onOpenPrefs={() => setPrefsOpen(true)}
          flyout={(id) => (
            <ToolFlyout
              tool={id}
              ctx={{
                brush,
                onBrush: (patch) => setBrush((b) => ({ ...b, ...patch })),
                mixer: mixerParams,
                onMixer: (patch) => setMixerParams((m2) => ({ ...m2, ...patch })),
                retouch,
                onRetouch: (patch) => setRetouch((r) => ({ ...r, ...patch })),
                stampPatternId,
                stampPatterns: patternList().map((p) => ({ id: p.id, name: p.name })),
                onStampPattern: pickStampPattern,
                smudgeStrength,
                onSmudgeStrength: setSmudgeStrength,
                penSimulatePressure,
                onPenSimulatePressure: setPenSimulatePressure,
                smudgeAngle,
                onSmudgeAngle: setSmudgeAngle,
                adjustBrush,
                onAdjustBrush: (patch) => setAdjustBrush((a) => ({ ...a, ...patch })),
                perspective,
                onPerspective: updatePerspective,
                shape,
                onShape: (patch) => setShape((s2) => ({ ...s2, ...patch })),
                text: textSet,
                onText: (patch) => setTextSet((t) => ({ ...t, ...patch })),
                fg,
                bg,
                onFg: setFg,
                onBg: setBg,
                onSwap: swapColors,
                onResetColors: resetColors,
                gradientStyle,
                onGradientStyle: setGradientStyle,
                gradientReverse,
                onGradientReverse: setGradientReverse,
                gradientDither,
                onGradientDither: setGradientDither,
                gradientBlend,
                onGradientBlend: setGradientBlend,
                gradientOpacity,
                onGradientOpacity: setGradientOpacity,
                tolerance,
                onTolerance: setTolerance,
                selectionMode,
                onSelectionMode: setSelectionMode,
                feather,
                onFeather: setFeather,
                contiguous,
                onContiguous: setContiguous,
                sampleAllLayers,
                onSampleAllLayers: setSampleAllLayers,
                docSize,
                slicesLocked,
                onSlicesLocked: setSlicesLocked,
              }}
              onFit={fit}
              onActual={() => zoom(1)}
            />
          )}
        />
        )}
        <div className="editor-center">
          {showOptionsBar && (
          <OptionsBar
            tool={tool}
            /* 缩放工具选项条：四个视图动作直接调已有的 zoom / fit */
            onZoomIn={() => zoom(Math.min(64, zoomLiveRef.current * ZOOM_STEP))}
            onZoomOut={() => zoom(Math.max(0.02, zoomLiveRef.current / ZOOM_STEP))}
            onZoomActual={() => zoom(1)}
            onZoomFit={() => fit()}
            viewRotation={viewRot}
            onViewRotation={(deg) => setViewRotation(deg)}
            onViewReset={() => setViewRotation(0)}
            /* 标尺：轴限制、读数、测量比例、清除 */
            measureAxis={measureAxis}
            onMeasureAxis={setMeasureAxis}
            measureReadout={
              measureLine
                ? (() => {
                    const dx = measureLine.x1 - measureLine.x0;
                    const dy = measureLine.y1 - measureLine.y0;
                    const dist = Math.hypot(dx, dy);
                    const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
                    const sc = doc.measureScale;
                    const len = sc
                      ? `${((dist / sc.px) * sc.real).toFixed(2)} ${sc.unit}`
                      : `${dist.toFixed(1)} px`;
                    return `${len} · ${ang.toFixed(1)}°`;
                  })()
                : ""
            }
            measureScaleNote={
              doc.measureScale
                ? `测量比例：${doc.measureScale.px}px = ${doc.measureScale.real}${doc.measureScale.unit}`
                : "测量比例未设置：读数按像素显示"
            }
            onMeasureScaleOpen={() => setImageOps("measureScale")}
            onMeasureClear={() => {
              setMeasureLine(null);
              measureStartRef.current = null;
            }}
            /* 计数：颜色 / 大小 / 总数 / 清除 */
            countColor={countColor}
            onCountColor={setCountColor}
            countSize={countSize}
            onCountSize={setCountSize}
            countTotal={counters.length}
            countHint={zh.options.countHint}
            onCountClear={() => setCounters([])}
            autoSelectLayer={autoSelectLayer}
            onAutoSelectLayer={setAutoSelectLayer}
            /* 对齐 / 分布：与「图层 > 对齐」同一条内核，入口放到移动选项栏（PS 同款） */
            onAlignLayer={(edge) => onCommit(alignLayers(doc, edge), "对齐图层")}
            onDistributeLayers={(edge) => {
              const ids = doc.selectedLayerIds ?? [];
              if (ids.length < 3) {
                setToast("分布需要先选中三层以上（Ctrl 点图层）");
                return;
              }
              onCommit(distributeLayers(doc, edge), "分布图层");
            }}
            brush={brush}
            onBrush={(patch) => setBrush((b) => ({ ...b, ...patch }))}
            mixer={mixerParams}
            onMixer={(patch) => setMixerParams((m2) => ({ ...m2, ...patch }))}
            retouch={retouch}
            onRetouch={(patch) => setRetouch((r) => ({ ...r, ...patch }))}
            stampPatternId={stampPatternId}
            stampPatterns={patternList().map((p) => ({ id: p.id, name: p.name }))}
            onStampPattern={pickStampPattern}
            smudgeStrength={smudgeStrength}
            onSmudgeStrength={setSmudgeStrength}
            penSimulatePressure={penSimulatePressure}
            onPenSimulatePressure={setPenSimulatePressure}
            smudgeAngle={smudgeAngle}
            onSmudgeAngle={setSmudgeAngle}
            adjustBrush={adjustBrush}
            onAdjustBrush={(patch) =>
              setAdjustBrush((a) => ({ ...a, ...patch }))
            }
            perspective={perspective}
            onPerspective={updatePerspective}
            shape={shape}
            onShape={(patch) => setShape((s2) => ({ ...s2, ...patch }))}
            customShape={customShapeKind}
            onCustomShape={setCustomShapeKind}
            shapePathOp={shapePathOp}
            onShapePathOp={setShapePathOp}
            quickSelectSize={quickSelectSize}
            onQuickSelectSize={setQuickSelectSize}
            magneticWidth={magneticWidth}
            onMagneticWidth={setMagneticWidth}
            magneticContrast={magneticContrast}
            onMagneticContrast={setMagneticContrast}
            pathSmooth={pathSmooth}
            onPathSmooth={setPathSmooth}
            text={textSet}
            onText={(patch) => setTextSet((t) => ({ ...t, ...patch }))}
            fg={fg}
            bg={bg}
            onFg={setFg}
            onBg={setBg}
            onSwap={swapColors}
            onResetColors={resetColors}
            gradientStyle={gradientStyle}
            onGradientStyle={setGradientStyle}
            gradientReverse={gradientReverse}
            gradientDither={gradientDither}
            onGradientDither={setGradientDither}
            gradientBlend={gradientBlend}
            onGradientBlend={setGradientBlend}
            gradientOpacity={gradientOpacity}
            onGradientOpacity={setGradientOpacity}
            onGradientReverse={setGradientReverse}
            tolerance={tolerance}
            onTolerance={setTolerance}
            selectionMode={selectionMode}
            onSelectionMode={setSelectionMode}
            feather={feather}
            onFeather={setFeather}
            contiguous={contiguous}
            onContiguous={setContiguous}
            sampleAllLayers={sampleAllLayers}
            onSampleAllLayers={setSampleAllLayers}
            docSize={docSize}
            slicesLocked={slicesLocked}
            onSlicesLocked={setSlicesLocked}
            onOpenBrushPanel={() => setBrushPanelOpen(true)}
            onOpenPlayback={() => setPlaybackOpen(true)}
          />
          )}
          <div
            className="editor-viewport"
            ref={viewportRef}
            onPointerDown={(e) => {
              /**
               * 多边形套索允许点到画布外（对齐 PS）：
               * 画布内的点击由 canvas 自己的逻辑处理（这里直接跳过），
               * 落在画布外的灰底上则补一个顶点 —— 老版只能在画布内点，
               * 想把猫连同外圈的空白一起套进去就做不到。
               */
              if (tool !== "polyLasso") return;
              if (e.target === canvasRef.current) return;
              if (e.button !== 0) return;
              const p = docXY(e.clientX, e.clientY);
              if (!polyPts) {
                polyModeRef.current = modeWithMods(e.shiftKey, e.altKey, selectionMode);
                setPolyPts([p]);
                return;
              }
              const first = polyPts[0];
              if (polyPts.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= 10 / scale) {
                commitPoly(polyPts);
                return;
              }
              setPolyPts([...polyPts, p]);
            }}
          >
            {freeActive && freeNumeric && (
              <div
                className="ft-numeric"
                onPointerDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
              >
                <span className="ft-numeric-title">{zh.hint.transformNumeric}</span>
                <label>
                  {zh.hint.transformW}
                  <TransformNumber
                    value={freeNumeric.w}
                    min={1}
                    onCommit={(v) => updateFreeNumeric({ w: v })}
                  />
                </label>
                <label>
                  {zh.hint.transformH}
                  <TransformNumber
                    value={freeNumeric.h}
                    min={1}
                    onCommit={(v) => updateFreeNumeric({ h: v })}
                  />
                </label>
                <label>
                  {zh.hint.transformAngle}
                  <TransformNumber
                    value={freeNumeric.angle}
                    onCommit={(v) => updateFreeNumeric({ angle: v })}
                  />
                </label>
                <button
                  type="button"
                  aria-pressed={freeNumeric.flipH}
                  onClick={() => updateFreeNumeric({ flipH: !freeNumeric.flipH })}
                >
                  {zh.hint.transformFlipH}
                </button>
                <button
                  type="button"
                  aria-pressed={freeNumeric.flipV}
                  onClick={() => updateFreeNumeric({ flipV: !freeNumeric.flipV })}
                >
                  {zh.hint.transformFlipV}
                </button>
              </div>
            )}
            <div
              ref={stageRef}
              className="editor-stage"
              style={{
                // 像素长宽比校正：横向拉伸显示（像素本身不变）。
                // 缩放走 CSS 变量：手势中每帧只改变量，不重渲染整棵编辑壳。
                width: `calc(${docW * (aspectCorrection ? pixelAspect : 1)}px * var(--zoom-scale, 1))`,
                height: `calc(${docH}px * var(--zoom-scale, 1))`,
                // 平移走 CSS 变量：拖动时只改变量、不重渲染；松手才同步回 state
                transform: `translate(var(--pan-x, 0px), var(--pan-y, 0px)) rotate(var(--view-rot, 0deg))${
                  viewFlipped ? " scaleX(-1)" : ""
                }`,
              }}
            >
              {/* 洋葱皮：当前帧下方的半透明幽灵，纯显示，不接指针事件 */}
              <canvas ref={ghostRef} className="editor-ghost" aria-hidden="true" />
              <canvas
                ref={canvasRef}
                className="editor-canvas"
                style={{
                  cursor: cursorOf(tool, panning, prefs.cursorMode),
                  // 像素画预览：放大时按最近邻采样，看得到真实像素格
                  imageRendering: pixelArtPreview ? "pixelated" : "auto",
                  // 校样：色盲模拟走 SVG feColorMatrix（见下方 defs）
                  filter:
                    proofOn && proof !== "none" ? `url(#strata-proof-${proof})` : undefined,
                }}
                onPointerDown={onDown}
                onMouseDown={(e) => {
                  // 中键自动滚动是 mousedown 的默认动作，单靠 pointerdown 的
                  // preventDefault 在部分 WebView2 版本里拦不住，这里再兜一层。
                  if (e.button === 1) e.preventDefault();
                }}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onAuxClick={(e) => e.preventDefault()}
                onPointerLeave={hideCursor}
                onDoubleClick={(e) => {
                  // 裁剪：在待确认的框里双击 = 应用（PS 一样，不必非得按 Enter）
                  if (tool === "crop" && cropHoldRef.current) {
                    const h = cropHoldRef.current;
                    const q = docXY(e.clientX, e.clientY);
                    if (q.x > h.x && q.x < h.x + h.w && q.y > h.y && q.y < h.y + h.h) {
                      e.preventDefault();
                      setCropBox(null);
                      const next = cropDocument(doc, { x: h.x, y: h.y, width: h.w, height: h.h });
                      if (next !== doc) onCommit(next, zh.selection.cropped);
                      return;
                    }
                  }
                  // 钢笔：双击收尾并描边，和 PS 的「结束路径」手感一致
                  if (tool === "pen" && penPathRef.current.length >= 2) {
                    e.preventDefault();
                    strokePenPath();
                    return;
                  }
                  // 双击文本层 → 进入该层的文字编辑（PS 的习惯）
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = (e.clientX - rect.left) / scale;
                  const y = (e.clientY - rect.top) / scale;
                  const hit = textLayerAt(doc, x, y);
                  if (!hit) return;
                  setToolChoice("text");
                  setTextEdit({
                    x: hit.text.x,
                    y: hit.text.y,
                    value: hit.text.content,
                    layerId: hit.id,
                  });
                }}
                onContextMenu={openCanvasMenu}
              />
              {/* 回放临时画布：画在合成结果上方，不接事件、不写回文档 */}
              <canvas ref={playbackCanvasRef} className="editor-playback" aria-hidden="true" />
              {/* 蚂蚁线 / 裁剪遮罩浮层：只负责画，不接事件 */}
              <canvas ref={overlayRef} className="editor-overlay" aria-hidden="true" />
              {/* 已松手的裁剪框：SVG 常驻显示（不依赖拖动时才跑的 rAF），八个手柄可继续拖 */}
              <CropOverlay docW={docW} docH={docH} scale={scale} />

              {/**
               * 调色范围手柄：总览开关打开时无条件叠出所有二级范围轮廓；
               * 否则只在二级页画当前层，一级页一块都不画。
               * 只有当前层可拖手柄（其余只读）。拖动中按 100ms 节流重算蒙版，松手才落历史。
               */}
              {gradeOverlays.map((gl) =>
                gl.window ? (
                  <GradeWindowOverlay
                    key={gl.id}
                    docW={docW}
                    docH={docH}
                    scale={scale}
                    win={gl.window}
                    readOnly={gl.id !== gradeLayer?.id}
                    onChange={(w, commit) => {
                      const next = applyGradeWindow(doc, gl.id, w);
                      if (commit) onCommit(next, "调整调色范围");
                      else previewDoc(next);
                    }}
                    pen={
                      gl.id === gradeLayer?.id && penDraw && penDraw.layerId === gl.id
                        ? {
                            points: penDraw.points,
                            cursor: penDraw.cursor,
                            onAdd: (p) =>
                              setPenDraw((st) => (st ? { ...st, points: [...st.points, p] } : st)),
                            onCursor: movePenCursor,
                            onClose: closePen,
                          }
                        : null
                    }
                  />
                ) : null,
              )}
              {/* 模糊画廊画布钉点（对话框开着时挂上，与画布同变换 */}
              {blurGalleryId && blurPins && (
                <BlurGalleryOverlay
                  docW={docW}
                  docH={docH}
                  scale={blurPins.scale}
                  pins={blurPins.pins}
                  selected={blurPins.selected}
                  showRing={blurPins.showRing}
                  onChange={(pins, sel, commit) => blurPinsCb.current?.(pins, sel, commit)}
                />
              )}
              {/* 校样层：把合成结果按校样条件重算后盖在上面（纯显示） */}
              <canvas
                ref={proofCanvasRef}
                className={
                  proofActive && proofSet.kind !== "none"
                    ? "editor-proof is-on"
                    : gamutOn || (preview32.on && (preview32.exposure !== 0 || preview32.gamma !== 1))
                      ? "editor-proof is-on"
                      : "editor-proof"
                }
                aria-hidden="true"
              />
              {/* 图案预览：把最新图案按原尺寸平铺，看拼接效果 */}
              {patternPreviewOn && patternPreviewUrl && (
                <div
                  className="editor-pattern-preview"
                  style={{
                    backgroundImage: `url(${patternPreviewUrl})`,
                    backgroundSize: `${scale * 2}px auto`,
                    opacity: 0.55,
                  }}
                  aria-hidden="true"
                />
              )}
              {/* 工作路径（显示 > 目标路径） */}
              {showTargetPath && doc.workPath && (
                <div
                  className="editor-workpath"
                  style={{
                    backgroundImage: `url(${doc.workPath.toDataURL()})`,
                    backgroundSize: "100% 100%",
                  }}
                  aria-hidden="true"
                />
              )}
              {/* 路径页选中的路径：矢量线浮层，不落像素也不进历史 */}
              {pathOverlayDs.length > 0 && (
                <svg
                  className="editor-path-overlay"
                  viewBox={`0 0 ${docW} ${docH}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {pathOverlayDs.map((p) => (
                    <path key={p.key} d={p.d} />
                  ))}
                </svg>
              )}
              {/* 注释标记（显示 > 注释）：有备注才画 */}
              {showNotes && doc.note && (
                <div className="editor-note-marker" title={doc.note}>
                  ✎
                </div>
              )}
              {/* 分析浮层：标尺线段 + 计数标记，纯视觉，不接事件也不进历史 */}
              {(measureLine || (showCountersOverlay && counters.length > 0)) && (
                <svg
                  className="editor-measure"
                  width={docW * scale}
                  height={docH * scale}
                  aria-hidden="true"
                >
                  {measureLine &&
                    (() => {
                      const x0 = measureLine.x0 * scale;
                      const y0 = measureLine.y0 * scale;
                      const x1 = measureLine.x1 * scale;
                      const y1 = measureLine.y1 * scale;
                      const dx = measureLine.x1 - measureLine.x0;
                      const dy = measureLine.y1 - measureLine.y0;
                      const dist = Math.hypot(dx, dy);
                      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
                      const sc = doc.measureScale;
                      const label = sc
                        ? `${((dist / sc.px) * sc.real).toFixed(2)} ${sc.unit}`
                        : `${dist.toFixed(1)} px`;
                      return (
                        <g>
                          <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="rgba(0,0,0,0.5)" strokeWidth={3} />
                          <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="#ffd166" strokeWidth={1.5} />
                          <circle cx={x0} cy={y0} r={3} fill="#ffd166" />
                          <circle cx={x1} cy={y1} r={3} fill="#ffd166" />
                          <text x={x1 + 8} y={y1 - 8} fill="#ffd166" fontSize={12}>
                            {label} · {ang.toFixed(1)}°
                          </text>
                        </g>
                      );
                    })()}
                  {showCountersOverlay &&
                    counters.map((c, i) => (
                    <g key={`cnt-${i}`}>
                      <circle
                        cx={c.x * scale}
                        cy={c.y * scale}
                        r={countSize}
                        fill="rgba(0,0,0,0.55)"
                        stroke={countColor}
                        strokeWidth={1.5}
                      />
                      <text
                        x={c.x * scale}
                        y={c.y * scale + 4}
                        fill={countColor}
                        fontSize={11}
                        textAnchor="middle"
                      >
                        {i + 1}
                      </text>
                    </g>
                  ))}
                </svg>
              )}
              {/* 画板框：带的组的边界，按缩放画成虚线框 + 名字 */}
              {doc.layers.filter((l) => isArtboard(l)).map((l) => {
                const b = l.artboard;
                if (!b) return null;
                return (
                  <div
                    key={`ab-${l.id}`}
                    className="editor-artboard"
                    style={{
                      left: b.x * scale,
                      top: b.y * scale,
                      width: b.w * scale,
                      height: b.h * scale,
                    }}
                  >
                    <span className="editor-artboard-name">{l.name}</span>
                  </div>
                );
              })}
              {/* 切片框：导出区域，按显示开关隐藏 */}
              {showSlicesOverlay &&
                (slicePreview ?? doc.slices ?? []).map((sl, i) => (
                  <div
                    key={`sl-${i}`}
                    className="editor-slice"
                    style={{
                      left: sl.x * scale,
                      top: sl.y * scale,
                      width: sl.w * scale,
                      height: sl.h * scale,
                    }}
                  >
                    <span className="editor-slice-name">{sl.name}</span>
                  </div>
                ))}
              {/* 图层边界：只在打开「视图 > 显示 > 图层边缘」时画当前层 */}
              {showLayerEdges && layerEdges && (
                <div
                  className="editor-layer-edges"
                  style={{
                    left: layerEdges.x * scale,
                    top: layerEdges.y * scale,
                    width: layerEdges.w * scale,
                    height: layerEdges.h * scale,
                  }}
                />
              )}
              {/* 网格：跟随缩放的重复线，只作视觉参考 */}
              {showGrid && (
                <div
                  className="editor-grid"
                  aria-hidden="true"
                  style={{ backgroundSize: `${prefs.gridSize * scale}px ${prefs.gridSize * scale}px` }}
                />
              )}
              {/* 参考线：从标尺里拉出来的对齐线，纯浮层，不进像素也不进历史 */}
              {extras && showGuides && (guides.x.length > 0 || guides.y.length > 0) && (
                <div className="editor-guides" aria-hidden="true">
                  {guides.x.map((gx, i) =>
                    (guideInArtboardX(gx) ? showArtboardGuides : showCanvasGuides) ? (
                      <div
                        key={`gx-${i}`}
                        className="editor-guide is-v"
                        style={{ left: gx * scale }}
                      />
                    ) : null,
                  )}
                  {guides.y.map((gy, i) =>
                    (guideInArtboardY(gy) ? showArtboardGuides : showCanvasGuides) ? (
                      <div
                        key={`gy-${i}`}
                        className="editor-guide is-h"
                        style={{ top: gy * scale }}
                      />
                    ) : null,
                  )}
                </div>
              )}
              {/* 像素网格：放大到 800% 以上才画，否则格子会糊成一片灰 */}
              {extras && showPixelGrid && scale >= 8 && (
                <div
                  className="editor-pixelgrid"
                  aria-hidden="true"
                  style={{ backgroundSize: `${scale}px ${scale}px` }}
                />
              )}
              {/* 标尺：贴着画布上沿 / 左沿的刻度条，随缩放和对齐画布原点。
                  从刻度条上按住往里拖，就能拉出新参考线。 */}
              {showRulers && (
                <>
                  <div
                    className="editor-ruler editor-ruler-h"
                    title={`标尺单位：${prefs.rulerUnit}`}
                    style={{ backgroundSize: `${rulerTicks(prefs.rulerUnit)[0] * scale}px 100%, ${rulerTicks(prefs.rulerUnit)[1] * scale}px 100%` }}
                    onPointerDown={onRulerDown("y")}
                    onPointerMove={onRulerMove}
                    onPointerUp={onRulerUp}
                    onPointerCancel={onRulerUp}
                  />
                  <div
                    className="editor-ruler editor-ruler-v"
                    title={`标尺单位：${prefs.rulerUnit}`}
                    style={{ backgroundSize: `100% ${rulerTicks(prefs.rulerUnit)[0] * scale}px, 100% ${rulerTicks(prefs.rulerUnit)[1] * scale}px` }}
                    onPointerDown={onRulerDown("x")}
                    onPointerMove={onRulerMove}
                    onPointerUp={onRulerUp}
                    onPointerCancel={onRulerUp}
                  />
                </>
              )}
              {/* 跟随光标：笔尖圆圈 / 吸管取样环，纯展示，不接事件 */}
              <div className="editor-cursor" ref={cursorRef} data-mode="none" aria-hidden="true">
                <div className="editor-cursor-ring" ref={cursorRingRef} />
                <div className="editor-cursor-dot" />
                <div className="editor-cursor-pick">
                  <span className="editor-cursor-swatch" ref={cursorSwatchRef} />
                  <span className="editor-cursor-hex" ref={cursorHexRef}>#000000</span>
                </div>
              </div>
              {/* 文字输入：贴在落点上的输入框，字号 / 行距 / 对齐与最终像素一致。
                  确认后整段栅格化成像素，之后与画笔画的没有任何区别。 */}
              {textEdit && (
                <div
                  className="editor-textbox"
                  style={{ left: textEdit.x * scale, top: textEdit.y * scale }}
                >
                  <textarea
                    className="editor-textarea"
                    autoFocus
                    wrap="off"
                    spellCheck={false}
                    rows={textBoxRows}
                    value={textEdit.value}
                    placeholder={zh.options.textPlaceholder}
                    aria-label={zh.tools.text}
                    onChange={(e) =>
                      setTextEdit((v) => (v ? { ...v, value: e.target.value } : v))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setTextEdit(null);
                        return;
                      }
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        commitText();
                      }
                    }}
                    style={{
                      width: `${textBoxWidth}px`,
                      font: textBoxFont,
                      lineHeight: `${textBoxLine}px`,
                      color: fg,
                      textAlign: textSet.align,
                    }}
                  />
                  <div className="editor-textbox-bar">
                    <button type="button" className="btn-primary btn-sm" onClick={commitText}>
                      {zh.dialog.confirm}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => setTextEdit(null)}
                    >
                      {zh.dialog.cancel}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        <RightDock
          open={dockOpen}
          onToggle={toggleDock}
          order={dockOrder}
          onOrderChange={setDockOrder}
          detached={dockDetached}
          onDetachedChange={setDockDetached}
          locked={prefs.workspaceLocked}
          footer={<LayersFooter doc={doc} onChange={onCommit} onMaskEdit={setMaskEdit} />}
          navigator={
            <NavigatorPanel
              docW={docW}
              docH={docH}
              source={compRef.current}
              version={revision}
              scale={scale}
              viewportW={viewportSize.w}
              viewportH={viewportSize.h}
              panX={pan.x}
              panY={pan.y}
              onCenter={(x, y) =>
                setPan({
                  x: viewportSize.w / 2 - x * scale,
                  y: viewportSize.h / 2 - y * scale,
                })
              }
              onZoom={zoom}
            />
          }
          histogram={
            <HistogramPanel
              source={compRef.current}
              layerSource={
                activeLayer(doc)?.kind === "pixel" ? activeLayer(doc)!.surface : null
              }
              samplers={colorSamplers}
              samplerActive={samplerMode}
              onToggleSampler={() => setSamplerMode((v) => !v)}
              onRemoveSampler={(i) => setColorSamplers(colorSamplers.filter((_, k) => k !== i))}
            />
          }
          scopes={<ScopesPanel source={compRef.current} />}
          info={<InfoPanel read={readInfo} />}
          brushes={
            <BrushGallery
              docked
              brush={brush}
              onPatch={(patch) => setBrush((b) => ({ ...b, ...patch }))}
            />
          }
          guides={
            <GuidesPanel
              guides={guides}
              width={docW}
              height={docH}
              show={showGuides}
              locked={guidesLocked}
              snap={snapGuides}
              onShow={setShowGuides}
              onLock={setGuidesLocked}
              onSnap={setSnapGuides}
              onRemove={(axis, index) => {
                setGuides((g) => {
                  const next = { x: [...g.x], y: [...g.y] };
                  next[axis].splice(index, 1);
                  return next;
                });
                scheduleRenderRef.current();
              }}
              onClear={() => {
                setGuides({ x: [], y: [] });
                setToast("已清除全部参考线");
                scheduleRenderRef.current();
              }}
              onNew={(axis) => setGuideDialog({ axis, pos: String(axis === "y" ? Math.round(docW / 2) : Math.round(docH / 2)) })}
              onFocus={(axis, pos) => {
                setToast(`参考线 ${axis === "y" ? "垂直" : "水平"} ${Math.round(pos)} px`);
              }}
            />
          }
          grade={
            gradeLayer ? (
              <GradePanel
                doc={doc}
                layer={gradeLayer}
                onStartPen={startPen}
                layers={gradeAll}
                onSelectLayer={(id) => onCommit(selectLayer(doc, id), "切换到调色层")}
                onToggleVisible={(id, nextVisible) =>
                  onCommit(updateLayer(doc, id, { visible: nextVisible }), "调色层显示")
                }
                onDeleteLayer={(id) => onCommit(removeLayers(doc, [id]), "删除调色层")}
                onChange={onCommit}
                onPreview={previewDoc}
                onOverlayChange={setGradeOverlay}
                showAll={gradeShowAll}
                onToggleShowAll={() => setGradeShowAll((v) => !v)}
              />
            ) : (
              <div className="grade-create">
                {/**
                 * 没选中调色层时：把文档里已有的调色层列出来，点一下切回去继续改。
                 * 光给一个"新建"按钮会让用户以为之前调的那层没了 —— 那正是"改不回去"的来源。
                 */}
                {gradeAll.length > 0 && (
                  <div className="grade-pick">
                    {gradeAll.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        className="grade-pick-item"
                        onClick={() => onCommit(selectLayer(doc, l.id), "切换到调色层")}
                      >
                        {l.name}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() =>
                    onCommit(addAdjustLayer(doc, newAdjustState("grade")), "新建调色台")
                  }
                >
                  新建调色层
                </button>
              </div>
            )
          }
          color={
            <ColorPanel
              fg={fg}
              bg={bg}
              onFg={setFg}
              onBg={setBg}
              onSwap={swapColors}
              onReset={resetColors}
              onPickTool={pickTool}
            />
          }
          properties={
            <PropertiesPanel
              doc={doc}
              onChange={onCommit}
              onPreview={previewDoc}
              compSource={compRef.current}
            />
          }
          layers={
            <LayersPanel
              doc={doc}
              onChange={onCommit}
              onPreview={previewDoc}
              // 切换活动层必须写回文档状态，不能只写画布预览 ref。
              // 用 props.onPreview（App.preview → setDocs）更新状态但不入撤销栈。
              onSelectLayer={(id) => {
                // 切换图层时退出矢量蒙版路径编辑，避免编辑到旧层
                if (vmEditRef.current && vmEditRef.current.layerId !== id) {
                  vmEditRef.current = null;
                  scheduleRenderRef.current();
                }
                if (doc.activeLayerId !== id || doc.selectedLayerIds?.length) {
                  onPreview({
                    ...selectLayer(doc, id),
                    selectedLayerIds: undefined,
                  });
                }
              }}
              onSelectLayers={(ids, activeId) => {
                onPreview({
                  ...selectLayer(doc, activeId),
                  selectedLayerIds: ids.length > 1 ? ids : undefined,
                });
              }}
              // 双击图层行 → 智能对象开「编辑源内容」，其余图层开样式（PS 的习惯）
              onOpenLayerStyle={(layerId) => {
                const l = doc.layers.find((x) => x.id === layerId);
                if (l?.smart) {
                  const instId = l.smartInstanceId ?? newSmartInstanceId();
                  if (!l.smartInstanceId) {
                    onPreview(updateLayer(doc, l.id, { smartInstanceId: instId }));
                  }
                  setSmartSourceEdit({ instanceId: instId });
                } else {
                  setStyleDialog("blend");
                }
              }}
              // 智能滤镜行：眼睛/复制/删除/混合选项，全部真渲染滤镜栈
              onSmartFilterOp={(op, index, opts) => {
                const labels: Record<string, string> = {
                  toggle: "切换智能滤镜",
                  dup: "复制智能滤镜",
                  del: "删除智能滤镜",
                  blend: "智能滤镜混合选项",
                };
                const cur = doc.layers.find((l) => l.id === doc.activeLayerId);
                const curFilter = cur?.smartFilters?.[index];
                const run = () => {
                  switch (op) {
                    case "toggle":
                      return setSmartFilterOptions(doc, index, { enabled: !(curFilter?.enabled ?? false) });
                    case "dup":
                      return duplicateSmartFilter(doc, index);
                    case "del":
                      return deleteSmartFilter(doc, index);
                    case "blend":
                      return setSmartFilterOptions(doc, index, {
                        blend: opts?.blend ?? curFilter?.blend ?? "normal",
                        opacity: opts?.opacity ?? curFilter?.opacity ?? 1,
                      });
                    default:
                      return doc;
                  }
                };
                const next = run();
                if (next !== doc) onCommit(next, labels[op]);
              }}
              maskEdit={maskEdit}
              onMaskEdit={setMaskEdit}
              channelVis={channelVis}
              activeChannel={activeChannel}
              onChannel={pickChannel}
              onSaveSelection={() => {
                if (!hasSelection) {
                  setToast(zh.dialog.channelSaveEmpty);
                  return;
                }
                setSaveSelOpen(true);
              }}
              onLoadSelection={() => {
                if (alphaChannelsOf(doc).length === 0) {
                  setToast(zh.dialog.channelLoadEmpty);
                  return;
                }
                setLoadSelOpen(true);
              }}
              onChannelCalc={() => setCalcOpen(true)}
              viewAlpha={viewAlpha}
              onViewAlpha={setViewAlpha}
              tab={layersPanelTab}
              onTabChange={setLayersPanelTab}
              activePathId={activePathId}
              onActivePath={setActivePathId}
              /* 路径落像素：填充 / 描边都写进活动层，走 replaceLayerSurface，
                 撤销栈拿到的是完整快照，路径本身仍然保留（PS 同款语义）。 */
              /* 按路径建立矢量蒙版：路径不落像素，只变成这层的形状约束 */
              onPathMakeMask={(vm, name) => {
                const cur = activeLayer(doc);
                if (!cur) {
                  setToast("先选中一个图层");
                  return;
                }
                const mask = newVectorMask("path", vm.points, vm.closed);
                if (vm.holes && vm.holes.length > 0) mask.holes = vm.holes;
                mask.density = vm.density;
                mask.feather = vm.feather;
                onCommit(
                  updateLayer(doc, cur.id, { vectorMask: mask }),
                  zh.panel.pathVectorMask,
                );
                setToast(`已按${name ? `「${name}」` : "当前路径"}建立矢量蒙版`);
              }}
              onPathFill={(vm, name) => {
                const cur = activeLayer(doc);
                if (!cur || cur.kind !== "pixel") {
                  setToast("先选中一个像素图层（路径只能落到像素层上）");
                  return;
                }
                const next = fillPathSurface(cur.surface, vm, doc.width, doc.height, fg, 1);
                if (!next) {
                  setToast("这条路径没有可填充的区域");
                  return;
                }
                onCommit(
                  { ...replaceLayerSurface(doc, cur.id, next), dirty: true },
                  zh.panel.pathFill,
                );
                setToast(`已用前景色 ${fg} 填充${name ? `「${name}」` : "路径"}`);
              }}
              onPathStroke={(vm, name) => {
                const cur = activeLayer(doc);
                if (!cur || cur.kind !== "pixel") {
                  setToast("先选中一个像素图层（路径只能落到像素层上）");
                  return;
                }
                const width = Math.max(1, brushRef.current.size);
                const next = strokePathSurface(
                  cur.surface,
                  vm,
                  doc.width,
                  doc.height,
                  fg,
                  width,
                  1,
                );
                if (!next) {
                  setToast("这条路径没有可描边的轮廓");
                  return;
                }
                onCommit(
                  { ...replaceLayerSurface(doc, cur.id, next), dirty: true },
                  zh.panel.pathStroke,
                );
                setToast(`已按 ${Math.round(width)}px 描边${name ? `「${name}」` : "路径"}`);
              }}
              onPathLoadSelection={(vm, e) => {                const sel = pathToSelection(vm, doc.width, doc.height);
                if (!sel) {
                  setToast("这条路径没有可载入的区域");
                  return;
                }
                const mode = e.shiftKey && e.altKey
                  ? "intersect"
                  : e.shiftKey
                    ? "add"
                    : e.altKey
                      ? "subtract"
                      : "new";
                onCommit(
                  setSelection(
                    doc,
                    mode === "new" ? sel : combineSelection(doc.selection, sel, mode),
                  ),
                  zh.panel.pathLoadSel,
                );
                setToast("已把路径载入为选区");
              }}
              pathSel={pathSel}
              onPathSel={setPathSel}
              /* 上下移动一位：列表第一条就是最上面那条，与 PS 的叠放顺序一致 */
              onPathMove={(id, dir) => {
                const paths = doc.paths ?? [];
                const i = paths.findIndex((p) => p.id === id);
                const j = i + dir;
                if (i < 0 || j < 0 || j >= paths.length) return;
                const next = [...paths];
                const [moved] = next.splice(i, 1);
                next.splice(j, 0, moved);
                onCommit(
                  { ...doc, paths: next },
                  dir < 0 ? zh.panel.pathMoveUp : zh.panel.pathMoveDown,
                );
              }}
              /* 布尔运算：对选中的路径依次归并成一条，名字沿用第一条（PS 也保留顶层的名字） */
              onPathBool={(op) => {
                const paths = doc.paths ?? [];
                const picked = pathSel
                  .map((id) => paths.find((p) => p.id === id))
                  .filter((p): p is NonNullable<typeof p> => !!p);
                if (picked.length < 2) {
                  setToast("选中两条以上路径再做布尔运算");
                  return;
                }
                let acc = picked[0].path;
                for (let i = 1; i < picked.length; i += 1) {
                  const nextVm = combinePaths(acc, picked[i].path, op, doc.width, doc.height);
                  if (!nextVm) {
                    setToast("路径为空，运算没有结果");
                    return;
                  }
                  acc = nextVm;
                }
                const keepId = picked[0].id;
                const merged = { ...picked[0].path, ...acc, density: 100, feather: 0, enabled: true };
                const nextPaths = paths
                  .filter((p) => !pathSel.includes(p.id) || p.id === keepId)
                  .map((p) => (p.id === keepId ? { ...p, path: merged } : p));
                const labels: Record<string, string> = {
                  union: zh.panel.pathUnion,
                  subtract: zh.panel.pathSubtract,
                  intersect: zh.panel.pathIntersect,
                  exclude: zh.panel.pathExclude,
                };
                onCommit({ ...doc, paths: nextPaths }, labels[op]);
                setPathSel([keepId]);
                setActivePathId(keepId);
                setToast(`已${labels[op]}：${picked.length} 条合成 1 条`);
              }}
              onPathSaveWork={() => {                const wp = doc.workPathVector;
                if (!wp || wp.points.length < 2) {
                  setToast("还没有工作路径：用钢笔工具画一条，或「文字 > 创建工作路径」");
                  return;
                }
                const paths = doc.paths ?? [];
                const entry = makeDocPath(wp, nextPathName(paths.map((p) => p.name)));
                onCommit({ ...doc, paths: [...paths, entry] }, zh.panel.pathSaveWork);
                setActivePathId(entry.id);
                setToast(`工作路径已存为「${entry.name}」`);
              }}
              onPathFromSelection={() => {
                const sel = doc.selection;
                if (!sel || isSelectionEmpty(sel)) {
                  setToast("先建立一个选区，再「从选区生成路径」");
                  return;
                }
                const vm = selectionToPath(sel);
                if (!vm) {
                  setToast("选区轮廓为空，生成不了路径");
                  return;
                }
                const paths = doc.paths ?? [];
                const entry = makeDocPath(vm, nextPathName(paths.map((p) => p.name)));
                onCommit({ ...doc, paths: [...paths, entry] }, zh.panel.pathFromSelection);
                setActivePathId(entry.id);
                setToast(`已由选区生成「${entry.name}」`);
              }}
              onLayerContextMenu={openLayerMenu}
              onMaskContextMenu={openMaskMenu}
            />
          }
          history={
            <HistoryPanel
              labels={historyLabels}
              index={historyIndex}
              onJump={onHistoryJump}
              thumbs={historyThumbs}
            />
          }
        />
      </div>

      <StatusBar
        doc={doc}
        scale={scale}
        tool={tool}
        rotation={viewRot}
        onRotateReset={() => {
          setViewRotation(0);
          applyPanDom();
        }}
        onSizeClick={() => setSizeDialog("image")}
        onCanvasClick={() => setSizeDialog("canvas")}
        historyBytes={historyBytes}
      />

      {palette && (
        <CommandPalette commands={commands} onClose={() => setPalette(false)} />
      )}
      {modal !== null && (
        <InfoModals which={modal} info={info} onClose={() => setModal(null)} />
      )}
      {/* 新建参考线：方向 + 位置，位置以文档像素计 */}
      {guideDialog && (
        <DraggableModal
          id="new-guide"
          title={zh.dialog.newGuideTitle}
          onClose={() => setGuideDialog(null)}
          width={400}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setGuideDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={submitGuide}>
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">{zh.dialog.newGuideHint}</p>
          <div className="field-row">
            <div className="field">
              <span className="field-label">{zh.dialog.guideOrientation}</span>
              <div className="editor-ws" role="group" aria-label={zh.dialog.guideOrientation}>
                <button
                  type="button"
                  className={guideDialog.axis === "y" ? "ws-btn is-on" : "ws-btn"}
                  onClick={() =>
                    setGuideDialog((v) => (v ? { ...v, axis: "y" } : v))
                  }
                >
                  {zh.dialog.guideHorizontal}
                </button>
                <button
                  type="button"
                  className={guideDialog.axis === "x" ? "ws-btn is-on" : "ws-btn"}
                  onClick={() =>
                    setGuideDialog((v) => (v ? { ...v, axis: "x" } : v))
                  }
                >
                  {zh.dialog.guideVertical}
                </button>
              </div>
            </div>
            <label className="field">
              <span className="field-label">{zh.dialog.guidePosition}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={0}
                  max={guideDialog.axis === "x" ? docW : docH}
                  value={guideDialog.pos}
                  autoFocus
                  onChange={(e) => {
                    const pos = e.target.value;
                    setGuideDialog((v) => (v ? { ...v, pos } : v));
                  }}
                  onKeyDown={(e) => e.key === "Enter" && submitGuide()}
                />
                <span className="field-unit">{zh.dialog.px}</span>
              </span>
            </label>
          </div>
        </DraggableModal>
      )}
      {/* 图像 > 图像旋转 > 任意角度：真预览 + 插值的参数窗口 */}
      {rotateDialog && (
        <RotateCanvasDialog
          doc={doc}
          initialAngle={Number.parseFloat(rotateDialog.angle) || 0}
          onApply={(next, label) => {
            onCommit(next, label);
            setRotateDialog(null);
          }}
          onClose={() => setRotateDialog(null)}
        />
      )}
      {/* 图像菜单：颜色模式 / 应用图像 / 陷印 / 测量等 */}
      {imageOps && (
        <ImageOpsDialog
          kind={imageOps}
          doc={doc}
          onApply={(next, label) => onCommit(next, label)}
          onToast={setToast}
          onClose={() => setImageOps(null)}
        />
      )}
      {/* 文件 > 导出 > 存储为 Web 所用格式 */}
      {webOpts && (
        <DraggableModal
          id="export-web"
          title="存储为 Web 所用格式"
          onClose={() => setWebOpts(null)}
          width={440}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setWebOpts(null)}>
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={() => void saveForWeb()}>
                存储…
              </button>
            </>
          }
        >
          <div className="pref-seg">
            {(["png", "jpg", "webp"] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`pref-seg-btn${webOpts.format === f ? " is-on" : ""}`}
                onClick={() => setWebOpts({ ...webOpts, format: f })}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="field-label">质量</span>
            <span className="field-input">
              <input
                type="number"
                min={10}
                max={100}
                value={webOpts.quality}
                onChange={(e) => setWebOpts({ ...webOpts, quality: Number(e.target.value) || 80 })}
              />
              <span className="field-unit">%</span>
            </span>
          </label>
          <label className="field">
            <span className="field-label">缩放</span>
            <span className="field-input">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={4}
                value={webOpts.scale}
                onChange={(e) => setWebOpts({ ...webOpts, scale: Number(e.target.value) || 1 })}
              />
              <span className="field-unit">×</span>
            </span>
          </label>
          <p className="isz-hint">
            输出尺寸：{Math.round(docW * webOpts.scale)} × {Math.round(docH * webOpts.scale)} px
            （质量只对 JPG / WebP 有效）
          </p>
        </DraggableModal>
      )}
      {/* 文件 > 导出 > 渲染视频（帧序列 → GIF 动图） */}
      {renderVideo && (
        <DraggableModal
          id="export-gif"
          title="渲染视频（导出 GIF 动图）"
          onClose={() => setRenderVideo(null)}
          width={440}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setRenderVideo(null)}>
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={() => void renderVideoGif()}>
                渲染…
              </button>
            </>
          }
        >
          <label className="field">
            <span className="field-label">缩放</span>
            <span className="field-input">
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={4}
                value={renderVideo.scale}
                onChange={(e) =>
                  setRenderVideo({ ...renderVideo, scale: Number(e.target.value) || 1 })
                }
              />
              <span className="field-unit">×</span>
            </span>
          </label>
          <label className="field">
            <span className="field-label">最长边上限</span>
            <span className="field-input">
              <input
                type="number"
                step={128}
                min={64}
                max={4096}
                value={renderVideo.maxSide}
                onChange={(e) =>
                  setRenderVideo({ ...renderVideo, maxSide: Number(e.target.value) || 1024 })
                }
              />
              <span className="field-unit">px</span>
            </span>
          </label>
          <p className="isz-hint">
            把视频图层的每一帧按图层栈合成后导出为 GIF 动图（循环播放）。
            GIF 没有半透明与 HDR，透明区按白底导出；大图会被压到最长边上限再编码。
          </p>
        </DraggableModal>
      )}
      {/* 文件 > 脚本 > 浏览（Bridge 式文件夹浏览） */}
      {browseOpen && (
        <BrowseDialog onClose={() => setBrowseOpen(false)} onOpenDoc={onOpenDoc} />
      )}
      {/* 文件 > 打开 EXR 部件 */}
      {exrPath && (
        <ExrDialog path={exrPath} onClose={() => setExrPath(null)} onOpenDoc={onOpenDoc} />
      )}
      {/* 文件 > 自动 > 创建 Droplet / 文件 > 脚本 > 脚本事件管理器 */}
      {automate === "droplet" && (
        <CreateDropletDialog onClose={() => setAutomate(null)} onDone={setToast} />
      )}
      {automate === "events" && (
        <ScriptEventsDialog onClose={() => setAutomate(null)} onDone={setToast} />
      )}
      {/* 编辑 > 检查拼写（文本层的排版与错拼检查） */}
      {proofread && (
        <DraggableModal
          id="spell-check"
          title="检查拼写"
          onClose={() => setProofread(null)}
          width={520}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setProofread(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={proofread.issues.length === 0}
                onClick={() => {
                  const t = doc.layers.find((l) => l.id === proofread.layerId);
                  if (!t || !hasText(t)) {
                    setProofread(null);
                    return;
                  }
                  const fixed = applyFixes(t.text.content, proofread.issues);
                  onCommit(updateText(doc, t.id, { content: fixed }), "修正排版问题");
                  setProofread(null);
                  setToast(`已修正 ${proofread.issues.length} 处`);
                }}
              >
                全部修正
              </button>
            </>
          }
        >
          <p className="isz-hint">
            这不是词典拼写检查（那需要一本词典）。这里报的是**不需要词典就能确证**的问题：
            重复词、中英之间缺空格、全角半角混用、多余空格、中文句末英文句点、高频错拼。
          </p>
          {proofread.issues.length === 0 ? (
            <p className="isz-hint">没发现问题。</p>
          ) : (
            <table className="util-table">
              <tbody>
                {proofread.issues.map((it, i) => (
                  <tr key={`${it.index}-${i}`}>
                    <td style={{ width: "18%" }}>{ISSUE_LABEL[it.kind]}</td>
                    <td>
                      <code>{it.found}</code> → <code>{it.fix || "（删除）"}</code>
                      <span className="isz-hint" style={{ marginLeft: 8 }}>
                        {it.message}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </DraggableModal>
      )}
      {/* 文件 > 脚本 > 统计 */}
      {statsDialog && (
        <DraggableModal
          id="doc-stats"
          title="统计"
          onClose={() => setStatsDialog(null)}
          width={420}
          footer={
            <button type="button" className="btn-primary btn-sm" onClick={() => setStatsDialog(null)}>
              {zh.preferences.done}
            </button>
          }
        >
          <p className="isz-hint">对「整档合成结果」抽样统计（最长边 512，形状不变）。</p>
          <table className="util-table">
            <tbody>
              <tr>
                <td>像素数</td>
                <td>{statsDialog.pixels.toLocaleString()}</td>
              </tr>
              <tr>
                <td>平均亮度</td>
                <td>{statsDialog.mean}</td>
              </tr>
              <tr>
                <td>亮度中位数</td>
                <td>{statsDialog.median}</td>
              </tr>
              <tr>
                <td>R / G / B 均值</td>
                <td>
                  {statsDialog.r} / {statsDialog.g} / {statsDialog.b}
                </td>
              </tr>
            </tbody>
          </table>
        </DraggableModal>
      )}
      {/* 视图 > 32 位预览选项 */}
      {preview32Dialog && (
        <DraggableModal
          id="preview-32bit"
          title="32 位预览选项"
          onClose={() => setPreview32Dialog(false)}
          width={440}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setPreview32Dialog(false)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  setPreview32({ ...preview32, on: true });
                  setPreview32Dialog(false);
                  setToast("已应用显示补偿（只影响屏幕，不改像素）");
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            显示补偿只改变屏幕上的观感，一个像素都不动 —— 用来在暗部/高光里看细节。
          </p>
          <label className="field">
            <span className="field-label">曝光</span>
            <span className="field-input">
              <input
                type="number"
                step={0.1}
                min={-4}
                max={4}
                value={preview32.exposure}
                onChange={(e) =>
                  setPreview32({ ...preview32, exposure: Number.parseFloat(e.target.value) || 0 })
                }
              />
              <span className="field-unit">档</span>
            </span>
          </label>
          <label className="field">
            <span className="field-label">伽马</span>
            <span className="field-input">
              <input
                type="number"
                step={0.05}
                min={0.2}
                max={4}
                value={preview32.gamma}
                onChange={(e) =>
                  setPreview32({ ...preview32, gamma: Number.parseFloat(e.target.value) || 1 })
                }
              />
            </span>
          </label>
          <div className="isz-row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setPreview32({ on: false, exposure: 0, gamma: 1 });
                setToast("已关闭显示补偿");
              }}
            >
              关闭补偿
            </button>
          </div>
        </DraggableModal>
      )}

      {/* 视图 > 显示 > 显示额外内容选项 */}
      {extrasDialog && (
        <DraggableModal
          id="extras-options"
          title="显示额外内容选项"
          onClose={() => setExtrasDialog(false)}
          width={420}
          footer={
            <button type="button" className="btn-primary btn-sm" onClick={() => setExtrasDialog(false)}>
              {zh.preferences.done}
            </button>
          }
        >
          <p className="isz-hint">这些开关都是屏幕上的辅助显示，不影响像素。</p>
          {(
            [
              ["图层边缘", showLayerEdges, setShowLayerEdges],
              ["选区边缘（蚂蚁线）", showSelectionEdges, setShowSelectionEdges],
              ["网格", showGrid, setShowGrid],
              ["参考线", showGuides, setShowGuides],
              ["画布参考线", showCanvasGuides, setShowCanvasGuides],
              ["画板参考线", showArtboardGuides, setShowArtboardGuides],
              ["计数标记", showCountersOverlay, setShowCountersOverlay],
              ["智能参考线", smartGuides, setSmartGuides],
              ["切片", showSlicesOverlay, setShowSlicesOverlay],
              ["注释", showNotes, setShowNotes],
              ["像素网格", showPixelGrid, setShowPixelGrid],
              ["画笔预览", showBrushPreview, setShowBrushPreview],
              ["变形网格", showWarpMesh, setShowWarpMesh],
              ["编辑图钉", showWarpPins, setShowWarpPins],
              ["目标路径", showTargetPath, setShowTargetPath],
            ] as [string, boolean, (v: (b: boolean) => boolean) => void][]
          ).map(([label, value, setter]) => (
            <label className="isz-check" key={label}>
              <input type="checkbox" checked={value} onChange={() => setter((v) => !v)} />
              {label}
            </label>
          ))}
        </DraggableModal>
      )}
      {/* 文件 > 文件简介 */}
      {infoDialog && (
        <DraggableModal
          id="file-info"
          title="文件简介"
          onClose={() => setInfoDialog(null)}
          width={460}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setInfoDialog(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  onCommit({ ...doc, name: infoDialog.title.trim() || doc.name }, "文件简介");
                  setInfoDialog(null);
                  setToast("文件信息已更新");
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">文档标题会显示在标签页与最近文件里。</p>
          <div className="isz-row">
            <label className="field">
              <span className="field-label">标题</span>
              <span className="field-input">
                <input
                  type="text"
                  value={infoDialog.title}
                  onChange={(e) => setInfoDialog({ ...infoDialog, title: e.target.value })}
                />
              </span>
            </label>
          </div>
          <p className="isz-hint">
            作者 / 描述这类元数据目前只随工程保存标题 —— 不做的字段不摆在界面上。
          </p>
        </DraggableModal>
      )}
      {/* 辅助面板（信息 / 测量 / 注释 / 色板 / 样式 / 图案 / 调整 / 渐变 / 复合 / 时间轴…） */}
      {utilPanel && (
        <UtilityPanel
          kind={utilPanel}
          doc={doc}
          cursor={cursorDoc ?? undefined}
          cloneAnchor={anchor}
          onCloneAnchor={(p) => setAnchor(p)}
          fg={fg}
          onFg={setFg}
          onApply={(next, label) => onCommit(next, label)}
          docs={docs}
          onOpenDoc={onOpenDoc}
          onClose={() => setUtilPanel(null)}
          onion={onion}
          onOnion={(patch) => setOnion((s) => ({ ...s, ...patch }))}
          tool={tool}
          brush={brush}
          onToolChange={(t) => setToolChoice(t as ToolId)}
          onBrush={(patch) => setBrush((b) => ({ ...b, ...patch }))}
        />
      )}
      {playbackOpen && (
        <StrokePlaybackPanel
          recording={recording}
          recordingActive={recordingActive}
          playing={playing}
          progress={progress}
          speed={playbackSpeed}
          onStart={startRecording}
          onStop={stopRecording}
          onPlayPause={() => (playing ? setPlaying(false) : beginPlayback())}
          onSpeed={setPlaybackSpeed}
          onSeek={seekPlayback}
          onBake={bakePlayback}
          onClose={() => {
            setPlaying(false);
            setPlaybackOpen(false);
          }}
        />
      )}
      {/* 文字面板（字符 / 段落 / 字形 / 样式） */}
      {textPanel && (
        <TextPanel
          tab={textPanel}
          doc={doc}
          onApply={(next, label) => onCommit(next, label)}
          onClose={() => setTextPanel(null)}
        />
      )}
      {/* 文字 > 弯曲文字 */}
      {warpTextDialog && (
        <DraggableModal
          id="text-warp"
          title="弯曲文字"
          onClose={() => setWarpTextDialog(null)}
          width={420}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setWarpTextDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const t = activeTextLayer(doc);
                  if (!t) {
                    setToast("先选中一个文本层");
                    setWarpTextDialog(null);
                    return;
                  }
                  const amount = Number.parseFloat(warpTextDialog.amount) || 0;
                  onCommit(
                    updateTextSettings(doc, t.id, {
                      warp: warpTextDialog.warp as never,
                      warpAmount: Math.max(-100, Math.min(100, amount)),
                    }),
                    "弯曲文字",
                  );
                  setWarpTextDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">弯曲作用于整个文字块；强度 0 表示不弯。</p>
          <label className="field">
            <span className="field-label">样式</span>
            <span className="field-input">
              <select
                value={warpTextDialog.warp}
                onChange={(e) => setWarpTextDialog({ ...warpTextDialog, warp: e.target.value })}
              >
                {WARP_STYLES.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field">
            <span className="field-label">强度</span>
            <span className="field-input">
              <input
                type="number"
                min={-100}
                max={100}
                value={warpTextDialog.amount}
                onChange={(e) => setWarpTextDialog({ ...warpTextDialog, amount: e.target.value })}
              />
              <span className="field-unit">%</span>
            </span>
          </label>
        </DraggableModal>
      )}
      {/* 图层样式：混合选项 / 全局光 / 缩放效果 */}
      {styleDialog && styleDialog !== "blend" && (
        <DraggableModal
          id="style-light-scale"
          title={
            styleDialog === "light" ? "全局光" : "缩放效果"
          }
          onClose={() => setStyleDialog(null)}
          width={480}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setStyleDialog(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const layers = doc.layers.map((l) => {
                    if (!l.styles?.length) return l;
                    const styles = styleDialog === "light"
                      ? applyGlobalLightToStyles(l.styles, Number.parseFloat(styleAngle) || 0)
                      : l.styles.map((st) => {
                      const k = Math.max(1, Number.parseFloat(styleScale) || 100) / 100;
                      return {
                        ...st,
                        size: Math.round(st.size * k),
                        distance: Math.round(st.distance * k),
                      };
                    });
                    return { ...l, styles };
                  });
                  onCommit(
                    { ...doc, layers, dirty: true },
                    styleDialog === "light" ? "全局光" : "缩放图层效果",
                  );
                  setStyleDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >

          {styleDialog === "light" && (
            <>
              <p className="isz-hint">
                全局光会把所有图层样式的光照方向统一到这个角度（投影、斜面的方向都跟着变）。
              </p>
              <label className="field">
                <span className="field-label">角度</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    max={360}
                    value={styleAngle}
                    onChange={(e) => setStyleAngle(e.target.value)}
                  />
                  <span className="field-unit">°</span>
                </span>
              </label>
            </>
          )}

          {styleDialog === "scale" && (
            <>
              <p className="isz-hint">
                按百分比缩放所有图层样式的大小与偏移距离（改画布尺寸后统一调效果量感用）。
              </p>
              <label className="field">
                <span className="field-label">缩放</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={1}
                    max={400}
                    value={styleScale}
                    onChange={(e) => setStyleScale(e.target.value)}
                  />
                  <span className="field-unit">%</span>
                </span>
              </label>
            </>
          )}
        </DraggableModal>
      )}
      {/* 图层样式（PS 双击图层打开的独立浮窗：左列表 + 右参数，可拖可缩不压画布） */}
      {styleDialog === "blend" && (() => {
        const cur = activeLayer(doc);
        if (!cur) return null;
        const instancesOf = (id: StyleId) =>
          (cur.styles ?? [])
            .map((s, i) => ({ s, i }))
            .filter((x) => x.s.id === id);
        const selId = styleSel.kind === "style" || styleSel.kind === "contour" || styleSel.kind === "texture"
          ? (styleSel.id as StyleId)
          : null;
        const selDef = selId ? styleDef(selId) : null;
        const selInstances = selId ? instancesOf(selId) : [];
        const selInstances0 = selInstances[0];
        const selDef0 = selDef;
        const toggleExpand = (id: string) => {
          setStyleExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        };
        return (
          <DraggableModal
            id="layer-style"
            title="图层样式"
            width={620}
            height={430}
            minWidth={520}
            minHeight={320}
            onClose={() => setStyleDialog(null)}
            footer={
            <div className="lsw-footer">
              <div className="lsw-footer-left">
                {styleSel.kind === "style" && selInstances0 && (
                  <>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        saveStyleDefault(selInstances0.s);
                        setToast(`${selDef0?.label ?? ""} ${zh.dialog.styleSetDefault}`);
                      }}
                    >
                      {zh.dialog.styleSetDefault}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        const def = styleDefaultOf(selInstances0.s.id);
                        onCommit(updateLayerStyleAt(doc, selInstances0.i, def), zh.dialog.styleResetDefault);
                      }}
                    >
                      {zh.dialog.styleResetDefault}
                    </button>
                  </>
                )}
                <button type="button" className="btn-ghost btn-sm" onClick={openStylePresetDialog}>
                  {zh.dialog.styleNewPreset}
                </button>
              </div>
              <button type="button" className="btn-primary btn-sm" onClick={() => setStyleDialog(null)}>
                {zh.preferences.done}
              </button>
            </div>
          }
          >
            <div className="lsw-wrap">
              {/* 左栏：样式列表（PS 同款顺序） */}
              <div className="lsw-list">
                <button
                  type="button"
                  className={styleSel.kind === "blend" ? "lsw-item is-sel" : "lsw-item"}
                  onClick={() => setStyleSel({ kind: "blend", id: "" })}
                >
                  混合选项
                </button>
                {STYLE_DEFS.map((def) => {
                  const insts = instancesOf(def.id);
                  const n = insts.length;
                  const hasKids = def.contour || def.texture;
                  const expanded = styleExpanded.has(def.id);
                  const contourInst = def.contour ? insts.find((x) => isContourActive(x.s.contour)) : undefined;
                  const textureInst = def.texture ? insts.find((x) => Boolean(x.s.textureId)) : undefined;
                  return (
                    <div
                      key={def.id}
                      className="lsw-group"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setCtxMenu({
                          x: e.clientX,
                          y: e.clientY,
                          entries: [
                            {
                              kind: "item",
                              label: zh.dialog.styleCtxParams,
                              onSelect: () => setStyleSel({ kind: "style", id: def.id }),
                            },
                            {
                              kind: "item",
                              label: zh.dialog.styleCtxAdd,
                              onSelect: () => {
                                onCommit(addLayerStyle(doc, def.id), `添加样式：${def.label}`);
                                setStyleSel({ kind: "style", id: def.id });
                              },
                            },
                            {
                              kind: "item",
                              label: zh.dialog.styleCtxToggle,
                              onSelect: () => {
                                let next = doc;
                                for (const { i } of insts) next = toggleLayerStyleAt(next, i);
                                onCommit(next, `${def.label}${zh.dialog.styleCtxToggle}`);
                              },
                            },
                            { kind: "sep" },
                            {
                              kind: "item",
                              label: zh.dialog.styleCtxRemove,
                              onSelect: () => {
                                let next = doc;
                                for (const { i } of [...insts].reverse()) next = removeLayerStyleAt(next, i);
                                onCommit(next, `${def.label}${zh.dialog.styleCtxRemove}`);
                              },
                            },
                          ],
                        });
                      }}
                    >
                      <div
                        className={
                          styleSel.kind === "style" && styleSel.id === def.id ? "lsw-item is-sel" : "lsw-item"
                        }
                      >
                        {hasKids ? (
                          <button
                            type="button"
                            className="lsw-caret"
                            title={expanded ? "收起" : "展开子项"}
                            onClick={() => toggleExpand(def.id)}
                          >
                            {expanded ? "▾" : "▸"}
                          </button>
                        ) : (
                          <span className="lsw-caret-spacer" />
                        )}
                        <button
                          type="button"
                          className="lsw-name"
                          onClick={() => setStyleSel({ kind: "style", id: def.id })}
                        >
                          {def.label}
                          {n > 1 && <span className="lsw-count">×{n}</span>}
                        </button>
                        <button
                          type="button"
                          className="lsw-add"
                          title={`再加一个 ${def.label}`}
                          onClick={() => {
                            const next = addLayerStyle(doc, def.id);
                            onCommit(next, `添加样式：${def.label}`);
                            setStyleSel({ kind: "style", id: def.id });
                          }}
                        >
                          +
                        </button>
                      </div>
                      {/* 展开面板：等高线 / 纹理子项（PS 同款，可独立勾选） */}
                      {expanded && hasKids && (
                        <div className="lsw-kids">
                          {def.contour && (
                            <label
                              className={
                                styleSel.kind === "contour" && styleSel.id === def.id
                                  ? "lsw-kid is-sel"
                                  : "lsw-kid"
                              }
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(contourInst)}
                                onChange={(e) => {
                                  const target = contourInst ?? insts[0];
                                  if (!target) {
                                    onCommit(addLayerStyle(doc, def.id), `添加样式：${def.label}`);
                                    return;
                                  }
                                  onCommit(
                                    updateLayerStyleAt(doc, target.i, {
                                      contour: e.target.checked ? "cone" : "linear",
                                    }),
                                    `${def.label}等高线`,
                                  );
                                }}
                              />
                              等高线
                            </label>
                          )}
                          {def.texture && (
                            <label
                              className={
                                styleSel.kind === "texture" && styleSel.id === def.id
                                  ? "lsw-kid is-sel"
                                  : "lsw-kid"
                              }
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(textureInst)}
                                onChange={(e) => {
                                  const target = textureInst ?? insts[0];
                                  if (!target) {
                                    onCommit(addLayerStyle(doc, def.id), `添加样式：${def.label}`);
                                    return;
                                  }
                                  onCommit(
                                    updateLayerStyleAt(doc, target.i, {
                                      textureId: e.target.checked ? "builtin:checker" : undefined,
                                    }),
                                    `${def.label}纹理`,
                                  );
                                }}
                              />
                              纹理
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {/* 右栏：所选条目的参数区 */}
              <div className="lsw-params">
                {styleSel.kind === "blend" && (
                  <>
                    <label className="field">
                      <span className="field-label">混合模式</span>
                      <span className="field-input">
                        <select
                          value={cur.blend}
                          onChange={(e) =>
                            onCommit(setBlend(doc, cur.id, e.target.value as never), "混合模式")
                          }
                        >
                          {BLEND_MODES.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                      </span>
                    </label>
                    <NumericField
                      label="不透明度"
                      value={cur.opacity}
                      min={0}
                      max={100}
                      step={1}
                      onChange={(v) => onCommit(setOpacity(doc, cur.id, v), "不透明度")}
                    />
                    <NumericField
                      label="填充"
                      value={cur.fillOpacity ?? 100}
                      min={0}
                      max={100}
                      step={1}
                      onChange={(v) => onCommit(setFillOpacity(doc, cur.id, v), "填充")}
                    />
                    <div className="lsw-advanced">
                      <span className="lsw-adv-title">{zh.dialog.blendAdvanced}</span>
                      <label className="isz-check">
                        <input
                          type="checkbox"
                          checked={cur.transparencyShape !== false}
                          onChange={(e) =>
                            onCommit(
                              updateLayer(doc, cur.id, { transparencyShape: e.target.checked }),
                              zh.dialog.blendTransparencyShape,
                            )
                          }
                        />
                        {zh.dialog.blendTransparencyShape}
                      </label>
                      <label className="isz-check">
                        <input
                          type="checkbox"
                          checked={cur.layerMaskHidesEffects !== false}
                          onChange={(e) =>
                            onCommit(
                              updateLayer(doc, cur.id, { layerMaskHidesEffects: e.target.checked }),
                              zh.dialog.blendMaskHidesEffects,
                            )
                          }
                        />
                        {zh.dialog.blendMaskHidesEffects}
                      </label>
                      <label className="isz-check">
                        <input
                          type="checkbox"
                          checked={cur.blendInterior ?? false}
                          onChange={(e) =>
                            onCommit(
                              updateLayer(doc, cur.id, { blendInterior: e.target.checked }),
                              zh.dialog.blendInterior,
                            )
                          }
                        />
                        {zh.dialog.blendInterior}
                      </label>
                      <label className="isz-check">
                        <input
                          type="checkbox"
                          checked={cur.blendClipped !== false}
                          onChange={(e) =>
                            onCommit(
                              updateLayer(doc, cur.id, { blendClipped: e.target.checked }),
                              zh.dialog.blendClipped,
                            )
                          }
                        />
                        {zh.dialog.blendClipped}
                      </label>
                      <label className="field">
                        <span className="field-label">{zh.dialog.knockout}</span>
                        <span className="field-input">
                          <select
                            value={cur.knockoutMode ?? "none"}
                            onChange={(e) =>
                              onCommit(
                                updateLayer(doc, cur.id, { knockoutMode: e.target.value as never }),
                                zh.dialog.knockout,
                              )
                            }
                          >
                            <option value="none">{zh.dialog.knockoutNone}</option>
                            <option value="shallow">{zh.dialog.knockoutShallow}</option>
                            <option value="deep">{zh.dialog.knockoutDeep}</option>
                          </select>
                        </span>
                      </label>
                    </div>
                    <p className="isz-hint">左侧点样式名进入参数；+ 再加一个同类效果（PS 支持两个投影）。</p>
                  </>
                )}
                {styleSel.kind === "style" && selDef && (
                  <>
                    {selInstances.length === 0 && (
                      <p className="isz-hint">
                        还没有 {selDef.label}。点左边的 + 添加一个。
                      </p>
                    )}
                    {selInstances.map(({ s, i }) => (
                      <div key={i} className="lsw-inst">
                        <div className="lsw-inst-head">
                          <label className="isz-check">
                            <input
                              type="checkbox"
                              checked={s.enabled}
                              onChange={() => onCommit(toggleLayerStyleAt(doc, i), `${selDef.label}开关`)}
                            />
                            {selDef.label} {selInstances.length > 1 ? `#${i + 1}` : ""}
                          </label>
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => onCommit(removeLayerStyleAt(doc, i), `删除样式：${selDef.label}`)}
                          >
                            删除
                          </button>
                        </div>
                        <div className="ly-style-params">
                          <label className="ly-style-field">
                            <span>颜色</span>
                            <input
                              type="color"
                              value={s.color}
                              onChange={(e) =>
                                onCommit(updateLayerStyleAt(doc, i, { color: e.target.value }), `${selDef.label}颜色`)
                              }
                            />
                          </label>
                          <label className="ly-style-field">
                            <span>混合模式</span>
                            <select
                              value={s.blend}
                              onChange={(e) =>
                                onCommit(
                                  updateLayerStyleAt(doc, i, { blend: e.target.value as never }),
                                  `${selDef.label}混合模式`,
                                )
                              }
                            >
                              {BLEND_MODES.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <NumericField
                            label="不透明度"
                            value={s.opacity}
                            min={0}
                            max={100}
                            step={1}
                            onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { opacity: v }), `${selDef.label}不透明度`)}
                          />
                          {selDef.size && (
                            <NumericField
                              label={selDef.sizeLabel ?? "大小"}
                              value={s.size}
                              min={0}
                              max={selDef.sizeMax ?? 120}
                              step={1}
                              onChange={(v) =>
                                onCommit(updateLayerStyleAt(doc, i, { size: v }), `${selDef.label}${selDef.sizeLabel ?? "大小"}`)
                              }
                            />
                          )}
                          {selDef.offset && (
                            <>
                              <NumericField
                                label="距离"
                                value={s.distance}
                                min={0}
                                max={200}
                                step={1}
                                onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { distance: v }), `${selDef.label}距离`)}
                              />
                              <NumericField
                                label="角度"
                                value={s.angle}
                                min={-360}
                                max={360}
                                step={1}
                                onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { angle: v }), `${selDef.label}角度`)}
                              />
                              <NumericField
                                label="扩展"
                                value={s.spread}
                                min={0}
                                max={100}
                                step={1}
                                onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { spread: v }), `${selDef.label}扩展`)}
                              />
                            </>
                          )}
                          {selDef.offset && (
                            <label className="ly-style-field">
                              <span>{zh.dialog.styleUseGlobalLight}</span>
                              <input
                                type="checkbox"
                                checked={s.useGlobalLight !== false}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { useGlobalLight: e.target.checked }),
                                    `${selDef.label}${zh.dialog.styleUseGlobalLight}`,
                                  )
                                }
                              />
                            </label>
                          )}
                          {s.id === "stroke" && (
                            <>
                              <label className="ly-style-field">
                                <span>{zh.dialog.strokeFillType}</span>
                                <select
                                  value={s.strokeFill ?? 0}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { strokeFill: Number(e.target.value) }),
                                      `${selDef.label}${zh.dialog.strokeFillType}`,
                                    )
                                  }
                                >
                                  <option value={0}>{zh.dialog.strokeFillColor}</option>
                                  <option value={1}>{zh.dialog.strokeFillGradient}</option>
                                  <option value={2}>{zh.dialog.strokeFillPattern}</option>
                                </select>
                              </label>
                              {s.strokeFill === 1 && (
                                <StyleGradientEditor
                                  stops={s.gradientStops ?? []}
                                  type={s.gradientType ?? 0}
                                  shape={s.gradientShape ?? "linear"}
                                  smooth={s.gradientSmooth ?? 100}
                                  reverse={s.gradientReverse ?? false}
                                  align={s.gradientAlign ?? true}
                                  angle={s.angle}
                                  scale={s.gradientScale ?? 100}
                                  onChange={(patch) => {
                                    const mapped: Partial<typeof s> = {};
                                    if (patch.gradientStops !== undefined) mapped.gradientStops = patch.gradientStops;
                                    if (patch.gradientType !== undefined) mapped.gradientType = patch.gradientType;
                                    if (patch.gradientShape !== undefined) mapped.gradientShape = patch.gradientShape;
                                    if (patch.gradientSmooth !== undefined) mapped.gradientSmooth = patch.gradientSmooth;
                                    if (patch.gradientReverse !== undefined) mapped.gradientReverse = patch.gradientReverse;
                                    if (patch.gradientAlign !== undefined) mapped.gradientAlign = patch.gradientAlign;
                                    if (patch.gradientScale !== undefined) mapped.gradientScale = patch.gradientScale;
                                    if (patch.gradientAngle !== undefined) mapped.angle = patch.gradientAngle;
                                    onCommit(updateLayerStyleAt(doc, i, mapped), `${selDef.label}${zh.dialog.strokeFillGradient}`);
                                  }}
                                />
                              )}
                              {s.strokeFill === 2 && (
                                <label className="ly-style-field">
                                  <span>{zh.dialog.strokeFillPattern}</span>
                                  <select
                                    value={s.patternId ?? "builtin:checker"}
                                    onChange={(e) =>
                                      onCommit(
                                        updateLayerStyleAt(doc, i, { patternId: e.target.value }),
                                        `${selDef.label}${zh.dialog.strokeFillPattern}`,
                                      )
                                    }
                                  >
                                    {PATTERN_PRESETS.map((p) => (
                                      <option key={p.id} value={`builtin:${p.id}`}>
                                        {p.id}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </>
                          )}
                          {s.id === "bevelemboss" && (
                            <>
                              <label className="ly-style-field">
                                <span>{zh.dialog.bevelStyle}</span>
                                <select
                                  value={s.bevelStyle ?? 0}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { bevelStyle: Number(e.target.value) }),
                                      `${selDef.label}${zh.dialog.bevelStyle}`,
                                    )
                                  }
                                >
                                  <option value={0}>{zh.dialog.bevelInner}</option>
                                  <option value={1}>{zh.dialog.bevelOuter}</option>
                                  <option value={2}>{zh.dialog.bevelEmboss}</option>
                                  <option value={3}>{zh.dialog.bevelPillow}</option>
                                  <option value={4}>{zh.dialog.bevelStroke}</option>
                                </select>
                              </label>
                              <label className="ly-style-field">
                                <span>{zh.dialog.bevelMethod}</span>
                                <select
                                  value={s.bevelMethod ?? 0}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { bevelMethod: Number(e.target.value) }),
                                      `${selDef.label}${zh.dialog.bevelMethod}`,
                                    )
                                  }
                                >
                                  <option value={0}>{zh.dialog.bevelSmooth}</option>
                                  <option value={1}>{zh.dialog.bevelChiselHard}</option>
                                  <option value={2}>{zh.dialog.bevelChiselSoft}</option>
                                </select>
                              </label>
                              <NumericField
                                label={zh.dialog.bevelDepth}
                                value={s.bevelDepth ?? 100}
                                min={50}
                                max={1000}
                                step={1}
                                onChange={(v) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { bevelDepth: v }),
                                    `${selDef.label}${zh.dialog.bevelDepth}`,
                                  )
                                }
                              />
                              <NumericField
                                label={zh.dialog.bevelAltitude}
                                value={s.altitude ?? 30}
                                min={0}
                                max={90}
                                step={1}
                                onChange={(v) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { altitude: v }),
                                    `${selDef.label}${zh.dialog.bevelAltitude}`,
                                  )
                                }
                              />
                              <label className="ly-style-field">
                                <span>{zh.dialog.glossContour}</span>
                                <select
                                  value={s.glossContour ?? s.contour ?? "linear"}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { glossContour: e.target.value }),
                                      `${selDef.label}${zh.dialog.glossContour}`,
                                    )
                                  }
                                >
                                  {CONTOUR_PRESETS.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <div className="lsw-hs-group">
                                <span className="lsw-hs-title">{zh.dialog.bevelHighlight}</span>
                                <label className="ly-style-field">
                                  <span>{zh.dialog.bevelHighlightMode}</span>
                                  <select
                                    value={s.hiBlend ?? "screen"}
                                    onChange={(e) =>
                                      onCommit(
                                        updateLayerStyleAt(doc, i, { hiBlend: e.target.value as never }),
                                        `${selDef.label}${zh.dialog.bevelHighlightMode}`,
                                      )
                                    }
                                  >
                                    {BLEND_MODES.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="ly-style-field">
                                  <span>{zh.dialog.bevelHighlightColor}</span>
                                  <input
                                    type="color"
                                    value={s.hiColor || "#ffffff"}
                                    onChange={(e) =>
                                      onCommit(
                                        updateLayerStyleAt(doc, i, { hiColor: e.target.value }),
                                        `${selDef.label}${zh.dialog.bevelHighlightColor}`,
                                      )
                                    }
                                  />
                                </label>
                                <NumericField
                                  label={zh.dialog.bevelHighlightOpacity}
                                  value={s.hiOpacity ?? 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  onChange={(v) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { hiOpacity: v }),
                                      `${selDef.label}${zh.dialog.bevelHighlightOpacity}`,
                                    )
                                  }
                                />
                              </div>
                              <div className="lsw-hs-group">
                                <span className="lsw-hs-title">{zh.dialog.bevelShadow}</span>
                                <label className="ly-style-field">
                                  <span>{zh.dialog.bevelShadowMode}</span>
                                  <select
                                    value={s.shBlend ?? "multiply"}
                                    onChange={(e) =>
                                      onCommit(
                                        updateLayerStyleAt(doc, i, { shBlend: e.target.value as never }),
                                        `${selDef.label}${zh.dialog.bevelShadowMode}`,
                                      )
                                    }
                                  >
                                    {BLEND_MODES.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="ly-style-field">
                                  <span>{zh.dialog.bevelShadowColor}</span>
                                  <input
                                    type="color"
                                    value={s.shColor || s.color}
                                    onChange={(e) =>
                                      onCommit(
                                        updateLayerStyleAt(doc, i, { shColor: e.target.value }),
                                        `${selDef.label}${zh.dialog.bevelShadowColor}`,
                                      )
                                    }
                                  />
                                </label>
                                <NumericField
                                  label={zh.dialog.bevelShadowOpacity}
                                  value={s.shOpacity ?? 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  onChange={(v) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { shOpacity: v }),
                                      `${selDef.label}${zh.dialog.bevelShadowOpacity}`,
                                    )
                                  }
                                />
                              </div>
                            </>
                          )}
                          {selDef.position && (
                            <label className="ly-style-field">
                              <span>位置</span>
                              <select
                                value={s.position}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { position: Number(e.target.value) }),
                                    `${selDef.label}位置`,
                                  )
                                }
                              >
                                {STROKE_POSITIONS.map((p, pi) => (
                                  <option key={p} value={pi}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          {selDef.softness && (
                            <NumericField
                              label="软化"
                              value={s.softness ?? 0}
                              min={0}
                              max={100}
                              step={1}
                              onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { softness: v }), `${selDef.label}软化`)}
                            />
                          )}
                          {selDef.bevelDir && (
                            <label className="ly-style-field">
                              <span>方向</span>
                              <select
                                value={s.bevelDir ?? 0}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { bevelDir: Number(e.target.value) as 0 | 1 }),
                                    `${selDef.label}方向`,
                                  )
                                }
                              >
                                <option value={0}>上</option>
                                <option value={1}>下</option>
                              </select>
                            </label>
                          )}
                          {selDef.noise && (
                            <NumericField
                              label="杂色"
                              value={s.noise ?? 0}
                              min={0}
                              max={100}
                              step={1}
                              onChange={(v) => onCommit(updateLayerStyleAt(doc, i, { noise: v }), `${selDef.label}杂色`)}
                            />
                          )}
                          {s.id === "satin" && (
                            <label className="ly-style-field">
                              <span>{zh.dialog.styleContourInvert}</span>
                              <input
                                type="checkbox"
                                checked={s.contourInvert ?? false}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { contourInvert: e.target.checked }),
                                    `${selDef.label}${zh.dialog.styleContourInvert}`,
                                  )
                                }
                              />
                            </label>
                          )}
                          {s.id === "dropshadow" && (
                            <label className="ly-style-field">
                              <span>{zh.dialog.styleKnockout}</span>
                              <input
                                type="checkbox"
                                checked={s.knockout !== false}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { knockout: e.target.checked }),
                                    zh.dialog.styleKnockout,
                                  )
                                }
                              />
                            </label>
                          )}
                          {selDef.contour && (
                            <label className="ly-style-field">
                              <span>等高线</span>
                              <select
                                value={s.contour ?? "linear"}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { contour: e.target.value }),
                                    `${selDef.label}等高线`,
                                  )
                                }
                              >
                                {CONTOUR_PRESETS.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          {s.id === "gradientoverlay" && (
                            <StyleGradientEditor
                              stops={s.gradientStops ?? []}
                              type={s.gradientType ?? 0}
                              shape={s.gradientShape ?? "linear"}
                              smooth={s.gradientSmooth ?? 100}
                              reverse={s.gradientReverse ?? false}
                              align={s.gradientAlign ?? true}
                              angle={s.angle}
                              scale={s.gradientScale ?? 100}
                              onChange={(patch) => {
                                const mapped: Partial<typeof s> = {};
                                if (patch.gradientStops !== undefined) mapped.gradientStops = patch.gradientStops;
                                if (patch.gradientType !== undefined) mapped.gradientType = patch.gradientType;
                                if (patch.gradientShape !== undefined) mapped.gradientShape = patch.gradientShape;
                                if (patch.gradientSmooth !== undefined) mapped.gradientSmooth = patch.gradientSmooth;
                                if (patch.gradientReverse !== undefined) mapped.gradientReverse = patch.gradientReverse;
                                if (patch.gradientAlign !== undefined) mapped.gradientAlign = patch.gradientAlign;
                                if (patch.gradientScale !== undefined) mapped.gradientScale = patch.gradientScale;
                                if (patch.gradientAngle !== undefined) mapped.angle = patch.gradientAngle;
                                onCommit(updateLayerStyleAt(doc, i, mapped), "渐变叠加参数");
                              }}
                            />
                          )}
                          {(s.id === "innerglow" || s.id === "outerglow") && (
                            <>
                              <label className="ly-style-field">
                                <span>{zh.dialog.styleGlowMethod}</span>
                                <select
                                  value={s.glowMethod ?? 0}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { glowMethod: Number(e.target.value) }),
                                      `${selDef.label}${zh.dialog.styleGlowMethod}`,
                                    )
                                  }
                                >
                                  <option value={0}>{zh.dialog.styleGlowSofter}</option>
                                  <option value={1}>{zh.dialog.styleGlowPrecise}</option>
                                </select>
                              </label>
                              <label className="ly-style-field">
                                <span>{zh.dialog.styleGlowColor}</span>
                                <select
                                  value={s.gradientSource ?? 0}
                                  onChange={(e) =>
                                    onCommit(
                                      updateLayerStyleAt(doc, i, { gradientSource: Number(e.target.value) }),
                                      `${selDef.label}${zh.dialog.styleGlowGradient}`,
                                    )
                                  }
                                >
                                  <option value={0}>{zh.dialog.styleGlowColor}</option>
                                  <option value={1}>{zh.dialog.styleGlowGradient}</option>
                                </select>
                              </label>
                              {s.gradientSource === 1 && (
                                <>
                                  <label className="ly-style-field">
                                    <span>{zh.dialog.styleGlowFromCenter}</span>
                                    <select
                                      value={s.glowSource ?? 0}
                                      onChange={(e) =>
                                        onCommit(
                                          updateLayerStyleAt(doc, i, { glowSource: Number(e.target.value) }),
                                          `${selDef.label}${zh.dialog.styleGlowFromCenter}`,
                                        )
                                      }
                                    >
                                      <option value={0}>{zh.dialog.styleGlowFromCenter}</option>
                                      <option value={1}>{zh.dialog.styleGlowFromEdge}</option>
                                    </select>
                                  </label>
                                  <StyleGradientEditor
                                    stops={s.gradientStops ?? []}
                                    type={s.gradientType ?? 0}
                                    shape={s.gradientShape ?? "linear"}
                                    smooth={s.gradientSmooth ?? 100}
                                    reverse={s.gradientReverse ?? false}
                                    align={s.gradientAlign ?? true}
                                    angle={s.angle}
                                    scale={s.gradientScale ?? 100}
                                    onChange={(patch) => {
                                      const mapped: Partial<typeof s> = {};
                                      if (patch.gradientStops !== undefined) mapped.gradientStops = patch.gradientStops;
                                      if (patch.gradientType !== undefined) mapped.gradientType = patch.gradientType;
                                      if (patch.gradientShape !== undefined) mapped.gradientShape = patch.gradientShape;
                                      if (patch.gradientSmooth !== undefined) mapped.gradientSmooth = patch.gradientSmooth;
                                      if (patch.gradientReverse !== undefined) mapped.gradientReverse = patch.gradientReverse;
                                      if (patch.gradientAlign !== undefined) mapped.gradientAlign = patch.gradientAlign;
                                      if (patch.gradientScale !== undefined) mapped.gradientScale = patch.gradientScale;
                                      if (patch.gradientAngle !== undefined) mapped.angle = patch.gradientAngle;
                                      onCommit(updateLayerStyleAt(doc, i, mapped), `${selDef.label}${zh.dialog.styleGlowGradient}`);
                                    }}
                                  />
                                </>
                              )}
                              <NumericField
                                label={zh.dialog.styleContourRange}
                                value={s.contourRange ?? 100}
                                min={1}
                                max={100}
                                step={1}
                                onChange={(v) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { contourRange: v }),
                                    `${selDef.label}${zh.dialog.styleContourRange}`,
                                  )
                                }
                              />
                              <NumericField
                                label={zh.dialog.styleContourJitter}
                                value={s.contourJitter ?? 0}
                                min={0}
                                max={100}
                                step={1}
                                onChange={(v) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { contourJitter: v }),
                                    `${selDef.label}${zh.dialog.styleContourJitter}`,
                                  )
                                }
                              />
                            </>
                          )}
                          {s.id === "patternoverlay" && (
                            <label className="ly-style-field">
                              <span>图案</span>
                              <select
                                value={s.patternId ?? "builtin:checker"}
                                onChange={(e) =>
                                  onCommit(
                                    updateLayerStyleAt(doc, i, { patternId: e.target.value }),
                                    "图案叠加图案",
                                  )
                                }
                              >
                                {PATTERN_PRESETS.map((p) => (
                                  <option key={p.id} value={`builtin:${p.id}`}>
                                    {p.id}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      </div>
                    ))}
                  </>
                )}
                {/* 等高线子项面板：真实曲线预览 + 预设，应用到该样式的全部实例 */}
                {styleSel.kind === "contour" && selDef && (
                  <div className="lsw-inst">
                    <div className="lsw-inst-head">
                      <span className="lsw-sub-title">{selDef.label} → 等高线</span>
                      {selInstances.length === 0 && <span className="isz-hint">先点 + 添加一个 {selDef.label}</span>}
                    </div>
                    {selInstances.length > 0 && (() => {
                      const cs = selInstances[0].s;
                      const userOn = cs.contour === "user";
                      const pts = userOn
                        ? (cs.contourPts ?? [{ x: 0, y: 1 }, { x: 1, y: 0 }])
                        : null;
                      const mapT = (t: number) =>
                        contourMapEx(t, cs.contour, userOn ? pts ?? undefined : undefined);
                      const setAll = (patch: { contour?: string; contourPts?: { x: number; y: number }[] }) => {
                        const layers = doc.layers.map((l) => {
                          if (l.id !== cur.id) return l;
                          return {
                            ...l,
                            styles: (l.styles ?? []).map((st) =>
                              st.id === selDef.id ? { ...st, ...patch } : { ...st },
                            ),
                          };
                        });
                        onCommit({ ...doc, layers, dirty: true }, `${selDef.label}等高线`);
                      };
                      const svgAt = (e: ReactPointerEvent<SVGSVGElement>) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const px = ((e.clientX - rect.left) / (rect.width || 1)) * 100;
                        const py = ((e.clientY - rect.top) / (rect.height || 1)) * 64;
                        return {
                          x: Math.max(0, Math.min(1, px / 100)),
                          y: Math.max(0, Math.min(1, 1 - py / 64)),
                        };
                      };
                      return (
                        <>
                          <svg
                            className="lsw-curve"
                            viewBox="0 0 100 64"
                            aria-label="等高线曲线"
                            style={userOn ? { cursor: "crosshair", touchAction: "none" } : undefined}
                            onPointerDown={(e) => {
                              if (!userOn) return;
                              const at = svgAt(e);
                              const list = pts ?? [];
                              let found = -1;
                              let best = 0.1;
                              list.forEach((p, i) => {
                                const d = Math.hypot(p.x - at.x, p.y - at.y);
                                if (d < best) {
                                  best = d;
                                  found = i;
                                }
                              });
                              if (found < 0) {
                                const fresh = [...list, { x: at.x, y: at.y }].sort((a, b) => a.x - b.x);
                                found = fresh.findIndex((q) => q.x === at.x && q.y === at.y);
                                setAll({ contourPts: fresh });
                                return;
                              }
                              contourDragRef.current = found;
                              e.currentTarget.setPointerCapture(e.pointerId);
                            }}
                            onPointerMove={(e) => {
                              if (!userOn || contourDragRef.current === null) return;
                              const idx = contourDragRef.current;
                              const at = svgAt(e);
                              const next = (pts ?? []).map((q, i) =>
                                i === idx
                                  ? { x: i === 0 ? 0 : i === (pts ?? []).length - 1 ? 1 : at.x, y: at.y }
                                  : q,
                              );
                              setAll({ contourPts: next });
                            }}
                            onPointerUp={() => {
                              contourDragRef.current = null;
                            }}
                            onPointerCancel={() => {
                              contourDragRef.current = null;
                            }}
                          >
                            <line x1="0" y1="32" x2="100" y2="32" className="lsw-curve-mid" />
                            <polyline
                              className="lsw-curve-path"
                              points={Array.from({ length: 41 }, (_, k) => {
                                const t = k / 40;
                                return `${(t * 100).toFixed(1)},${(63 - mapT(t) * 63).toFixed(1)}`;
                              }).join(" ")}
                            />
                            {userOn &&
                              (pts ?? []).map((p, i) => (
                                <circle
                                  key={`${i}-${p.x}`}
                                  cx={(p.x * 100).toFixed(1)}
                                  cy={(63 - p.y * 63).toFixed(1)}
                                  r="2.6"
                                  className="lsw-curve-pt"
                                />
                              ))}
                          </svg>
                          <label className="ly-style-field">
                            <span>曲线</span>
                            <select
                              value={cs.contour ?? "linear"}
                              onChange={(e) => {
                                const v = e.target.value;
                                if (v === "user") {
                                  setAll({ contour: "user", contourPts: [{ x: 0, y: 1 }, { x: 1, y: 0 }] });
                                  return;
                                }
                                setAll({ contour: v });
                              }}
                            >
                              {CONTOUR_PRESETS.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.label}
                                </option>
                              ))}
                              <option value="user">{zh.dialog.contourCustom}</option>
                            </select>
                          </label>
                          {userOn && (
                            <div className="lsw-contour-tools">
                              <button
                                type="button"
                                className="btn-ghost btn-xs"
                                onClick={() => setAll({ contourPts: [{ x: 0, y: 1 }, { x: 1, y: 0 }] })}
                              >
                                {zh.dialog.contourNew}
                              </button>
                              <button
                                type="button"
                                className="btn-ghost btn-xs"
                                onClick={() => {
                                  const name = window.prompt(zh.dialog.stylePresetName, "");
                                  if (!name || !pts) return;
                                  if (saveContourPreset(name, pts)) refreshStylePresets();
                                }}
                              >
                                {zh.dialog.contourSave}
                              </button>
                              {contourPresets.length > 0 && (
                                <>
                                  <select
                                    className="opt-select"
                                    value={contourLoadName}
                                    aria-label={zh.dialog.contourLoad}
                                    onChange={(e) => {
                                      setContourLoadName(e.target.value);
                                      const hit = contourPresets.find((x) => x.name === e.target.value);
                                      if (hit) setAll({ contourPts: hit.pts });
                                    }}
                                  >
                                    <option value="">{zh.dialog.contourLoad}</option>
                                    {contourPresets.map((cp) => (
                                      <option key={cp.name} value={cp.name}>
                                        {cp.name}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    className="btn-ghost btn-xs"
                                    disabled={!contourLoadName}
                                    onClick={() => {
                                      if (!contourLoadName) return;
                                      deleteContourPreset(contourLoadName);
                                      setContourLoadName("");
                                      refreshStylePresets();
                                    }}
                                  >
                                    {zh.dialog.stylePresetDelete}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
                {/* 纹理子项面板：图案选择（调制浮雕剖面） */}
                {styleSel.kind === "texture" && selDef && (
                  <div className="lsw-inst">
                    <div className="lsw-inst-head">
                      <span className="lsw-sub-title">{selDef.label} → 纹理</span>
                      {selInstances.length === 0 && <span className="isz-hint">先点 + 添加一个 {selDef.label}</span>}
                    </div>
                    {selInstances.length > 0 && (() => {
                      const ts = selInstances[0].s;
                      const setTexture = (patch: {
                        textureId?: string;
                        textureScale?: number;
                        textureDepth?: number;
                        textureInvert?: boolean;
                      }) => {
                        const layers = doc.layers.map((l) => {
                          if (l.id !== cur.id) return l;
                          return {
                            ...l,
                            styles: (l.styles ?? []).map((st) =>
                              st.id === selDef.id ? { ...st, ...patch } : { ...st },
                            ),
                          };
                        });
                        onCommit({ ...doc, layers, dirty: true }, `${selDef.label}纹理`);
                      };
                      return (
                        <>
                          <label className="ly-style-field">
                            <span>图案</span>
                            <select
                              value={ts.textureId ?? "builtin:checker"}
                              onChange={(e) => setTexture({ textureId: e.target.value })}
                            >
                              {PATTERN_PRESETS.map((p) => (
                                <option key={p.id} value={`builtin:${p.id}`}>
                                  {p.id}
                                </option>
                              ))}
                            </select>
                          </label>
                          <NumericField
                            label={zh.dialog.textureScale}
                            value={ts.textureScale ?? 100}
                            min={10}
                            max={1000}
                            step={1}
                            onChange={(v) => setTexture({ textureScale: v })}
                          />
                          <NumericField
                            label={zh.dialog.textureDepth}
                            value={ts.textureDepth ?? 100}
                            min={0}
                            max={1000}
                            step={1}
                            onChange={(v) => setTexture({ textureDepth: v })}
                          />
                          <label className="ly-style-field">
                            <span>{zh.dialog.textureInvert}</span>
                            <input
                              type="checkbox"
                              checked={ts.textureInvert ?? false}
                              onChange={(e) => setTexture({ textureInvert: e.target.checked })}
                            />
                          </label>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          </DraggableModal>
        );
      })()}

      {/* 样式预设：新建样式… 打开的小窗（存 / 套 / 删当前层的整串样式） */}
      {stylePresetOpen && (
        <DraggableModal
          id="style-presets"
          title={zh.dialog.stylePresetTitle}
          onClose={() => setStylePresetOpen(false)}
          width={420}
          footer={
            <button type="button" className="btn-primary btn-sm" onClick={() => setStylePresetOpen(false)}>
              {zh.preferences.done}
            </button>
          }
        >
          <div className="lsw-preset">
            <label className="field">
              <span className="field-label">{zh.dialog.stylePresetName}</span>
              <span className="field-input">
                <input
                  value={stylePresetName}
                  onChange={(e) => setStylePresetName(e.target.value)}
                  placeholder={zh.dialog.stylePresetName}
                />
              </span>
            </label>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => {
                const cur = activeLayer(doc);
                if (!cur) return;
                if (!saveStylePreset(stylePresetName, cur.styles ?? [])) {
                  setError(zh.dialog.stylePresetName);
                  return;
                }
                refreshStylePresets();
                setStylePresetName("");
                setToast(zh.dialog.stylePresetTitle);
              }}
            >
              {zh.dialog.styleNewPreset}
            </button>
            {stylePresets.length === 0 && (
              <p className="isz-hint">{zh.dialog.stylePresetEmpty}</p>
            )}
            <div className="lsw-preset-list">
              {stylePresets.map((preset) => (
                <div key={preset.name} className="lsw-preset-row">
                  <span className="lsw-preset-name">{preset.name}</span>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => {
                      const cur = activeLayer(doc);
                      if (!cur) return;
                      onCommit(
                        updateLayer(doc, cur.id, { styles: preset.styles.map(cloneStyle) }),
                        `${zh.dialog.stylePresetTitle} · ${preset.name}`,
                      );
                      setStylePresetOpen(false);
                    }}
                  >
                    {zh.dialog.stylePresetApply}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => {
                      deleteStylePreset(preset.name);
                      refreshStylePresets();
                    }}
                  >
                    {zh.dialog.stylePresetDelete}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </DraggableModal>
      )}

      {/* 编辑 > 菜单：选择显示哪些顶级菜单 */}
      {menusDialog && (
        <DraggableModal
          id="menus"
          title="菜单"
          onClose={() => setMenusDialog(false)}
          width={420}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setPrefs({ hiddenMenus: [] })}
              >
                全部显示
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={() => setMenusDialog(false)}>
                {zh.preferences.done}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            取消勾选即从菜单栏隐藏（至少保留一个）。菜单项的可用性由文档状态决定，这里只管顶级菜单。
          </p>
          {menuGroups.map((g) => {
            const hidden = prefs.hiddenMenus.includes(g.label);
            return (
              <label className="isz-check" key={g.label}>
                <input
                  type="checkbox"
                  checked={!hidden}
                  onChange={(e) =>
                    setPrefs({
                      hiddenMenus: e.target.checked
                        ? prefs.hiddenMenus.filter((x) => x !== g.label)
                        : [...prefs.hiddenMenus, g.label],
                    })
                  }
                />
                {g.label}
              </label>
            );
          })}
        </DraggableModal>
      )}
      {/* 编辑 > 色彩设置 / 指定配置文件 / 转换为配置文件 */}
      {profileDialog && (
        <DraggableModal
          id="profile"
          title={
            profileDialog === "assign"
              ? "指定配置文件"
              : profileDialog === "convert"
                ? "转换为配置文件"
                : "色彩设置"
          }
          onClose={() => setProfileDialog(null)}
          width={480}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setProfileDialog(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  if (profileDialog === "assign") {
                    onCommit(assignProfile(doc, profilePick), "指定配置文件");
                    setToast(`已指定为 ${PROFILE_LABELS[profilePick]}（像素未改动）`);
                  } else if (profileDialog === "convert") {
                    const from = doc.profile ?? "srgb";
                    if (from === profilePick) {
                      setToast("源配置文件与目标相同，无需转换");
                      return;
                    }
                    // 真 ICC 转换是异步的（要走 Tauri 命令），失败自动回退矩阵近似
                    void convertDocumentBestEffort(doc, profilePick, profileIntent, profileBpc).then(
                      ({ doc: next, icc }) => {
                        onCommit(next, "转换为配置文件");
                        setToast(
                          icc
                            ? `${zh.editor.iccConverted}${PROFILE_LABELS[from]} → ${PROFILE_LABELS[profilePick]}（${INTENT_LABELS[profileIntent]}）`
                            : `${zh.editor.matrixConverted}${PROFILE_LABELS[from]} → ${PROFILE_LABELS[profilePick]}`,
                        );
                      },
                    );
                  } else {
                    onCommit(assignProfile(doc, profilePick), "色彩设置");
                    setToast("已记录工作空间（Strata 渲染管线固定 sRGB 输出）");
                  }
                  setProfileDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            {profileDialog === "assign"
              ? "只换解释标签，不改像素 —— 用于修正「这张图本来就是 P3，但被当成 sRGB」的情况。"
              : profileDialog === "convert"
                ? "优先走真 ICC 引擎：按指定 rendering intent 与黑点补偿换算像素；ICC 不可用时自动回退矩阵近似。"
                : "设置这份文档的工作空间。Strata 的渲染与导出固定按 sRGB 输出。"}
          </p>
          <label className="field">
            <span className="field-label">配置文件</span>
            <span className="field-input">
              <select
                value={profilePick}
                onChange={(e) => setProfilePick(e.target.value as NonNullable<StrataDoc["profile"]>)}
              >
                {(Object.keys(PROFILE_LABELS) as NonNullable<StrataDoc["profile"]>[]).map((id) => (
                  <option key={id} value={id}>
                    {PROFILE_LABELS[id]}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {profileDialog === "convert" && (
            <>
              <label className="field">
                <span className="field-label">{zh.editor.profileIntent}</span>
                <span className="field-input">
                  <select
                    value={profileIntent}
                    onChange={(e) => setProfileIntent(Number(e.target.value) as RenderingIntent)}
                  >
                    {([0, 1, 2, 3] as RenderingIntent[]).map((i) => (
                      <option key={i} value={i}>
                        {INTENT_LABELS[i]}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
              <label className="field">
                <span className="field-label">{zh.editor.profileBpc}</span>
                <span className="field-input">
                  <input
                    type="checkbox"
                    checked={profileBpc}
                    onChange={(e) => setProfileBpc(e.target.checked)}
                  />
                </span>
              </label>
              <p className="isz-note">{zh.editor.iccHint}</p>
            </>
          )}
          <p className="isz-note">当前文档：{PROFILE_LABELS[doc.profile ?? "srgb"]}</p>
        </DraggableModal>
      )}
      {/* 编辑 > 查找和替换文字（作用于图层名） */}
      {findDialog && (
        <DraggableModal
          id="find-replace"
          title="查找和替换文字"
          onClose={() => setFindDialog(null)}
          width={460}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setFindDialog(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const find = findDialog.find.trim();
                  if (!find) {
                    setToast("请填要查找的文字");
                    return;
                  }
                  let hit = 0;
                  const layers = doc.layers.map((l) => {
                    if (!l.name.includes(find)) return l;
                    hit += 1;
                    return { ...l, name: l.name.split(find).join(findDialog.replace) };
                  });
                  setFindDialog(null);
                  if (hit === 0) {
                    setToast(`没有图层名包含「${find}」`);
                    return;
                  }
                  onCommit({ ...doc, layers }, `替换图层名（${hit} 处）`);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            Strata 当前的文字是直接栅格化进像素层的，没有可编辑的文本层，所以这里替换的是
            <strong>图层名称</strong>。
          </p>
          <div className="isz-row">
            <label className="field">
              <span className="field-label">查找</span>
              <span className="field-input">
                <input
                  type="text"
                  autoFocus
                  value={findDialog.find}
                  onChange={(e) => setFindDialog({ ...findDialog, find: e.target.value })}
                />
              </span>
            </label>
            <label className="field">
              <span className="field-label">替换为</span>
              <span className="field-input">
                <input
                  type="text"
                  value={findDialog.replace}
                  onChange={(e) => setFindDialog({ ...findDialog, replace: e.target.value })}
                />
              </span>
            </label>
          </div>
        </DraggableModal>
      )}
      {/* 编辑 > 预设 > 导出 / 导入 */}
      {presetDialog && (
        <DraggableModal
          id="prefs-io"
          title="导出 / 导入预设"
          onClose={() => setPresetDialog(false)}
          width={440}
          footer={
            <button type="button" className="btn-primary btn-sm" onClick={() => setPresetDialog(false)}>
              {zh.preferences.done}
            </button>
          }
        >
          <p className="isz-hint">
            导出会把「默认画笔参数 + 自定义画笔」写成一个 JSON；导入按名称合并，同名覆盖。
            当前有 {prefs.customBrushes.length} 支自定义画笔。
          </p>
          <div className="isz-row">
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                void exportPresets();
              }}
            >
              导出到文件…
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                void importPresets();
              }}
            >
              从文件导入…
            </button>
          </div>
        </DraggableModal>
      )}
      {/* 编辑 > 渐隐：把上一步的强度调低 */}
      {fadeDialog !== null && (
        <DraggableModal
          id="fade"
          title="渐隐"
          onClose={() => setFadeDialog(null)}
          width={400}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setFadeDialog(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const v = Math.round(Number.parseFloat(fadeDialog));
                  if (!Number.isFinite(v) || v < 0 || v > 100) {
                    setToast("请输入 0–100 之间的百分比");
                    return;
                  }
                  doFade(v);
                  setFadeDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            上一步：{historyLabels[historyIndex] ?? "—"}。百分比越小，这一步的效果越弱
            （100% = 不改变，0% = 完全回到上一步之前）。
          </p>
          <div className="isz-row">
            <label className="field">
              <span className="field-label">不透明度</span>
              <span className="field-input">
                <input
                  type="number"
                  min={0}
                  max={100}
                  autoFocus
                  value={fadeDialog}
                  onChange={(e) => setFadeDialog(e.target.value)}
                />
                <span className="field-unit">%</span>
              </span>
            </label>
          </div>
        </DraggableModal>
      )}
      {/* 选择 > 查找图层 */}
      {findQuery !== null && (
        <DraggableModal
          id="find-layer"
          title="查找图层"
          onClose={() => setFindQuery(null)}
          width={420}
          footer={
            <>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setFindQuery(null)}>
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const next = findLayers(doc, findQuery);
                  if (next === doc) {
                    setToast("没有匹配的图层");
                    return;
                  }
                  onCommit(next, "查找图层");
                  setFindQuery(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            按名称模糊匹配；也可以直接输入「像素 / 调整 / 组 / 隐藏」按类型查找。匹配到的图层会一起被多选。
          </p>
          <label className="field">
            <span className="field-label">关键字</span>
            <span className="field-input">
              <input
                type="text"
                autoFocus
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  const next = findLayers(doc, findQuery);
                  if (next === doc) {
                    setToast("没有匹配的图层");
                    return;
                  }
                  onCommit(next, "查找图层");
                  setFindQuery(null);
                }}
              />
            </span>
          </label>
        </DraggableModal>
      )}
      {/* 滤镜 > 灭点：把四点围出的平面拉正 */}
      {vpDialog && (() => {
        // 消失点平面实时校验（移植自 PhotoCraft vanishing.rs）：
        // 有效平面 → 蓝，存疑 → 黄，无效 → 红；能解出焦距时一并显示。
        const nums = vpDialog.q.map((v) => Number.parseFloat(v));
        let planeHint = "";
        let planeTone = "";
        if (nums.every((n) => Number.isFinite(n))) {
          const p = normalizePlane({
            corners: [0, 1, 2, 3].map((i) => [nums[i * 2], nums[i * 2 + 1]] as [number, number]),
          } as Parameters<typeof normalizePlane>[0]);
          const status = checkPlane(p, [Number(vpDialog.w) / 2, Number(vpDialog.h) / 2]);
          const focal = planeFocal(p, [Number(vpDialog.w) / 2, Number(vpDialog.h) / 2]);
          planeTone = status === "valid" ? "ok" : status === "questionable" ? "warn" : "bad";
          planeHint = status === "valid"
            ? `平面有效${focal ? ` · 估计焦距 ${Math.round(focal)}px` : " · 正对镜头（无透视）"}`
            : status === "questionable"
              ? `平面存疑：角太尖或焦距不相容${focal ? `（焦距 ${Math.round(focal)}px）` : ""}`
              : "平面无效：四角要构成凸四边形、顺序不能交叉";
        }
        return (
        <DraggableModal
          id="vanishing-point"
          title="灭点（平面校正）"
          onClose={() => setVpDialog(null)}
          width={520}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setVpDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const nums = vpDialog.q.map((v) => Number.parseFloat(v));
                  if (nums.some((n) => !Number.isFinite(n))) {
                    setToast("四个角的坐标都要填有效数字");
                    return;
                  }
                  const ow = Math.round(Number.parseFloat(vpDialog.w));
                  const oh = Math.round(Number.parseFloat(vpDialog.h));
                  if (!Number.isFinite(ow) || !Number.isFinite(oh) || ow < 1 || oh < 1) {
                    setToast("请输入有效的输出尺寸");
                    return;
                  }
                  const quad: [number, number][] = [];
                  for (let i = 0; i < 4; i += 1) quad.push([nums[i * 2], nums[i * 2 + 1]]);
                  onCommit(
                    rectifyPerspectivePlane(doc, quad, ow, oh),
                    "灭点（平面校正）",
                  );
                  setVpDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            把歪掉的平面（墙面、桌面、翻拍的纸张、屏幕）的四个角填进来，Strata 会用
            单应矩阵把它拉成正矩形，输出到画布左上角。四个角按「左上 → 右上 → 右下 → 左下」
            的顺时针顺序。
          </p>
          {(["左上", "右上", "右下", "左下"] as const).map((label, i) => (
            <div className="isz-row" key={label}>
              <span className="field-label" style={{ width: 48 }}>
                {label}
              </span>
              <label className="field">
                <span className="field-label">X</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={vpDialog.q[i * 2]}
                    onChange={(e) => {
                      const q = vpDialog.q.slice();
                      q[i * 2] = e.target.value;
                      setVpDialog({ ...vpDialog, q });
                    }}
                  />
                  <span className="field-unit">px</span>
                </span>
              </label>
              <label className="field">
                <span className="field-label">Y</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={vpDialog.q[i * 2 + 1]}
                    onChange={(e) => {
                      const q = vpDialog.q.slice();
                      q[i * 2 + 1] = e.target.value;
                      setVpDialog({ ...vpDialog, q });
                    }}
                  />
                  <span className="field-unit">px</span>
                </span>
              </label>
            </div>
          ))}
          <div className="isz-row">
            <label className="field">
              <span className="field-label">输出宽度</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  value={vpDialog.w}
                  onChange={(e) => setVpDialog({ ...vpDialog, w: e.target.value })}
                />
                <span className="field-unit">px</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">输出高度</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  value={vpDialog.h}
                  onChange={(e) => setVpDialog({ ...vpDialog, h: e.target.value })}
                />
                <span className="field-unit">px</span>
              </span>
            </label>
          </div>
          {planeHint && (
            <div className={`vp-plane-hint vp-plane-hint--${planeTone}`}>{planeHint}</div>
          )}
        </DraggableModal>
        );
      })()}
      {/* 编辑 > 内容识别缩放（接缝雕刻） */}
      {casDialog && (
        <DraggableModal
          id="content-aware-scale"
          title="内容识别缩放"
          onClose={() => setCasDialog(null)}
          width={420}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setCasDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const w = Math.round(Number.parseFloat(casDialog.w));
                  const h = Math.round(Number.parseFloat(casDialog.h));
                  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) {
                    setToast("请输入有效的目标尺寸");
                    return;
                  }
                  if (w === doc.width && h === doc.height) {
                    setToast("尺寸没有变化");
                    return;
                  }
                  if (w * h > 6_000_000) {
                    setToast("图幅过大，请先用图像大小把画布缩小后再内容识别缩放");
                    return;
                  }
                  // 有选区时选区即保护区（选区内不删缝）
                  let protect: Uint8ClampedArray | undefined;
                  if (doc.selection) {
                    const img = readPixels(doc.selection);
                    protect = new Uint8ClampedArray(img.width * img.height);
                    for (let i = 0; i < protect.length; i += 1) {
                      protect[i] = img.data[i * 4 + 3];
                    }
                  }
                  onCommit(contentAwareScaleDocument(doc, w, h, protect), "内容识别缩放");
                  setCasDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            接缝雕刻：反复删除（或复制）能量最低的像素路径来改变尺寸，画面主体不会被
            拉伸变形。当前有选区时，选区内的内容会自动受到保护。
          </p>
          <div className="isz-row">
            <label className="field">
              <span className="field-label">目标宽度</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  autoFocus
                  value={casDialog.w}
                  onChange={(e) => setCasDialog({ ...casDialog, w: e.target.value })}
                />
                <span className="field-unit">px</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">目标高度</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  value={casDialog.h}
                  onChange={(e) => setCasDialog({ ...casDialog, h: e.target.value })}
                />
                <span className="field-unit">px</span>
              </span>
            </label>
          </div>
        </DraggableModal>
      )}
      {/* 编辑 > 变换 > 斜切 / 透视 / 扭曲 / 变形（四点） */}
      {quadDialog && (
        <DraggableModal
          id="quad-transform"
          title={
            quadDialog.mode === "skew"
              ? "斜切"
              : quadDialog.mode === "perspective"
                ? "透视"
                : quadDialog.mode === "distort"
                  ? "扭曲"
                  : "变形"
          }
          onClose={() => setQuadDialog(null)}
          width={520}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setQuadDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => {
                  const nums = quadDialog.v.map((s) => Number.parseFloat(s) || 0);
                  const offs: [number, number][] = [];
                  for (let i = 0; i < 4; i += 1) {
                    offs.push([nums[i * 2] / 100, nums[i * 2 + 1] / 100]);
                  }
                  onCommit(warpActiveLayer(doc, offs), "变形");
                  setQuadDialog(null);
                }}
              >
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">
            按百分比设置四个角的偏移（左上 / 右上 / 右下 / 左下）；正 X 向右、正 Y 向下。
          </p>
          {["左上", "右上", "右下", "左下"].map((label, i) => (
            <div className="field-row" key={label}>
              <span className="field-label" style={{ minWidth: 40 }}>
                {label}
              </span>
              <label className="field">
                <span className="field-label">X %</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={quadDialog.v[i * 2]}
                    onChange={(e) =>
                      setQuadDialog((cur) =>
                        cur
                          ? {
                              ...cur,
                              v: cur.v.map((x, j) =>
                                j === i * 2 ? e.target.value : x,
                              ),
                            }
                          : cur,
                      )
                    }
                  />
                </span>
              </label>
              <label className="field">
                <span className="field-label">Y %</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={quadDialog.v[i * 2 + 1]}
                    onChange={(e) =>
                      setQuadDialog((cur) =>
                        cur
                          ? {
                              ...cur,
                              v: cur.v.map((x, j) =>
                                j === i * 2 + 1 ? e.target.value : x,
                              ),
                            }
                          : cur,
                      )
                    }
                  />
                </span>
              </label>
            </div>
          ))}
        </DraggableModal>
      )}
      {/* 编辑 > 填充：内容 / 图案 / 混合模式 / 不透明度 / 保留透明区域 */}
      {fillDialog && (
        <FillDialog
          value={fillDialog}
          onChange={setFillDialog}
          onCancel={() => setFillDialog(null)}
          onConfirm={submitFill}
        />
      )}
      {/* 智能对象 > 编辑源内容：真像素编辑，保存时广播到全部同 id 实例 */}
      {smartSourceEdit && (() => {
        const l = doc.layers.find(
          (x) => x.smart && (x.smartInstanceId ?? x.id) === smartSourceEdit.instanceId,
        );
        if (!l?.smart) return null;
        return (
          <SmartSourceDialog
            doc={doc}
            instanceId={smartSourceEdit.instanceId}
            layerName={l.name}
            source={l.surface}
            onApply={(next) => {
              onCommit(next, "同步智能对象源");
              setSmartSourceEdit(null);
            }}
            onClose={() => setSmartSourceEdit(null)}
          />
        );
      })()}
      {/* 编辑 > 描边：宽度 / 颜色 / 位置 / 不透明度 */}
      {strokeDialog && (
        <DraggableModal
          id="layer-stroke"
          title={zh.dialog.strokeTitle}
          onClose={() => setStrokeDialog(null)}
          width={430}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setStrokeDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={submitStroke}>
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">{zh.dialog.strokeHint}</p>
          <div className="field-row">
            <label className="field">
              <span className="field-label">{zh.dialog.strokeWidth}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={strokeDialog.width}
                  autoFocus
                  onChange={(e) => {
                    const width = e.target.value;
                    setStrokeDialog((v) => (v ? { ...v, width } : v));
                  }}
                  onKeyDown={(e) => e.key === "Enter" && submitStroke()}
                />
                <span className="field-unit">{zh.dialog.px}</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{zh.dialog.strokeOpacity}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={strokeDialog.opacity}
                  onChange={(e) => {
                    const opacity = e.target.value;
                    setStrokeDialog((v) => (v ? { ...v, opacity } : v));
                  }}
                  onKeyDown={(e) => e.key === "Enter" && submitStroke()}
                />
                <span className="field-unit">%</span>
              </span>
            </label>
          </div>
          <div className="field-row">
            <div className="field">
              <span className="field-label">{zh.dialog.strokeColor}</span>
              <span className="field-input">
                <ColorChip
                  hex={strokeDialog.color}
                  label={zh.dialog.strokeColor}
                  onChange={(color) => setStrokeDialog((v) => (v ? { ...v, color } : v))}
                />
              </span>
            </div>
            <div className="field">
              <span className="field-label">{zh.dialog.strokePosition}</span>
              <div className="editor-ws" role="group" aria-label={zh.dialog.strokePosition}>
                {(
                  [
                    ["inside", zh.dialog.strokeInside],
                    ["center", zh.dialog.strokeCenter],
                    ["outside", zh.dialog.strokeOutside],
                  ] as const
                ).map(([pos, label]) => (
                  <button
                    key={pos}
                    type="button"
                    className={strokeDialog.position === pos ? "ws-btn is-on" : "ws-btn"}
                    onClick={() => setStrokeDialog((v) => (v ? { ...v, position: pos } : v))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </DraggableModal>
      )}
      {/* 图层 > 重命名图层 */}
      {renameDialog && (
        <DraggableModal
          id="rename-layer"
          title={zh.dialog.renameTitle}
          onClose={() => setRenameDialog(null)}
          width={420}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setRenameDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={submitRename}>
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">{zh.dialog.renameHint}</p>
          <label className="field">
            <span className="field-label">{zh.dialog.renameName}</span>
            <span className="field-input">
              <input
                type="text"
                value={renameDialog.name}
                autoFocus
                onChange={(e) => {
                  const name = e.target.value;
                  setRenameDialog((v) => (v ? { ...v, name } : v));
                }}
                onKeyDown={(e) => e.key === "Enter" && submitRename()}
              />
            </span>
          </label>
        </DraggableModal>
      )}
      {/* 新建参考线版面：列 / 行 / 间距 / 边距，一次铺满整张画布 */}
      {layoutDialog && (
        <DraggableModal
          id="layout-dialog"
          title={zh.dialog.layoutTitle}
          onClose={() => setLayoutDialog(null)}
          width={460}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setLayoutDialog(null)}
              >
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={submitLayout}>
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">{zh.dialog.layoutHint}</p>
          <div className="guide-layout-form">
            <div className="field-row">
              <label className="field">
                <span className="field-label">{zh.dialog.layoutColumns}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={layoutDialog.cols}
                    autoFocus
                    onChange={(e) => {
                      const cols = e.target.value;
                      setLayoutDialog((v) => (v ? { ...v, cols } : v));
                    }}
                  />
                </span>
              </label>
              <label className="field">
                <span className="field-label">{zh.dialog.layoutRows}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={layoutDialog.rows}
                    onChange={(e) => {
                      const rows = e.target.value;
                      setLayoutDialog((v) => (v ? { ...v, rows } : v));
                    }}
                  />
                </span>
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span className="field-label">{zh.dialog.layoutColGutter}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    value={layoutDialog.colGutter}
                    onChange={(e) => {
                      const colGutter = e.target.value;
                      setLayoutDialog((v) => (v ? { ...v, colGutter } : v));
                    }}
                  />
                  <span className="field-unit">{zh.dialog.px}</span>
                </span>
              </label>
              <label className="field">
                <span className="field-label">{zh.dialog.layoutRowGutter}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    value={layoutDialog.rowGutter}
                    onChange={(e) => {
                      const rowGutter = e.target.value;
                      setLayoutDialog((v) => (v ? { ...v, rowGutter } : v));
                    }}
                  />
                  <span className="field-unit">{zh.dialog.px}</span>
                </span>
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span className="field-label">{zh.dialog.layoutMargin}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    value={layoutDialog.margin}
                    onChange={(e) => {
                      const margin = e.target.value;
                      setLayoutDialog((v) => (v ? { ...v, margin } : v));
                    }}
                  />
                  <span className="field-unit">{zh.dialog.px}</span>
                </span>
              </label>
              <div className="field guide-layout-clear">
                <Check
                  label={zh.dialog.layoutClear}
                  on={layoutDialog.clear}
                  onChange={(clear) => setLayoutDialog((v) => (v ? { ...v, clear } : v))}
                />
              </div>
            </div>
          </div>
        </DraggableModal>
      )}
      {exportOpen && (
        <ExportDialog
          docName={doc.name}
          width={doc.width}
          height={doc.height}
          defaultFormat={doc.bitsPerChannel === 16 ? "tiff16" : prefs.exportFormat === "jpg" ? "jpeg" : prefs.exportFormat}
          defaultQuality={prefs.exportQuality}
          docDepth={doc.bitsPerChannel}
          onCancel={() => setExportOpen(false)}
          onExport={(format, quality) => void doExport(format, quality)}
        />
      )}
      {layerExportId && (
        <ExportDialog
          docName={doc.layers.find((l) => l.id === layerExportId)?.name ?? doc.name}
          width={doc.width}
          height={doc.height}
          defaultFormat={doc.bitsPerChannel === 16 ? "tiff16" : prefs.exportFormat === "jpg" ? "jpeg" : prefs.exportFormat}
          defaultQuality={prefs.exportQuality}
          docDepth={doc.bitsPerChannel}
          onCancel={() => setLayerExportId(null)}
          onExport={(format, quality) => {
            const id = layerExportId;
            setLayerExportId(null);
            void doExportLayer(format, quality, id);
          }}
        />
      )}
      {printSrc && (
        <PrintDialog
          docName={doc.name}
          width={doc.width}
          height={doc.height}
          docDpi={doc.dpi}
          source={printSrc}
          onClose={() => setPrintSrc(null)}
          onDone={(msg) => setToast(msg)}
        />
      )}
      {packageSrc && (
        <PicturePackageDialog
          docName={doc.name}
          source={packageSrc}
          onClose={() => setPackageSrc(null)}
          onDone={(msg) => setToast(msg)}
        />
      )}
      {textureTarget && (
        <TextureFitDialog
          object={textureTarget.surface}
          layerName={textureTarget.name}
          onClose={() => setTextureTarget(null)}
          onApply={(result, label) => {
            const layer = { ...createLayer(doc.width, doc.height, label), surface: result };
            onCommit(insertAboveActive(doc, layer), "纹理贴合");
            setTextureTarget(null);
          }}
        />
      )}
      {skyTarget && (
        <SkyReplaceDialog
          object={skyTarget.surface}
          layerName={skyTarget.name}
          onClose={() => setSkyTarget(null)}
          onApply={(result, label) => {
            const layer = { ...createLayer(doc.width, doc.height, label), surface: result };
            onCommit(insertAboveActive(doc, layer), "天空替换");
            setSkyTarget(null);
          }}
        />
      )}
      {neuralTarget && (
        <NeuralFiltersDialog
          object={neuralTarget.surface}
          layerName={neuralTarget.name}
          onClose={() => setNeuralTarget(null)}
          onApply={(result, label) => {
            const layer = { ...createLayer(doc.width, doc.height, label), surface: result };
            onCommit(insertAboveActive(doc, layer), "神经滤镜");
            setNeuralTarget(null);
          }}
        />
      )}
      {sizeDialog !== null && (
        <ImageSizeDialog
          mode={sizeDialog}
          width={doc.width}
          height={doc.height}
          dpi={doc.dpi}
          onApply={(w, h, anchor, opts) => {
            // 关掉「重新采样」时 PS 只改打印分辨率，像素数一寸不动。
            if (sizeDialog === "image" && opts && !opts.resample) {
              onCommit({ ...doc, dpi: opts.dpi, dirty: true }, zh.dialog.imageSizeTitle);
              return;
            }
            onCommit(
              sizeDialog === "image"
                ? resizeDocument(doc, w, h, opts?.method ?? "auto")
                : resizeCanvas(doc, w, h, anchor),
              sizeDialog === "image" ? zh.dialog.imageSizeTitle : zh.dialog.canvasSizeTitle,
            );
          }}
          onClose={() => setSizeDialog(null)}
        />
      )}
      {trimOpen && (
        <TrimDialog onApply={submitTrim} onClose={() => setTrimOpen(false)} />
      )}
      {conditionalModeOpen && (
        <ConditionalModeDialog
          doc={doc}
          onApply={submitConditionalMode}
          onClose={() => setConditionalModeOpen(false)}
        />
      )}
      {fitImageOpen && (
        <FitImageDialog
          doc={doc}
          onApply={submitFitImage}
          onClose={() => setFitImageOpen(false)}
        />
      )}
      {contactSheetPaths && (
        <ContactSheetDialog
          count={contactSheetPaths.length}
          onApply={submitContactSheet}
          onClose={() => setContactSheetPaths(null)}
        />
      )}
      {smartFilterBlendIndex !== null && (
        <SmartFilterBlendDialog
          doc={doc}
          initialIndex={smartFilterBlendIndex}
          onApply={submitSmartFilterBlend}
          onClose={() => setSmartFilterBlendIndex(null)}
        />
      )}
      {interpretFootageOpen && activeVideoLayer(doc) && (
        <InterpretFootageDialog
          fps={activeVideoLayer(doc)!.video.fps}
          onApply={submitInterpretFootage}
          onClose={() => setInterpretFootageOpen(false)}
        />
      )}
      {saveSelOpen && (
        <SaveSelectionDialog
          doc={doc}
          onApply={(next) => {
            setSaveSelOpen(false);
            onCommit(next, zh.dialog.channelSaveTitle);
          }}
          onClose={() => setSaveSelOpen(false)}
        />
      )}
      {loadSelOpen && (
        <LoadSelectionDialog
          doc={doc}
          onPreview={previewDoc}
          onApply={(next) => {
            setLoadSelOpen(false);
            onCommit(next, zh.dialog.channelLoadTitle);
          }}
          onClose={() => setLoadSelOpen(false)}
        />
      )}
      {calcOpen && (
        <CalculationsDialog
          doc={doc}
          onApply={(next, label) => {
            setCalcOpen(false);
            onCommit(next, label);
          }}
          onClose={() => setCalcOpen(false)}
        />
      )}
      {cafOpen && (
        <ContentAwareFillDialog
          doc={doc}
          onApply={(next, label) => {
            setCafOpen(false);
            onCommit(next, label);
          }}
          onClose={() => setCafOpen(false)}
        />
      )}
      {newDocOpen && (
        <NewDocumentDialog onCreate={createNewDoc} onClose={() => setNewDocOpen(false)} />
      )}
      {refineOpen && (
        <RefineEdgeDialog
          doc={doc}
          onPreview={previewDoc}
          onApply={(next) => {
            setRefineOpen(false);
            onCommit(next, zh.dialog.refineEdgeTitle);
          }}
          onClose={() => setRefineOpen(false)}
        />
      )}
      {gallery && (
        <FilterGallery
          doc={doc}
          onPreview={previewDoc}
          onApply={(next) => {
            setGallery(false);
            onCommit(next, zh.dialog.filterTitle);
          }}
          onClose={() => setGallery(false)}
        />
      )}
      {filterFx && (
        <FilterFxDialog
          doc={doc}
          filterId={filterFx}
          onPreview={previewDoc}
          onApply={(next) => {
            lastFilterRef.current = filterFx;
            setFilterFx(null);
            onCommit(next, filterDef(filterFx)?.label ?? zh.dialog.filterTitle);
          }}
          onClose={() => setFilterFx(null)}
        />
      )}
      {adjustFx && (
        <AdjustDialog
          doc={doc}
          docs={docs}
          adjustId={adjustFx}
          targetLayerId={adjustFxTarget ?? undefined}
          compSource={compRef.current}
          onRequestPick={requestLevelPick}
          onPreview={previewDoc}
          onApply={(next) => {
            setAdjustFx(null);
            setAdjustFxTarget(null);
            onCommit(next, adjustDef(adjustFx).label);
          }}
          onClose={() => {
            setAdjustFx(null);
            setAdjustFxTarget(null);
          }}
        />
      )}
      {colorRangeOpen && (
        <ColorRangeDialog
          doc={doc}
          onRequestPick={requestLevelPick}
          onApply={(mask) => {
            setColorRangeOpen(false);
            if (isSelectionEmpty(mask)) {
              setError(zh.selection.similarEmpty);
              return;
            }
            onCommit(setSelection(doc, mask), zh.selection.colorRange);
          }}
          onClose={() => setColorRangeOpen(false)}
        />
      )}
      {blurGalleryId && (
        <BlurGalleryDialog
          doc={doc}
          filterId={blurGalleryId}
          scale={scale}
          onPinsChange={setBlurPins}
          onCb={setBlurPinsCb}
          onPreview={previewDoc}
          onApply={(next) => {
            setBlurGalleryId(null);
            onCommit(next, filterDef(blurGalleryId)?.label ?? "模糊画廊");
          }}
          onClose={() => setBlurGalleryId(null)}
        />
      )}
      {cameraRawOpen && (
        <CameraRawDialog
          doc={doc}
          onPreview={previewDoc}
          onApply={(next) => {
            setCameraRawOpen(false);
            onCommit(next, "Camera Raw");
          }}
          onClose={() => setCameraRawOpen(false)}
        />
      )}
      {liquify && (
        <LiquifyDialog
          doc={doc}
          themeMode={themeMode}
          onApply={(next) => {
            setLiquify(false);
            onCommit(next, zh.liquify.title);
          }}
          onClose={() => setLiquify(false)}
        />
      )}
      {puppet && (
        <PuppetWarpDialog
          doc={doc}
          themeMode={themeMode}
          defaultMode={puppet}
          onApply={(next) => {
            setPuppet(null);
            onCommit(next, puppet === "affine" ? "透视变形" : "木偶变形");
          }}
          onClose={() => setPuppet(null)}
            showMesh={showWarpMesh}
            showPins={showWarpPins}
            grid={warpGrid}
          />
      )}
      {brushPanelOpen && usesBrush(tool) && (
        <BrushSettingsPanel
          brush={brush}
          isEraser={tool === "eraser"}
          onBrush={(patch) => setBrush((b) => ({ ...b, ...patch }))}
          onClose={() => setBrushPanelOpen(false)}
        />
      )}
      {penDiagOpen && <PenDiagnostics open onClose={() => setPenDiagOpen(false)} />}
      {prefsOpen && (
        <Preferences
          page={prefsPage}
          onPage={setPrefsPage}
          onClose={() => setPrefsOpen(false)}
          brush={brush}
          onBrush={(patch) => setBrush((b) => ({ ...b, ...patch }))}
          onResetLayout={() =>
            setDockOpen({
              grade: false,
              props: true,
              color: true,
              layers: true,
              history: false,
              navigator: false,
              histogram: false,
              scopes: false,
              info: false,
              guides: false,
              brushes: false,
            })
          }
          onClearRecent={() => {
            clearStoredRecent();
            setToast("已清空最近文件");
          }}
          plugins={plugins}
          onLoadPlugin={() => void loadPluginManifest()}
          onUnloadPlugin={unloadPluginById}
        />
      )}
      {pendingPlugin && (
        <DraggableModal
          id="plugin-confirm"
          title={String(zh.plugin.confirmTitle)}
          width={520}
          onClose={() => setPendingPlugin(null)}
          footer={
            <>
              <button className="btn-ghost btn-sm" onClick={() => setPendingPlugin(null)}>
                {zh.plugin.cancel}
              </button>
              <button className="btn-primary btn-sm" onClick={confirmPendingPlugin}>
                {zh.plugin.allow}
              </button>
            </>
          }
        >
          <p>
            {String(zh.plugin.confirmHint)
              .replace("{name}", pendingPlugin.parsed.manifest.name)
              .replace("{id}", pendingPlugin.parsed.manifest.id)}
          </p>
          <h4>{zh.plugin.permissions}</h4>
          <ul>
            {pendingPlugin.parsed.manifest.permissions.map((perm) => (
              <li key={perm}>{pluginPermissionLabel(perm)}</li>
            ))}
          </ul>
          <h4>{zh.plugin.menus}</h4>
          <ul>
            {pendingPlugin.parsed.actions.map((entry) => (
              <li key={entry.key}>{entry.label}</li>
            ))}
          </ul>
        </DraggableModal>
      )}
      {error && <div className="editor-errorbar">{error}</div>}
      {toast && <div className="toast">{toast}</div>}
      {/* 画布 / 图层面板共用的右键菜单浮层 */}
      <ContextMenu menu={ctxMenu} onClose={() => setCtxMenu(null)} />
    </div>
  );
}
