/**
 * 选项条（立项规划书 §7.1 的第 ④ 条）。
 *
 * 「3 项随工具变化 + 「⋯ 更多」」，长度恒定 —— 切工具时选项条高度与右端
 * 位置不跳，用户的手指不用重新找地方。前 3 项放最常用的参数，「⋯ 更多」
 * 里放该工具剩下的真实参数与说明。
 *
 * 不做假控件：当前工具没有任何参数时，明确写「此工具暂无可调参数」。
 */
import { Children, Fragment, isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import {
  SAMPLE_SIZES,
  getSampleSize,
  sampleLabel,
  setSampleSize,
} from "../../engine/input/eyedropperSample";
import { type MixerSettings } from "../../engine/mixerBrush";
import type { CombineOp } from "../../core/shapeCombine";
import { zh } from "../../i18n";
import {
  isAdjustmentBrushTool,
  isRetouchTool,
  isSelectionTool,
  isShapeTool,
  isSmudgeTool,
  isTextTool,
  usesBrush,
  type ToolId,
} from "../../tools/catalog";
import {
  type BrushSettings,
  type GradientStyle,
  type SymmetryMode,
} from "../../engine/paint";
import {
  WARP_STYLES,
  type WarpStyle,
} from "../../engine/text";
import { DEFAULT_SHAPE, type ShapeKind, type ShapeSettings } from "../../engine/shapes";
import {
  TEXT_FAMILIES,
  type TextAlign,
  type TextFamilyId,
  type TextSettings,
} from "../../engine/text";
import {
  DEFAULT_RETOUCH,
  needsSample,
  type RetouchMode,
  type RetouchSettings,
  type SpongeMode,
  type ToneRange,
} from "../../engine/retouch";
import type { SelectionMode } from "../../core/selection";
import { BLEND_MODES } from "../../core/layer";
import { clampStarInner, clampStarPoints } from "../../core/starShape";
import {
  ADJUST_BRUSH_KINDS,
  type AdjustBrushKind,
  type AdjustBrushSettings,
} from "../../core/adjustmentBrush";
import type { PerspectiveMode, PerspectiveState } from "../../core/perspective";
import {
  BrushLibrary,
  BrushPresetGroup,
  BrushTipPreview,
  Check,
  ColorField,
  ModeGroup,
  SegGroup,
  Slider,
  resetBrush,
  type SegOption,
} from "./controls";
import NumericField from "./NumericField";
import { CROP_RATIOS, getCropRatioId, setCropRatioId, subscribeCropRatio } from "./cropRatio";
import { useCropOverlayBox } from "./CropOverlay";
import ToolIcon from "./ToolIcon";
import { BrushGalleryButton } from "./BrushGallery";
import "./OptionsBar.css";

/** 自定形状库：先给 6 个常用轮廓，后续再加也不会影响绘制路径。 */
/**
 * 生产界面只留控件，不留教学文案。
 * 选项条里以前塞了一堆「在红眼区域单击…」「平滑度越高…」的说明，
 * 点开「更多」先看到一屏字，真正要调的参数反而被挤下去。
 */
export function stripNotes(node: ReactNode): ReactNode {
  const out: ReactNode[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) {
      out.push(child);
      return;
    }
    const props = child.props as { className?: string; children?: ReactNode };
    if (
      typeof props.className === "string" &&
      props.className.split(/\s+/).includes("opt-note")
    ) {
      return;
    }
    if (child.type === Fragment) {
      out.push(<Fragment key={child.key}>{stripNotes(props.children)}</Fragment>);
      return;
    }
    out.push(child);
  });
  return out;
}

const CUSTOM_SHAPES: { value: ShapeKind; label: string }[] = [  { value: "heart", label: "心形" },
  { value: "triangle", label: "三角形" },
  { value: "diamond", label: "菱形" },
  { value: "arrow", label: "箭头" },
  { value: "cross", label: "十字" },
  { value: "shield", label: "盾牌" },
];

/** 形状路径操作：新建是普通落笔，其余四种按 alpha 与当前层做布尔。 */
const SHAPE_PATH_OPS: { value: "new" | CombineOp; label: string }[] = [
  { value: "new", label: "新建形状" },
  { value: "unite", label: "合并形状" },
  { value: "subtract", label: "减去顶层" },
  { value: "intersect", label: "与区域相交" },
  { value: "exclude", label: "排除重叠" },
];

interface Props {
  tool: ToolId;
  brush: BrushSettings;
  onBrush: (patch: Partial<BrushSettings>) => void;
  /** 混合器画笔：湿润 / 载入 / 混合 / 干燥 */
  mixer: MixerSettings;
  onMixer: (patch: Partial<MixerSettings>) => void;
  /** 修饰工具参数（仿制 / 修复 / 模糊 / 锐化 / 减淡 / 加深 / 海绵共用一套） */
  retouch: RetouchSettings;
  onRetouch: (patch: Partial<RetouchSettings>) => void;
  /** 图案图章：当前图案与已定义图案列表 */
  stampPatternId?: string;
  stampPatterns?: { id: string; name: string }[];
  onStampPattern?: (id: string) => void;
  /** 涂抹力度（推颜色强度 0–100） */
  smudgeStrength: number;
  onSmudgeStrength: (v: number) => void;
  /** 钢笔描边路径：勾选后两端收尖，模拟手绘笔压 */
  penSimulatePressure: boolean;
  onPenSimulatePressure: (v: boolean) => void;
  /** 自由钢笔 / 弯度钢笔：路径平滑度 0–100 */
  pathSmooth?: number;
  onPathSmooth?: (v: number) => void;
  /** 涂抹笔尖角度（−180…180 整数，与 roundness < 100% 配合可见） */
  smudgeAngle: number;
  onSmudgeAngle: (v: number) => void;
  /** 调整画笔：调整类型 / Add-Subtract / 蒙版叠加显示 */
  adjustBrush: AdjustBrushSettings;
  onAdjustBrush: (patch: Partial<AdjustBrushSettings>) => void;
  /** 透视绘图辅助：灭点导线只画在浮层上，端点可吸附 */
  perspective: PerspectiveState;
  onPerspective: (patch: Partial<PerspectiveState>) => void;
  /** 形状工具参数（矩形 / 椭圆 / 直线共用一套） */
  shape: ShapeSettings;
  onShape: (patch: Partial<ShapeSettings>) => void;
  /** 自定形状当前选中的图形（心形 / 三角 / 菱形 / 箭头 / 十字 / 盾牌） */
  customShape?: ShapeKind;
  onCustomShape?: (kind: ShapeKind) => void;
  /** 形状路径操作（新建 / 合并 / 减去 / 相交 / 排除） */
  shapePathOp?: "new" | CombineOp;
  onShapePathOp?: (op: "new" | CombineOp) => void;
  /** 快速选择画笔大小（像素） */
  quickSelectSize?: number;
  onQuickSelectSize?: (v: number) => void;
  /** 磁性套索检测宽度 / 边缘对比度 */
  magneticWidth?: number;
  onMagneticWidth?: (v: number) => void;
  magneticContrast?: number;
  onMagneticContrast?: (v: number) => void;
  /** 文字工具参数（字体 / 字号 / 行距 / 对齐 / 加粗斜体） */
  text: TextSettings;
  onText: (patch: Partial<TextSettings>) => void;
  /** 前景色 / 背景色，以及交换、复位 —— 形状填充描边、油漆桶、渐变都在这里直接改 */
  fg: string;
  bg: string;
  onFg: (hex: string) => void;
  onBg: (hex: string) => void;
  onSwap: () => void;
  onResetColors: () => void;
  /** 缩放 / 抓手工具：视图快捷动作（PS 选项条的放大/缩小/100%/适合屏幕） */
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomActual?: () => void;
  onZoomFit?: () => void;
  /** 旋转视图：当前角度（度）与复位 */
  viewRotation?: number;
  onViewRotation?: (deg: number) => void;
  onViewReset?: () => void;
  /** 标尺工具：轴限制、当前读数、测量比例入口、清除 */
  measureAxis?: "free" | "x" | "y";
  onMeasureAxis?: (v: "free" | "x" | "y") => void;
  measureReadout?: string;
  measureScaleNote?: string;
  onMeasureScaleOpen?: () => void;
  onMeasureClear?: () => void;
  /** 计数工具：标记颜色 / 大小 / 总数 / 清除 */
  countColor?: string;
  onCountColor?: (v: string) => void;
  countSize?: number;
  onCountSize?: (v: number) => void;
  countTotal?: number;
  countHint?: string;
  onCountClear?: () => void;
  /** 移动工具：自动选择图层 */
  autoSelectLayer?: boolean;
  onAutoSelectLayer?: (v: boolean) => void;
  onAlignLayer?: (edge: "top" | "verticalCenters" | "bottom" | "left" | "horizontalCenters" | "right") => void;
  onDistributeLayers?: (edge: "horizontally" | "vertically") => void;
  /** 渐变类型（线性 / 径向 / 角度 / 对称 / 菱形）与反向 */
  gradientStyle: GradientStyle;
  onGradientStyle: (s: GradientStyle) => void;
  gradientReverse: boolean;
  onGradientReverse: (v: boolean) => void;
  /** 渐变工具：仿色 / 混合模式 / 不透明度（PS 选项栏同款） */
  gradientDither: boolean;
  onGradientDither: (v: boolean) => void;
  gradientBlend: string;
  onGradientBlend: (v: string) => void;
  gradientOpacity: number;
  onGradientOpacity: (v: number) => void;
  tolerance: number;
  onTolerance: (v: number) => void;
  /** 选区组合方式（新建 / 添加 / 减去 / 交叉） */
  selectionMode: SelectionMode;
  onSelectionMode: (m: SelectionMode) => void;
  /** 羽化半径（像素） */
  feather: number;
  onFeather: (v: number) => void;
  /** 魔棒：是否只取与落点相连的一片 */
  contiguous: boolean;
  onContiguous: (v: boolean) => void;
  /** 魔棒：对所有图层取样（按合成结果取色） */
  sampleAllLayers?: boolean;
  onSampleAllLayers?: (v: boolean) => void;
  /** 当前画布尺寸，供裁剪工具只读显示 */
  docSize: string;
  /** 切片锁定：锁定后切片工具不能新建 / 拖动 / 清除 */
  slicesLocked?: boolean;
  onSlicesLocked?: (v: boolean) => void;
  /** 打开画笔设置面板（F5）；只有画笔类工具会显示入口 */
  onOpenBrushPanel?: () => void;
  /** 打开绘制录制 / 回放小窗 */
  onOpenPlayback?: () => void;
}

export default function OptionsBar({
  tool,
  brush,
  onBrush,
  mixer,
  onMixer,
  retouch,
  onRetouch,
  stampPatternId,
  stampPatterns,
  onStampPattern,
  smudgeStrength,
  onSmudgeStrength,
  penSimulatePressure,
  onPenSimulatePressure,
  pathSmooth,
  onPathSmooth,
  smudgeAngle,
  onSmudgeAngle,
  adjustBrush,
  onAdjustBrush,
  perspective,
  onPerspective,
  shape,
  onShape,
  customShape,
  onCustomShape,
  shapePathOp,
  onShapePathOp,
  quickSelectSize,
  onQuickSelectSize,
  magneticWidth,
  onMagneticWidth,
  magneticContrast,
  onMagneticContrast,
  text,
  onText,
  fg,
  bg,
  onFg,
  onBg,
  onSwap,
  onResetColors,
  gradientStyle,
  onGradientStyle,
  gradientReverse,
  onGradientReverse,
  gradientDither,
  onGradientDither,
  gradientBlend,
  onGradientBlend,
  gradientOpacity,
  onGradientOpacity,
  tolerance,
  onTolerance,
  selectionMode,
  onSelectionMode,
  feather,
  onFeather,
  contiguous,
  onContiguous,
  sampleAllLayers,
  onSampleAllLayers,
  docSize,
  slicesLocked,
  onSlicesLocked,
  onOpenBrushPanel,
  onOpenPlayback,
  onZoomIn,
  onZoomOut,
  onZoomActual,
  onZoomFit,
  viewRotation,
  onViewRotation,
  onViewReset,
  measureAxis,
  onMeasureAxis,
  measureReadout,
  measureScaleNote,
  onMeasureScaleOpen,
  onMeasureClear,
  countColor,
  onCountColor,
  countSize,
  onCountSize,
  countTotal,
  countHint,
  onCountClear,
  autoSelectLayer,
  onAutoSelectLayer,
  onAlignLayer,
  onDistributeLayers,
}: Props) {
  const ctx: Ctx = {
    onZoomIn,
    onZoomOut,
    onZoomActual,
    onZoomFit,
    viewRotation,
    onViewRotation,
    onViewReset,
    measureAxis,
    onMeasureAxis,
    measureReadout,
    measureScaleNote,
    onMeasureScaleOpen,
    onMeasureClear,
    countColor,
    onCountColor,
    countSize,
    onCountSize,
    countTotal,
    countHint,
    onCountClear,
    autoSelectLayer,
    onAutoSelectLayer,
    onAlignLayer,
    onDistributeLayers,
    brush,
    onBrush,
    mixer,
    onMixer,
    retouch,
    onRetouch,
    stampPatternId,
    stampPatterns,
    onStampPattern,
    smudgeStrength,
    onSmudgeStrength,
    penSimulatePressure,
    onPenSimulatePressure,
    pathSmooth,
    onPathSmooth,
    smudgeAngle,
    onSmudgeAngle,
    adjustBrush,
    onAdjustBrush,
    perspective,
    onPerspective,
    shape,
    onShape,
    customShape,
    onCustomShape,
    shapePathOp,
    onShapePathOp,
    quickSelectSize,
    onQuickSelectSize,
    magneticWidth,
    onMagneticWidth,
    magneticContrast,
    onMagneticContrast,
    text,
    onText,
    fg,
    bg,
    onFg,
    onBg,
    onSwap,
    onResetColors,
    gradientStyle,
    onGradientStyle,
    gradientReverse,
    onGradientReverse,
    gradientDither,
    onGradientDither,
    gradientBlend,
    onGradientBlend,
    gradientOpacity,
    onGradientOpacity,
    tolerance,
    onTolerance,
    selectionMode,
    onSelectionMode,
    feather,
    onFeather,
    contiguous,
    onContiguous,
    sampleAllLayers,
    onSampleAllLayers,
    docSize,
    slicesLocked,
    onSlicesLocked,
  };
  const { main, extra } = buildControls(tool, ctx);
  const extraClean = stripNotes(extra);

  return (
    <div className="optbar" role="toolbar" aria-label={zh.tools[tool]}>
      {/* 工具名与选项组都按工具换 key：换工具时整块重挂载，好让入场动效重放一遍，
          用户一眼能确认「这一下点到了」。 */}
      <span className="optbar-tool" key={`tool-${tool}`}>
        <ToolIcon id={tool} size={18} />
        <span className="optbar-tool-name">{zh.tools[tool]}</span>
      </span>
      <span className="optbar-sep" />

      <div className="optbar-items" key={`items-${tool}`}>
        {main.length > 0 ? main : <span className="optbar-none">—</span>}
      </div>

      {usesBrush(tool) && onOpenBrushPanel && (
        <button
          type="button"
          className="btn-ghost btn-sm optbar-brush-panel"
          title={zh.options.brushPanel.openHint}
          aria-label={zh.options.brushPanel.open}
          onClick={onOpenBrushPanel}
        >
          {/* 只放图标：选项条本来就挤，文字按钮会白占一百多像素把参数挤到第二行 */}
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.2 12.8 10.4 5.6 12.4 7.6 5.2 14.8Z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
            <circle cx="12.4" cy="3.4" r="1.6" fill="currentColor" />
          </svg>
        </button>
      )}

      <MoreMenu>
        {extraClean}
        <PerspectiveControls c={ctx} />
        {onOpenPlayback && (
          <button type="button" className="btn-ghost btn-sm" onClick={onOpenPlayback}>
            {zh.playback.open}
          </button>
        )}
      </MoreMenu>
    </div>
  );
}

/* ---------------- 各项控件 ---------------- */

export interface Ctx {
  /** 缩放工具：视图快捷动作 */
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomActual?: () => void;
  onZoomFit?: () => void;
  viewRotation?: number;
  onViewRotation?: (deg: number) => void;
  onViewReset?: () => void;
  /** 标尺工具 */
  measureAxis?: "free" | "x" | "y";
  onMeasureAxis?: (v: "free" | "x" | "y") => void;
  measureReadout?: string;
  measureScaleNote?: string;
  onMeasureScaleOpen?: () => void;
  onMeasureClear?: () => void;
  /** 计数工具 */
  countColor?: string;
  onCountColor?: (v: string) => void;
  countSize?: number;
  onCountSize?: (v: number) => void;
  countTotal?: number;
  countHint?: string;
  onCountClear?: () => void;
  /** 移动工具：自动选择图层 */
  autoSelectLayer?: boolean;
  onAutoSelectLayer?: (v: boolean) => void;
  onAlignLayer?: (edge: "top" | "verticalCenters" | "bottom" | "left" | "horizontalCenters" | "right") => void;
  onDistributeLayers?: (edge: "horizontally" | "vertically") => void;
  brush: BrushSettings;
  onBrush: (patch: Partial<BrushSettings>) => void;
  mixer: MixerSettings;
  onMixer: (patch: Partial<MixerSettings>) => void;
  retouch: RetouchSettings;
  onRetouch: (patch: Partial<RetouchSettings>) => void;
  stampPatternId?: string;
  stampPatterns?: { id: string; name: string }[];
  onStampPattern?: (id: string) => void;
  smudgeStrength: number;
  onSmudgeStrength: (v: number) => void;
  penSimulatePressure: boolean;
  onPenSimulatePressure: (v: boolean) => void;
  pathSmooth?: number;
  onPathSmooth?: (v: number) => void;
  smudgeAngle: number;
  onSmudgeAngle: (v: number) => void;
  adjustBrush: AdjustBrushSettings;
  onAdjustBrush: (patch: Partial<AdjustBrushSettings>) => void;
  perspective: PerspectiveState;
  onPerspective: (patch: Partial<PerspectiveState>) => void;
  shape: ShapeSettings;
  onShape: (patch: Partial<ShapeSettings>) => void;
  customShape?: ShapeKind;
  onCustomShape?: (kind: ShapeKind) => void;
  shapePathOp?: "new" | CombineOp;
  onShapePathOp?: (op: "new" | CombineOp) => void;
  quickSelectSize?: number;
  onQuickSelectSize?: (v: number) => void;
  magneticWidth?: number;
  onMagneticWidth?: (v: number) => void;
  magneticContrast?: number;
  onMagneticContrast?: (v: number) => void;
  text: TextSettings;
  onText: (patch: Partial<TextSettings>) => void;
  fg: string;
  bg: string;
  onFg: (hex: string) => void;
  onBg: (hex: string) => void;
  onSwap: () => void;
  onResetColors: () => void;
  gradientStyle: GradientStyle;
  onGradientStyle: (s: GradientStyle) => void;
  gradientReverse: boolean;
  onGradientReverse: (v: boolean) => void;
  /** 渐变工具：仿色 / 混合模式 / 不透明度（PS 选项栏同款） */
  gradientDither: boolean;
  onGradientDither: (v: boolean) => void;
  gradientBlend: string;
  onGradientBlend: (v: string) => void;
  gradientOpacity: number;
  onGradientOpacity: (v: number) => void;
  tolerance: number;
  onTolerance: (v: number) => void;
  selectionMode: SelectionMode;
  onSelectionMode: (m: SelectionMode) => void;
  feather: number;
  onFeather: (v: number) => void;
  contiguous: boolean;
  onContiguous: (v: boolean) => void;
  sampleAllLayers?: boolean;
  onSampleAllLayers?: (v: boolean) => void;
  docSize: string;
  slicesLocked?: boolean;
  onSlicesLocked?: (v: boolean) => void;
}

interface Built {
  /** 常驻的 3 项参数（左起） */
  main: ReactNode[];
  /** 「⋯ 更多」里的内容，可以是一段说明加一组控件 */
  extra: ReactNode;
}

/** 渐变类型：与 PS 的五种对应。 */
const GRADIENT_OPTIONS: SegOption<GradientStyle>[] = [
  { value: "linear", label: zh.options.gradientLinear, hint: zh.options.gradientTypeHint },
  { value: "radial", label: zh.options.gradientRadial, hint: zh.options.gradientTypeHint },
  { value: "angle", label: zh.options.gradientAngle, hint: zh.options.gradientTypeHint },
  { value: "reflected", label: zh.options.gradientReflected, hint: zh.options.gradientTypeHint },
  { value: "diamond", label: zh.options.gradientDiamond, hint: zh.options.gradientTypeHint },
];

/** 前景 / 背景两个可编辑色块 + 交换与复位，供渐变、油漆桶、形状共用。 */
function ColorPair({ c, compact }: { c: Ctx; compact?: boolean }) {
  return (
    <>
      <ColorField
        key="fg"
        label={zh.tools.fg}
        hex={c.fg}
        onChange={c.onFg}
        compact={compact}
        footer={
          <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
            {zh.options.swap}
          </button>
        }
      />
      <ColorField
        key="bg"
        label={zh.tools.bgColor}
        hex={c.bg}
        onChange={c.onBg}
        compact={compact}
        footer={
          <button type="button" className="btn-ghost btn-xs" onClick={c.onResetColors}>
            {zh.options.colorsDefault}
          </button>
        }
      />
    </>
  );
}

/**
 * 对称控件：画笔与涂抹共用同一套。
 * 径向模式才显示扇区数 / 镜像开关 / 复位中心，避免给镜像模式摆一堆假参数。
 */
function SymmetryControls({ c }: { c: Ctx }) {
  const mode = c.brush.symmetry ?? "none";
  return (
    <>
      <SegGroup
        label={zh.options.symmetry}
        value={mode}
        onChange={(symmetry: SymmetryMode) => c.onBrush({ symmetry })}
        options={[
          { value: "none", label: zh.options.symmetryNone },
          { value: "vertical", label: zh.options.symmetryVertical, hint: zh.options.symmetryHint },
          { value: "horizontal", label: zh.options.symmetryHorizontal, hint: zh.options.symmetryHint },
          { value: "both", label: zh.options.symmetryBoth, hint: zh.options.symmetryHint },
          { value: "radial", label: zh.options.radial, hint: zh.options.radialHint },
        ]}
      />
      {mode === "radial" && (
        <>
          <div className="opt-extra-row">
            <Slider
              key="radialSectors"
              label={zh.options.radialSectors}
              min={2}
              max={32}
              value={c.brush.radialSectors ?? 6}
              onChange={(v) => c.onBrush({ radialSectors: v })}
              hint={zh.options.radialHint}
            />
            <Check
              key="radialMirror"
              label={zh.options.radialMirror}
              on={c.brush.radialMirror === true}
              onChange={(v) => c.onBrush({ radialMirror: v })}
              hint={zh.options.radialHint}
            />
          </div>
          <p className="opt-note">{zh.options.radialCenterHint}</p>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => c.onBrush({ radialCenter: null })}
          >
            {zh.options.radialCenterReset}
          </button>
        </>
      )}
    </>
  );
}

/** 透视辅助：所有工具都能开，导线只画在浮层，端点吸附由画布管线执行。 */
function PerspectiveControls({ c }: { c: Ctx }) {
  const p = c.perspective;
  return (
    <>
      <SegGroup
        label={zh.options.perspective}
        value={p.mode}
        onChange={(mode: PerspectiveMode) => c.onPerspective({ mode })}
        options={[
          { value: "off", label: zh.options.perspectiveOff },
          { value: "one", label: zh.options.perspectiveOne, hint: zh.options.perspectiveHint },
          { value: "two", label: zh.options.perspectiveTwo, hint: zh.options.perspectiveHint },
          { value: "three", label: zh.options.perspectiveThree, hint: zh.options.perspectiveHint },
        ]}
      />
      {p.mode !== "off" && (
        <>
          <div className="opt-extra-row">
            <Check
              key="perspectiveSnap"
              label={zh.options.perspectiveSnap}
              on={p.snap}
              onChange={(v) => c.onPerspective({ snap: v })}
              hint={zh.options.perspectiveHint}
            />
            <Slider
              key="perspectiveStrength"
              label={zh.options.perspectiveStrength}
              min={0}
              max={100}
              value={p.strength}
              onChange={(v) => c.onPerspective({ strength: v })}
              suffix="%"
            />
          </div>
          <p className="opt-note">{zh.options.perspectiveHint}</p>
        </>
      )}
    </>
  );
}

/** 形状描边的离散选项：与 PS 选项栏同顺序（类型 → 对齐 → 端点 → 角点）。 */
function StrokeSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: readonly string[];
  onChange: (v: number) => void;
}) {
  return (
    <span className="opt">
      <span className="opt-label">{label}</span>
      <select
        className="opt-select"
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {options.map((text, i) => (
          <option key={text} value={i}>
            {text}
          </option>
        ))}
      </select>
    </span>
  );
}

/**
 * 裁剪「比例」：PS 那排预设（自由 / 原始 / 1:1 / 16:9 …）。
 *
 * 选中的比例写进 cropRatio 小仓库，编辑壳拖手柄时直接读它，
 * 不用把一个数字穿过十几层 props。框已经拖出来时改比例，
 * 编辑壳会订阅到并在原地围绕中心改形。
 */
function CropRatioOptions() {
  const [id, setId] = useState(() => getCropRatioId());
  const box = useCropOverlayBox();
  useEffect(() => subscribeCropRatio(() => setId(getCropRatioId())), []);
  return (
    <>
      <label className="opt">
        <span className="opt-label">比例</span>
        <select
          className="opt-select"
          value={id}
          aria-label="裁剪比例"
          onChange={(e) => setCropRatioId(e.target.value)}
        >
          {CROP_RATIOS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <span className="opt">
        <span className="opt-label">裁剪尺寸</span>
        <span className="opt-readonly">
          {box && box.w >= 1 && box.h >= 1
            ? `${Math.round(box.w)} × ${Math.round(box.h)} px`
            : "拖出裁剪框后显示"}
        </span>
      </span>
    </>
  );
}

/** 吸管「取样大小」：点取样 / 3×3 / 5×5 / 11×11 / 51×51 / 101×101。 */
function EyedropperOptions() {
  const [size, setSize] = useState(() => getSampleSize());
  useEffect(() => {
    const onEvt = (e: Event) => {
      const d = (e as CustomEvent<number>).detail;
      if (typeof d === "number") setSize(d);
    };
    window.addEventListener("strata:eyedropper-sample", onEvt as EventListener);
    return () => window.removeEventListener("strata:eyedropper-sample", onEvt as EventListener);
  }, []);
  return (
    <label className="opt">
      <span className="opt-label">取样大小</span>
      <select
        className="opt-select"
        value={size}
        aria-label="取样大小"
        onChange={(e) => setSize(setSampleSize(Number(e.target.value)))}
      >
        {SAMPLE_SIZES.map((s) => (
          <option key={s} value={s}>
            {sampleLabel(s)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function buildControls(tool: ToolId, c: Ctx): Built {
  // 涂抹：沿用画笔的笔尖 / 尺寸 / 硬度 / 流量，颜色由画布决定，另给一个推挤力度
  if (isSmudgeTool(tool)) {
    return {
      main: [
        <BrushTipPreview key="tip" brush={c.brush} isEraser={false} />,
        <Slider
          key="size"
          label={zh.options.size}
          min={1}
          max={500}
          value={c.brush.size}
          onChange={(v) => c.onBrush({ size: v })}
        />,
        <Slider
          key="strength"
          label={zh.options.smudgeStrength}
          min={1}
          max={100}
          value={c.smudgeStrength}
          onChange={c.onSmudgeStrength}
          suffix="%"
        />,
        <Slider
          key="smudge-angle"
          label={zh.options.smudgeAngle}
          min={-180}
          max={180}
          value={c.smudgeAngle}
          onChange={c.onSmudgeAngle}
          suffix="°"
          hint={String(zh.options.smudgeAngleHint)}
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.smudgeHint}</p>
          <Slider
            key="hardness"
            label={zh.options.hardness}
            min={0}
            max={100}
            value={c.brush.hardness}
            onChange={(v) => c.onBrush({ hardness: v })}
            suffix="%"
          />
          <Slider
            key="flow"
            label={zh.options.flow}
            min={1}
            max={100}
            value={c.brush.flow}
            onChange={(v) => c.onBrush({ flow: v })}
            suffix="%"
          />
          <Slider
            key="roundness"
            label={zh.options.roundness}
            min={1}
            max={100}
            value={c.brush.roundness}
            onChange={(v) => c.onBrush({ roundness: v })}
            suffix="%"
          />
          <SymmetryControls c={c} />
        </>
      ),
    };
  }

  // 调整画笔：核心是「画哪种调整 / 加还是减」，笔尖参数沿用画笔那一套
  if (isAdjustmentBrushTool(tool)) {
    const kindLabels = zh.options.adjustBrushKinds as Record<string, string>;
    return {
      main: [
        <span className="opt" key="adjust-kind">
          <span className="opt-label">{zh.options.adjustBrushAdjustment}</span>
          <select
            className="opt-select"
            value={c.adjustBrush.kind}
            onChange={(e) => c.onAdjustBrush({ kind: e.target.value as AdjustBrushKind })}
          >
            {ADJUST_BRUSH_KINDS.map((entry) => (
              <option key={entry.kind} value={entry.kind}>
                {kindLabels[entry.kind] ?? entry.kind}
              </option>
            ))}
          </select>
        </span>,
        <SegGroup
          key="mask-mode"
          label={zh.options.adjustBrushMaskMode}
          value={c.adjustBrush.subtract ? "subtract" : "add"}
          options={[
            { value: "add", label: "+", hint: zh.options.adjustBrushAdd },
            { value: "subtract", label: "−", hint: zh.options.adjustBrushSubtract },
          ]}
          onChange={(v) => c.onAdjustBrush({ subtract: v === "subtract" })}
        />,
        <BrushTipPreview key="tip" brush={c.brush} isEraser={false} />,
        <Slider
          key="size"
          label={zh.options.size}
          min={1}
          max={500}
          value={c.brush.size}
          onChange={(v) => c.onBrush({ size: v })}
        />,
        <Check
          key="overlay"
          label={zh.options.adjustBrushOverlay}
          on={c.adjustBrush.overlay}
          onChange={(v) => c.onAdjustBrush({ overlay: v })}
          hint={zh.options.adjustBrushOverlayHint}
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.adjustBrushHint}</p>
          <p className="opt-note">
            {c.adjustBrush.subtract
              ? zh.options.adjustBrushSubtract
              : zh.options.adjustBrushAdd}
          </p>
          <Slider
            key="hardness"
            label={zh.options.hardness}
            min={0}
            max={100}
            value={c.brush.hardness}
            onChange={(v) => c.onBrush({ hardness: v })}
            suffix="%"
          />
          <Slider
            key="opacity"
            label={zh.options.opacity}
            min={1}
            max={100}
            value={c.brush.opacity}
            onChange={(v) => c.onBrush({ opacity: v })}
            suffix="%"
          />
          <Slider
            key="flow"
            label={zh.options.flow}
            min={1}
            max={100}
            value={c.brush.flow}
            onChange={(v) => c.onBrush({ flow: v })}
            suffix="%"
          />
        </>
      ),
    };
  }

  // 混合器画笔：四项混合参数 + 画笔基本形状，Alt 吸材质后逐笔混合沉积
  if (tool === "mixerBrush") {
    const m = [
      ["wetness", zh.options.mixerWetness, zh.options.mixerWetnessHint],
      ["load", zh.options.mixerLoad, zh.options.mixerLoadHint],
      ["mix", zh.options.mixerMix, zh.options.mixerMixHint],
      ["dry", zh.options.mixerDry, zh.options.mixerDryHint],
    ] as const;
    return {
      main: [
        <BrushTipPreview key="tip" brush={c.brush} isEraser={false} />,
        <Slider
          key="size"
          label={zh.options.size}
          min={1}
          max={500}
          value={c.brush.size}
          onChange={(v) => c.onBrush({ size: v })}
        />,
        <Slider
          key="mixer-wetness"
          label={m[0][1]}
          min={0}
          max={100}
          value={c.mixer.wetness}
          onChange={(v) => c.onMixer({ wetness: v })}
          suffix="%"
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.mixerHint}</p>
          <div className="opt-extra-row">
            {m.slice(1).map(([key, label, hint]) => (
              <Slider
                key={key}
                label={label}
                min={0}
                max={100}
                value={c.mixer[key]}
                onChange={(v) => c.onMixer({ [key]: v })}
                suffix="%"
                hint={hint}
              />
            ))}
          </div>
          <div className="opt-extra-row">
            <Slider
              key="hardness"
              label={zh.options.hardness}
              min={0}
              max={100}
              value={c.brush.hardness}
              onChange={(v) => c.onBrush({ hardness: v })}
              suffix="%"
            />
            <Slider
              key="flow"
              label={zh.options.flow}
              min={1}
              max={100}
              value={c.brush.flow}
              onChange={(v) => c.onBrush({ flow: v })}
              suffix="%"
            />
          </div>
        </>
      ),
    };
  }

  if (usesBrush(tool)) {
    const isEraser = tool === "eraser";
    return {
      main: [
        <BrushTipPreview key="tip" brush={c.brush} isEraser={isEraser} />,
        <BrushGalleryButton key="gallery" brush={c.brush} onPatch={c.onBrush} />,
        isEraser ? null : (
          <ColorField
            key="color"
            label={zh.options.color}
            hex={c.brush.color}
            onChange={c.onFg}
            hint={zh.options.brushColorHint}
            footer={
              <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
                {zh.options.swap}
              </button>
            }
          />
        ),
        <Slider
          key="size"
          label={zh.options.size}
          min={1}
          max={500}
          value={c.brush.size}
          onChange={(v) => c.onBrush({ size: v })}
        />,
        <Slider
          key="hardness"
          label={zh.options.hardness}
          min={0}
          max={100}
          value={c.brush.hardness}
          onChange={(v) => c.onBrush({ hardness: v })}
          suffix="%"
        />,
        <Slider
          key="opacity"
          label={zh.options.opacity}
          min={1}
          max={100}
          value={c.brush.opacity}
          onChange={(v) => c.onBrush({ opacity: v })}
          suffix="%"
        />,
        <Slider
          key="flow"
          label={zh.options.flow}
          min={1}
          max={100}
          value={c.brush.flow}
          onChange={(v) => c.onBrush({ flow: v })}
          suffix="%"
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{isEraser ? zh.options.eraserHint : zh.options.brushHint}</p>
          {/* 笔尖预设条搬到「更多」里：它在选项条上占 200px，会把大小 / 硬度 /
              不透明度挤到第二行。要换笔尖，点「更多」一步就到。 */}
          <div className="opt-prez">
            <span className="opt-prez-label">{zh.options.preset}</span>
            <BrushPresetGroup brush={c.brush} onPatch={c.onBrush} />
          </div>
          <div className="opt-extra-row">
            <Slider
              key="spacing"
              label={zh.options.spacing}
              min={1}
              max={50}
              value={c.brush.spacing}
              onChange={(v) => c.onBrush({ spacing: v })}
              suffix="%"
            />
            <Slider
              key="smoothing"
              label={zh.options.smoothing}
              min={0}
              max={100}
              value={c.brush.smoothing}
              onChange={(v) => c.onBrush({ smoothing: v })}
              suffix="%"
              hint={zh.options.smoothingHint}
            />
          </div>
          <p className="opt-note">{zh.options.spacingHint}</p>
          <p className="opt-note">{zh.options.penHint}</p>
          <div className="opt-extra-row">
            <Check
              key="penPressure"
              label={zh.options.penPressure}
              on={c.brush.penPressure !== false}
              onChange={(v) => c.onBrush({ penPressure: v })}
              hint={zh.options.penPressureHint}
            />
            <Check
              key="penTilt"
              label={zh.options.penTilt}
              on={c.brush.penTilt !== false}
              onChange={(v) => c.onBrush({ penTilt: v })}
              hint={zh.options.penTiltHint}
            />
            <Check
              key="penEraser"
              label={zh.options.penEraser}
              on={c.brush.penEraser !== false}
              onChange={(v) => c.onBrush({ penEraser: v })}
              hint={zh.options.penEraserHint}
            />
          </div>
          <div className="opt-extra-row">
            <Slider
              key="penTiltStrength"
              label={zh.options.penTiltStrength}
              min={0}
              max={100}
              value={c.brush.penTiltStrength ?? 70}
              onChange={(v) => c.onBrush({ penTiltStrength: v })}
              suffix="%"
              hint={zh.options.penTiltStrengthHint}
            />
          </div>
          <div className="opt-extra-row">
            <Check
              key="pulled"
              label={zh.options.pulledString}
              on={c.brush.pulledString}
              onChange={(v) => c.onBrush({ pulledString: v })}
              hint={zh.options.pulledStringHint}
            />
            <Check
              key="catchUp"
              label={zh.options.catchUp}
              on={c.brush.catchUp}
              onChange={(v) => c.onBrush({ catchUp: v })}
              hint={zh.options.catchUpHint}
            />
            <Check
              key="catchUpEnd"
              label={zh.options.catchUpOnEnd}
              on={c.brush.catchUpOnEnd}
              onChange={(v) => c.onBrush({ catchUpOnEnd: v })}
              hint={zh.options.catchUpOnEndHint}
            />
          </div>
          <div className="opt-extra-row">
            <SegGroup
              label={zh.options.tip}
              value={c.brush.tip}
              onChange={(tip) => c.onBrush({ tip })}
              options={[
                { value: "round", label: zh.options.tipRound },
                { value: "pencil", label: zh.options.tipPencil },
                { value: "chalk", label: zh.options.tipChalk },
                { value: "bristle", label: zh.options.tipBristle },
                { value: "spray", label: zh.options.tipSpray },
              ]}
            />
            <SegGroup
              label={zh.options.texture}
              value={c.brush.texture}
              onChange={(texture) => c.onBrush({ texture })}
              options={[
                { value: "none", label: zh.options.textureNone },
                { value: "paper", label: zh.options.texturePaper },
                { value: "canvas", label: zh.options.textureCanvas },
                { value: "grain", label: zh.options.textureGrain },
                { value: "dots", label: zh.options.textureDots },
              ]}
            />
          </div>
          <SymmetryControls c={c} />
          <p className="opt-note">{zh.options.tipHint}</p>
          <p className="opt-note">{zh.options.textureHint}</p>
          <div className="opt-extra-row">
            <Slider
              key="textureScale"
              label={zh.options.textureScale}
              min={50}
              max={400}
              value={c.brush.textureScale}
              onChange={(v) => c.onBrush({ textureScale: v })}
              suffix="%"
              hint={zh.options.textureScaleHint}
            />
            <Slider
              key="textureDepth"
              label={zh.options.textureDepth}
              min={0}
              max={100}
              value={c.brush.textureDepth}
              onChange={(v) => c.onBrush({ textureDepth: v })}
              suffix="%"
              hint={zh.options.textureDepthHint}
            />
            <Slider
              key="hueJitter"
              label={zh.options.hueJitter}
              min={0}
              max={100}
              value={c.brush.hueJitter}
              onChange={(v) => c.onBrush({ hueJitter: v })}
              suffix="%"
              hint={zh.options.hueJitterHint}
            />
          </div>
          <div className="opt-extra-row">
            <Slider
              key="jitter"
              label={zh.options.jitter}
              min={0}
              max={100}
              value={c.brush.jitter}
              onChange={(v) => c.onBrush({ jitter: v })}
              suffix="%"
              hint={zh.options.jitterHint}
            />
            <Slider
              key="roundness"
              label={zh.options.roundness}
              min={10}
              max={100}
              value={c.brush.roundness}
              onChange={(v) => c.onBrush({ roundness: v })}
              suffix="%"
              hint={zh.options.roundnessHint}
            />
            <Slider
              key="angle"
              label={zh.options.brushAngle}
              min={0}
              max={360}
              value={c.brush.angle}
              onChange={(v) => c.onBrush({ angle: v })}
              suffix="°"
              hint={zh.options.brushAngleHint}
            />
          </div>
          <div className="opt-extra-row">
            <BrushLibrary brush={c.brush} onPatch={c.onBrush} />
          </div>
          <div className="opt-extra-row">
            <ColorField
              label={zh.options.color}
              hex={c.brush.color}
              onChange={c.onFg}
              hint={zh.options.brushColorHint}
            />
          </div>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => c.onBrush(resetBrush(c.brush))}
          >
            {zh.options.reset}
          </button>
        </>
      ),
    };
  }

  // 修饰七件（仿制 / 修复 / 模糊 / 锐化 / 减淡 / 加深 / 海绵）。
  // 前 3 项恒定（大小 / 硬度 / 力度），其余参数与说明一律进「⋯ 更多」，
  // 这样切工具时选项条长度不跳。
  // 红眼：瞳孔大小与变暗量都直接进检测/去红公式，不是摆设
  if (tool === "redEye") {
    const rt = c.retouch;
    return {
      main: [
        <NumericField
          key="red-eye-size"
          label="瞳孔大小"
          value={rt.size}
          min={4}
          max={300}
          unit="px"
          onChange={(v) => c.onRetouch({ size: v })}
        />,
        <NumericField
          key="red-eye-darken"
          label="变暗量"
          value={rt.strength}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => c.onRetouch({ strength: v })}
        />,
      ],
      extra: <p className="opt-note">在红眼区域单击；范围由瞳孔大小决定，变暗量控制红色压掉多少。</p>,
    };
  }

  // 污点修复 / 修补：大小、边缘硬度、融合强度都作用在同一块局部融合上
  if (tool === "spotHeal" || tool === "patch") {
    const rt = c.retouch;
    return {
      main: [
        <NumericField
          key="heal-size"
          label="修复大小"
          value={rt.size}
          min={4}
          max={400}
          unit="px"
          onChange={(v) => c.onRetouch({ size: v })}
        />,
        <NumericField
          key="heal-hardness"
          label="边缘硬度"
          value={rt.hardness}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => c.onRetouch({ hardness: v })}
        />,
        <NumericField
          key="heal-strength"
          label="融合强度"
          value={rt.strength}
          min={1}
          max={100}
          unit="%"
          onChange={(v) => c.onRetouch({ strength: v })}
        />,
      ],
      extra: (
        <p className="opt-note">
          {tool === "patch"
            ? "修补：在要修的区域单击，圆内用周围纹理做融合。"
            : "污点修复：在瑕疵上单击，圆内按周围颜色融合。"}
        </p>
      ),
    };
  }

  // 图案图章：笔尖直径可调，太小的图章盖不出纹理
  if (tool === "patternStamp") {
    return {
      main: [
        <span className="opt" key="stamp-pattern">
          <span className="opt-label">图案</span>
          <select
            className="opt-select"
            aria-label="图案"
            value={c.stampPatternId ?? ""}
            onChange={(e) => c.onStampPattern?.(e.target.value)}
          >
            <option value="">{c.stampPatterns?.length ? "最新图案" : "尚无图案"}</option>
            {(c.stampPatterns ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </span>,
        <NumericField
          key="stamp-size"
          label="图章大小"
          value={c.retouch.size}
          min={4}
          max={400}
          unit="px"
          onChange={(v) => c.onRetouch({ size: v })}
        />,
      ],
      extra: (
        <p className="opt-note">
          用最近定义的图案盖印；先在矩形选框里框一块，编辑 &gt; 定义图案。
        </p>
      ),
    };
  }

  // 背景橡皮擦 / 颜色替换：容差、连续、对所有图层取样都真的参与取样
  if (tool === "backgroundEraser" || tool === "colorReplace") {
    return {
      main: [
        <NumericField
          key="bg-tolerance"
          label={zh.options.tolerance}
          value={c.tolerance}
          min={0}
          max={255}
          onChange={c.onTolerance}
        />,
        <Check
          key="bg-contiguous"
          label={zh.options.contiguous}
          on={c.contiguous}
          onChange={c.onContiguous}
          hint={zh.options.contiguousHint}
        />,
        <Check
          key="bg-all"
          label={zh.options.sampleAllLayers}
          on={c.sampleAllLayers ?? false}
          onChange={(v) => c.onSampleAllLayers?.(v)}
          hint={zh.options.sampleAllLayersHint}
        />,
      ],
      extra: (
        <p className="opt-note">
          {tool === "backgroundEraser"
            ? "在要擦掉的底色上单击；容差越大，擦掉的相近颜色越多。"
            : "在要替换的颜色上单击，替换成当前前景色。"}
        </p>
      ),
    };
  }

  // 颜色取样器：取样大小与吸管共用同一套，读数显示在直方图面板
  if (tool === "colorSampler") {
    return {
      main: [<EyedropperOptions key="sampler-size" />],
      extra: <p className="opt-note">最多 9 个取样点；Alt + 单击删除最近的一个，读数在直方图面板。</p>,
    };
  }

  if (isRetouchTool(tool)) {
    const mode = tool as RetouchMode;
    const rt = c.retouch;
    const note = RETOUCH_NOTE[mode];

    const main: ReactNode[] = [
      <Slider
        key="size"
        label={zh.options.size}
        min={1}
        max={500}
        value={rt.size}
        onChange={(v) => c.onRetouch({ size: v })}
      />,
      <Slider
        key="hardness"
        label={zh.options.hardness}
        min={0}
        max={100}
        value={rt.hardness}
        onChange={(v) => c.onRetouch({ hardness: v })}
        suffix="%"
      />,
      <Slider
        key="strength"
        label={zh.options.strength}
        min={1}
        max={100}
        value={rt.strength}
        onChange={(v) => c.onRetouch({ strength: v })}
        suffix="%"
      />,
    ];

    const extra: ReactNode[] = [
      <p key="hint" className="opt-note">
        {note.hint}
      </p>,
    ];
    if (needsSample(mode)) {
      extra.push(
        <p key="need" className="opt-note">
          {zh.options.cloneNeedSample}
        </p>,
      );
    }
    if (note.extra) {
      extra.push(
        <p key="ex" className="opt-note">
          {note.extra}
        </p>,
      );
    }

    extra.push(
      <div key="row" className="opt-extra-row">
        <Slider
          key="spacing"
          label={zh.options.spacing}
          min={1}
          max={50}
          value={rt.spacing}
          onChange={(v) => c.onRetouch({ spacing: v })}
          suffix="%"
        />
      </div>,
    );

    if (mode === "sponge") {
      extra.push(
        <SegGroup
          key="sponge"
          label={zh.options.spongeMode}
          value={rt.sponge}
          options={SPONGE_OPTIONS}
          onChange={(v) => c.onRetouch({ sponge: v })}
        />,
      );
    }
    if (mode === "dodge" || mode === "burn") {
      extra.push(
        <SegGroup
          key="range"
          label={zh.options.range}
          value={rt.range}
          options={RANGE_OPTIONS}
          onChange={(v) => c.onRetouch({ range: v })}
        />,
      );
    }

    extra.push(
      <p key="pace" className="opt-note">
        {zh.options.retouchPace}
      </p>,
      <button
        key="reset"
        type="button"
        className="btn-ghost btn-xs"
        onClick={() => c.onRetouch(DEFAULT_RETOUCH)}
      >
        {zh.options.reset}
      </button>,
    );

    return { main, extra: <>{extra}</> };
  }

  // 自由钢笔 / 弯度钢笔：路径平滑度决定锚点密度与曲线顺滑程度
  if (tool === "freePen" || tool === "curvaturePen") {
    return {
      main: [
        <NumericField
          key="path-smooth"
          label="平滑"
          value={c.pathSmooth ?? 50}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => c.onPathSmooth?.(v)}
        />,
      ],
      extra: (
        <p className="opt-note">
          {tool === "curvaturePen"
            ? "弯度钢笔：拖出路径后自动抽稀锚点；平滑度越高，曲线越顺。"
            : "自由钢笔：按住拖出一条路径；平滑度越高，锚点抖动越少。"}
        </p>
      ),
    };
  }

  // 钢笔：先落锚点、再描边路径；画笔大小与模拟压力是这条路径的核心参数
  if (tool === "pen") {
    const st = c.brush;
    return {
      main: [
        <Slider
          key="pen-size"
          label={zh.options.size}
          min={1}
          max={200}
          value={st.size}
          onChange={(v) => c.onBrush({ size: v })}
          suffix="px"
        />,
        <Check
          key="pen-simulate"
          label={zh.options.strokeSimulatePressure}
          on={c.penSimulatePressure}
          onChange={c.onPenSimulatePressure}
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.penPathHint}</p>
          <Slider
            key="pen-flow"
            label={zh.options.flow}
            min={1}
            max={100}
            value={st.flow}
            onChange={(v) => c.onBrush({ flow: v })}
            suffix="%"
          />
        </>
      ),
    };
  }

  // 柳叶笔：实心 / 空心是它的核心语义，不套用普通形状的填充 / 描边三件
  if (tool === "leafPen") {
    const st = c.shape;
    return {
      main: [
        <SegGroup
          key="leaf-mode"
          label={zh.options.leafMode}
          value={st.leafMode}
          options={[
            { value: "solid", label: zh.options.leafSolid, hint: zh.options.leafSolidHint },
            { value: "hollow", label: zh.options.leafHollow, hint: zh.options.leafHollowHint },
            { value: "blur", label: zh.options.leafBlur, hint: zh.options.leafBlurHint },
          ]}
          onChange={(v) => c.onShape({ leafMode: v })}
        />,
        <Slider
          key="leaf-smooth"
          label={zh.options.leafSmooth}
          min={0}
          max={100}
          value={Math.round(st.leafSmooth * 100)}
          onChange={(v) => c.onShape({ leafSmooth: v / 100 })}
          suffix="%"
        />,
        ...(st.leafMode === "blur"
          ? [
              <Slider
                key="leaf-blur"
                label={zh.options.leafBlurRadius}
                min={1}
                max={80}
                value={st.leafBlur ?? 12}
                onChange={(v) => c.onShape({ leafBlur: v })}
                suffix="px"
              />,
            ]
          : []),
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.leafHint}</p>
          <p className="opt-note">
            {st.leafMode === "hollow"
              ? zh.options.leafHollowHint
              : st.leafMode === "blur"
                ? zh.options.leafBlurHint
                : zh.options.leafSolidHint}
          </p>
          <ColorField
            label={zh.options.fill}
            hex={c.fg}
            onChange={c.onFg}
            footer={
              <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
                {zh.options.swap}
              </button>
            }
          />
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => c.onShape(DEFAULT_SHAPE)}
          >
            {zh.options.reset}
          </button>
        </>
      ),
    };
  }

  // 形状三件（矩形 / 椭圆 / 直线）：填充 / 描边 / 线宽恒定在前，说明进「⋯ 更多」
  if (isShapeTool(tool)) {
    const note =
      tool === "shapeRect"
        ? zh.options.shapeRectHint
        : tool === "shapeEllipse"
          ? zh.options.shapeEllipseHint
          : tool === "shapeStar"
            ? zh.options.starHint
            : zh.options.shapeLineHint;
    const st = c.shape;
    return {
      main: [
        tool !== "frame" ? (
          <span className="opt" key="path-op">
            <span className="opt-label">路径</span>
            <select
              className="opt-select"
              value={c.shapePathOp ?? "new"}
              aria-label="形状路径操作"
              onChange={(e) => c.onShapePathOp?.(e.target.value as "new" | CombineOp)}
            >
              {SHAPE_PATH_OPS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </span>
        ) : null,
        tool === "customShape" ? (
          <span className="opt" key="custom-kind">
            <span className="opt-label">图形</span>
            <select
              className="opt-select"
              value={c.customShape ?? "heart"}
              aria-label={zh.tools.customShape}
              onChange={(e) => c.onCustomShape?.(e.target.value as ShapeKind)}
            >
              {CUSTOM_SHAPES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </span>
        ) : null,
        tool !== "frame" ? (
          <>
            <Check
              key="fill"
              label={zh.options.fill}
              on={st.fill}
              onChange={(v) => c.onShape({ fill: v })}
              hint={zh.options.shapeFillHint}
            />
            <Check
              key="stroke"
              label={zh.options.stroke}
              on={st.stroke}
              onChange={(v) => c.onShape({ stroke: v })}
              hint={zh.options.shapeStrokeHint}
            />
          </>
        ) : null,
        <Slider
          key="sw"
          label={zh.options.strokeWidth}
          min={tool === "frame" ? 8 : 0}
          max={100}
          value={tool === "frame" ? Math.max(8, st.strokeWidth) : st.strokeWidth}
          onChange={(v) => c.onShape({ strokeWidth: v })}
          suffix="px"
        />,
        <StrokeSelect
          key="stroke-type"
          label={zh.options.shapeStrokeType}
          value={st.strokeType}
          options={[zh.options.strokeSolid, zh.options.strokeDashed, zh.options.strokeDotted]}
          onChange={(v) => c.onShape({ strokeType: v })}
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{note}</p>
          <StrokeSelect
            label={zh.options.shapeStrokeAlign}
            value={st.strokeAlign}
            options={[
              zh.options.strokeAlignCenter,
              zh.options.strokeAlignInside,
              zh.options.strokeAlignOutside,
            ]}
            onChange={(v) => c.onShape({ strokeAlign: v })}
          />
          <StrokeSelect
            label={zh.options.shapeLineCap}
            value={st.lineCap}
            options={[zh.options.capButt, zh.options.capRound, zh.options.capSquare]}
            onChange={(v) => c.onShape({ lineCap: v })}
          />
          <StrokeSelect
            label={zh.options.shapeLineJoin}
            value={st.lineJoin}
            options={[zh.options.joinMiter, zh.options.joinRound, zh.options.joinBevel]}
            onChange={(v) => c.onShape({ lineJoin: v })}
          />
          {(st.strokeType === 1 || st.strokeType === 2) && (
            <div className="opt-extra-row">
              <NumericField
                label={zh.options.shapeDash}
                value={st.dashLength}
                min={1}
                max={200}
                step={1}
                dec={0}
                onChange={(v) => c.onShape({ dashLength: v })}
              />
              <NumericField
                label={zh.options.shapeGap}
                value={st.gapLength}
                min={1}
                max={200}
                step={1}
                dec={0}
                onChange={(v) => c.onShape({ gapLength: v })}
              />
            </div>
          )}
          {tool === "shapeStar" && (
            <>
              <NumericField
                label={zh.options.starPoints}
                value={clampStarPoints(st.starPoints)}
                min={3}
                max={20}
                step={1}
                dec={0}
                onChange={(v) => c.onShape({ starPoints: clampStarPoints(v) })}
              />
              <Slider
                label={zh.options.starInner}
                min={5}
                max={95}
                value={Math.round(clampStarInner(st.starInner) * 100)}
                onChange={(v) => c.onShape({ starInner: clampStarInner(v / 100) })}
                suffix="%"
              />
              <p className="opt-note">{zh.options.starPointsHint}</p>
            </>
          )}
          <p className="opt-note">{zh.options.shapeHint}</p>
          <div className="opt-extra-row">
            {tool === "frame" ? (
              <ColorField
                label={zh.options.stroke}
                hex={c.fg}
                onChange={c.onFg}
                hint={zh.options.shapeStrokeHint}
              />
            ) : (
              <>
                <ColorField
                  label={zh.options.fill}
                  hex={c.fg}
                  onChange={c.onFg}
                  hint={zh.options.shapeFillHint}
                  footer={
                    <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
                      {zh.options.swap}
                    </button>
                  }
                />
                <ColorField
                  label={zh.options.stroke}
                  hex={c.bg}
                  onChange={c.onBg}
                  hint={zh.options.shapeStrokeHint}
                  footer={
                    <button type="button" className="btn-ghost btn-xs" onClick={c.onResetColors}>
                      {zh.options.colorsDefault}
                    </button>
                  }
                />
              </>
            )}
          </div>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => c.onShape(DEFAULT_SHAPE)}
          >
            {zh.options.reset}
          </button>
        </>
      ),
    };
  }

  // 选区四件（矩形 / 椭圆 / 套索 / 魔棒）：模式永远在最前，后面跟该工具自己的参数
  if (isSelectionTool(tool)) {
    const wand = tool === "wand";
    const main: ReactNode[] = [
      <ModeGroup key="mode" value={c.selectionMode} onChange={c.onSelectionMode} />,
    ];
    if (wand) {
      main.push(
        <Slider
          key="tol"
          label={zh.options.tolerance}
          min={0}
          max={100}
          value={c.tolerance}
          onChange={c.onTolerance}
        />,
        <Check
          key="contig"
          label={zh.options.contiguous}
          on={c.contiguous}
          onChange={c.onContiguous}
          hint={zh.options.wandHint}
        />,
        c.sampleAllLayers !== undefined && c.onSampleAllLayers && (
          <Check
            key="sampleall"
            label={zh.options.sampleAllLayers}
            on={c.sampleAllLayers}
            onChange={c.onSampleAllLayers}
            hint={zh.options.sampleAllLayersHint}
          />
        ),
      );
    } else if (tool === "quickSelect" && c.onQuickSelectSize) {
      main.push(
        <NumericField
          key="qsize"
          label="大小"
          value={c.quickSelectSize ?? 30}
          min={1}
          max={500}
          step={1}
          dec={0}
          onChange={c.onQuickSelectSize}
          unit="px"
        />,
        <Slider
          key="feather"
          label={zh.options.feather}
          min={0}
          max={100}
          value={c.feather}
          onChange={c.onFeather}
          suffix="px"
        />,
      );
    } else if (tool === "magneticLasso" && c.onMagneticWidth && c.onMagneticContrast) {
      main.push(
        <NumericField
          key="mwidth"
          label="宽度"
          value={c.magneticWidth ?? 10}
          min={1}
          max={40}
          step={1}
          dec={0}
          onChange={c.onMagneticWidth}
          unit="px"
        />,
        <NumericField
          key="mcontrast"
          label="对比度"
          value={c.magneticContrast ?? 10}
          min={0}
          max={100}
          step={1}
          dec={0}
          onChange={c.onMagneticContrast}
          unit="%"
        />,
        <Slider
          key="feather"
          label={zh.options.feather}
          min={0}
          max={100}
          value={c.feather}
          onChange={c.onFeather}
          suffix="px"
        />,
      );
    } else {
      main.push(
        <Slider
          key="feather"
          label={zh.options.feather}
          min={0}
          max={100}
          value={c.feather}
          onChange={c.onFeather}
          suffix="px"
        />,
      );
    }
    return {
      main,
      extra: (
        <>
          <p className="opt-note">
            {wand ? zh.options.wandHint : tool === "polyLasso" ? zh.options.polyLassoHint : zh.options.selectionHint}
          </p>
          {!wand && <p className="opt-note">{zh.options.featherHint}</p>}
          <p className="opt-note">{zh.options.marqueeSampleAll}</p>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => (wand ? c.onTolerance(32) : c.onFeather(0))}
          >
            {zh.options.reset}
          </button>
        </>
      ),
    };
  }

  // 魔术橡皮擦：与魔棒同一套容差 / 连续参数，只是「选中」变成「擦成透明」
  if (tool === "magicEraser") {
    return {
      main: [
        <Slider
          key="tol"
          label={zh.options.tolerance}
          min={0}
          max={100}
          value={c.tolerance}
          onChange={c.onTolerance}
        />,
        <Check
          key="contig"
          label={zh.options.contiguous}
          on={c.contiguous}
          onChange={c.onContiguous}
          hint={zh.options.wandHint}
        />,
        c.sampleAllLayers !== undefined && c.onSampleAllLayers && (
          <Check
            key="sampleall"
            label={zh.options.sampleAllLayers}
            on={c.sampleAllLayers}
            onChange={c.onSampleAllLayers}
            hint={zh.options.sampleAllLayersHint}
          />
        ),
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.magicEraserHint}</p>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => c.onTolerance(32)}
          >
            {zh.options.reset}
          </button>
        </>
      ),
    };
  }

  if (isTextTool(tool)) {
    return {
      main: [
        <SegGroup<TextFamilyId>
          key="family"
          label={zh.options.font}
          value={c.text.family}
          options={TEXT_FAMILIES.map((f) => ({
            value: f.id,
            label: f.label,
            hint: f.stack,
          }))}
          onChange={(family) => c.onText({ family })}
        />,
        <Slider
          key="size"
          label={zh.options.fontSize}
          min={8}
          max={400}
          value={Math.round(c.text.size)}
          suffix="px"
          onChange={(size) => c.onText({ size })}
        />,
        <Slider
          key="tracking"
          label={zh.options.letterSpacing}
          min={-20}
          max={100}
          value={Math.round(c.text.letterSpacing)}
          suffix="px"
          onChange={(letterSpacing) => c.onText({ letterSpacing })}
        />,
        <SegGroup<TextAlign>
          key="align"
          label={zh.options.textAlign}
          value={c.text.align}
          options={[
            { value: "left", label: zh.options.alignLeft },
            { value: "center", label: zh.options.alignCenter },
            { value: "right", label: zh.options.alignRight },
          ]}
          onChange={(align) => c.onText({ align })}
        />,
      ],
      extra: (
        <>
          <Slider
            label={zh.options.lineHeight}
            min={80}
            max={260}
            value={Math.round(c.text.lineHeight * 100)}
            suffix="%"
            onChange={(v) => c.onText({ lineHeight: v / 100 })}
          />
          <Check
            label={zh.options.textBold}
            on={c.text.bold}
            onChange={(bold) => c.onText({ bold })}
          />
          <Check
            label={zh.options.textItalic}
            on={c.text.italic}
            onChange={(italic) => c.onText({ italic })}
          />
          <SegGroup<WarpStyle>
            label={zh.options.textWarp}
            value={c.text.warp}
            options={WARP_STYLES.map((w) => ({ value: w.id, label: w.label }))}
            onChange={(warp) => c.onText({ warp })}
          />
          {c.text.warp !== "none" && (
            <Slider
              label={zh.options.textWarpAmount}
              min={-100}
              max={100}
              value={Math.round(c.text.warpAmount)}
              suffix="%"
              onChange={(v) => c.onText({ warpAmount: v })}
            />
          )}
          <p className="opt-note">{zh.options.textHint}</p>
        </>
      ),
    };
  }

  if (tool === "crop") {
    return {
      main: [<CropRatioOptions key="ratio" />],
      extra: (
        <>
          <p className="opt-note">{zh.options.cropHint}</p>
          <p className="opt-note">{zh.options.cropNoSelection}</p>
        </>
      ),
    };
  }

  if (tool === "bucket") {
    return {
      main: [
        <Slider
          key="tol"
          label={zh.options.tolerance}
          min={0}
          max={100}
          value={c.tolerance}
          onChange={c.onTolerance}
        />,
        <Check
          key="contiguous"
          label={zh.options.contiguous}
          hint={zh.options.contiguousHint}
          on={c.contiguous}
          onChange={c.onContiguous}
        />,
        <ColorField
          key="fg"
          label={zh.options.color}
          hex={c.fg}
          onChange={c.onFg}
          hint={zh.options.bucketColorHint}
          footer={
            <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
              {zh.options.swap}
            </button>
          }
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.bucketHint}</p>
          <div className="opt-extra-row">
            <ColorPair c={c} />
          </div>
          <button type="button" className="btn-ghost btn-xs" onClick={c.onResetColors}>
            {zh.options.colorsDefault}
          </button>
        </>
      ),
    };
  }

  if (tool === "gradient") {
    return {
      // 顶栏已是「真控件」：类型可切、两个色块点开就能改色或直接取色器取色
      main: [
        <SegGroup<GradientStyle>
          key="type"
          label={zh.options.gradientType}
          value={c.gradientStyle}
          options={GRADIENT_OPTIONS}
          onChange={c.onGradientStyle}
        />,
        <ColorField
          key="a"
          label={zh.tools.fg}
          hex={c.fg}
          onChange={c.onFg}
          hint={zh.options.gradientStartHint}
          footer={
            <button type="button" className="btn-ghost btn-xs" onClick={c.onSwap}>
              {zh.options.swap}
            </button>
          }
        />,
        <ColorField
          key="b"
          label={zh.tools.bgColor}
          hex={c.bg}
          onChange={c.onBg}
          hint={zh.options.gradientEndHint}
          footer={
            <button type="button" className="btn-ghost btn-xs" onClick={c.onResetColors}>
              {zh.options.colorsDefault}
            </button>
          }
        />,
      ],
      extra: (
        <>
          <p className="opt-note">{zh.options.gradientHint}</p>
          <p className="opt-note">{zh.options.gradientTypeHint}</p>
          <div className="opt-extra-row">
            <ColorPair c={c} />
          </div>
          <Check
            label={zh.options.gradientReverse}
            on={c.gradientReverse}
            onChange={c.onGradientReverse}
            hint={zh.options.gradientReverseHint}
          />
          <Check
            label={zh.options.gradientDither}
            on={c.gradientDither}
            onChange={c.onGradientDither}
          />
          <div className="opt-extra-row">
            <span className="opt">
              <span className="opt-label">{zh.options.gradientBlend}</span>
              <select
                className="opt-select"
                value={c.gradientBlend}
                onChange={(e) => c.onGradientBlend(e.target.value)}
              >
                {BLEND_MODES.map((b) => (
                  <option key={b.id} value={b.id}>{b.label}</option>
                ))}
              </select>
            </span>
            <span className="opt">
              <span className="opt-label">{zh.options.gradientOpacity}</span>
              <input
                className="opt-num"
                type="number"
                min={0}
                max={100}
                value={Math.round(c.gradientOpacity * 100)}
                onChange={(e) => c.onGradientOpacity(Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100)}
              />
            </span>
          </div>
          <div className="opt-extra-row">
            <SegGroup<GradientStyle>
              label={zh.options.gradientType}
              value={c.gradientStyle}
              options={GRADIENT_OPTIONS}
              onChange={c.onGradientStyle}
            />
          </div>
          <button type="button" className="btn-ghost btn-xs" onClick={c.onResetColors}>
            {zh.options.colorsDefault}
          </button>
        </>
      ),
    };
  }

  if (tool === "move") {
    /**
     * 对齐 / 分布：PS 把这一排放在移动工具选项栏里，选中多层时最顺手。
     * 图标是自绘的「一条基准线 + 两个块」，看形状就知道往哪边靠，
     * 不用读文字（选项栏宽度本来就紧张）。
     */
    const glyph: Record<string, ReactNode> = {
      left: (
        <>
          <path d="M2.5 2v12" />
          <rect x="3.6" y="3.6" width="7" height="3.2" />
          <rect x="3.6" y="9.2" width="10" height="3.2" />
        </>
      ),
      horizontalCenters: (
        <>
          <path d="M8 1.6v12.8" />
          <rect x="4.2" y="3.6" width="7.6" height="3.2" />
          <rect x="2.4" y="9.2" width="11.2" height="3.2" />
        </>
      ),
      right: (
        <>
          <path d="M13.5 2v12" />
          <rect x="5.4" y="3.6" width="7" height="3.2" />
          <rect x="2.4" y="9.2" width="10" height="3.2" />
        </>
      ),
      top: (
        <>
          <path d="M2 2.5h12" />
          <rect x="3.6" y="3.6" width="3.2" height="7" />
          <rect x="9.2" y="3.6" width="3.2" height="10" />
        </>
      ),
      verticalCenters: (
        <>
          <path d="M1.6 8h12.8" />
          <rect x="3.6" y="4.2" width="3.2" height="7.6" />
          <rect x="9.2" y="2.4" width="3.2" height="11.2" />
        </>
      ),
      bottom: (
        <>
          <path d="M2 13.5h12" />
          <rect x="3.6" y="5.4" width="3.2" height="7" />
          <rect x="9.2" y="2.4" width="3.2" height="10" />
        </>
      ),
      horizontally: (
        <>
          <rect x="1.8" y="4" width="3" height="8" />
          <rect x="6.5" y="4" width="3" height="8" />
          <rect x="11.2" y="4" width="3" height="8" />
        </>
      ),
      vertically: (
        <>
          <rect x="4" y="1.8" width="8" height="3" />
          <rect x="4" y="6.5" width="8" height="3" />
          <rect x="4" y="11.2" width="8" height="3" />
        </>
      ),
    };
    const btn = (
      key: string,
      title: string,
      onClick: (() => void) | undefined,
      disabled = false,
    ) => (
      <button
        key={key}
        type="button"
        className="opt-ico-btn"
        title={title}
        aria-label={title}
        disabled={disabled || !onClick}
        onClick={onClick}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        >
          {glyph[key]}
        </svg>
      </button>
    );
    return {
      main: [
        <Check
          key="auto"
          label={zh.options.autoSelectLayer}
          on={c.autoSelectLayer ?? true}
          onChange={(v) => c.onAutoSelectLayer?.(v)}
          hint={zh.options.autoSelectLayerHint}
        />,
        <span key="align" className="opt-divider" />,
        btn("top", "顶对齐", c.onAlignLayer && (() => c.onAlignLayer?.("top"))),
        btn(
          "verticalCenters",
          "垂直居中对齐",
          c.onAlignLayer && (() => c.onAlignLayer?.("verticalCenters")),
        ),
        btn("bottom", "底对齐", c.onAlignLayer && (() => c.onAlignLayer?.("bottom"))),
        btn("left", "左对齐", c.onAlignLayer && (() => c.onAlignLayer?.("left"))),
        btn(
          "horizontalCenters",
          "水平居中对齐",
          c.onAlignLayer && (() => c.onAlignLayer?.("horizontalCenters")),
        ),
        btn("right", "右对齐", c.onAlignLayer && (() => c.onAlignLayer?.("right"))),
        <span key="dist" className="opt-divider" />,
        btn(
          "horizontally",
          "水平分布（需三层以上）",
          c.onDistributeLayers && (() => c.onDistributeLayers?.("horizontally")),
        ),
        btn(
          "vertically",
          "垂直分布（需三层以上）",
          c.onDistributeLayers && (() => c.onDistributeLayers?.("vertically")),
        ),
      ],
      extra: <p className="opt-note">{zh.options.autoSelectLayerHint}</p>,
    };
  }
  // 旋转视图：角度直接可控、可一键复位；和 Alt+Shift+滚轮、双指扭转同源
  if (tool === "rotateView") {
    return {
      main: [
        <NumericField
          key="view-rot"
          label="角度"
          value={c.viewRotation ?? 0}
          min={-180}
          max={180}
          unit="°"
          onChange={(v) => c.onViewRotation?.(v)}
        />,
        <button
          key="view-rot-reset"
          type="button"
          className="btn-ghost btn-xs"
          onClick={c.onViewReset}
        >
          复位
        </button>,
      ],
      extra: <p className="opt-note">在画布上拖动可旋转视图；只转视角，不改像素。</p>,
    };
  }
  if (tool === "hand") return { main: [], extra: <p className="opt-note">{zh.options.handHint}</p> };
  /**
   * 缩放工具：PS 选项条上就是几个视图按钮（放大 / 缩小 / 100% / 适合屏幕）。
   * 以前这里只有一句说明，等于把最常用的四个动作藏在右上角的缩放条里。
   */
  if (tool === "zoom") {
    return {
      main: [
        <button
          key="zin"
          type="button"
          className="btn-ghost btn-xs"
          title={zh.menu.zoomIn}
          onClick={c.onZoomIn}
        >
          {zh.menu.zoomIn}
        </button>,
        <button
          key="zout"
          type="button"
          className="btn-ghost btn-xs"
          title={zh.menu.zoomOut}
          onClick={c.onZoomOut}
        >
          {zh.menu.zoomOut}
        </button>,
        <button
          key="z100"
          type="button"
          className="btn-ghost btn-xs"
          title={zh.menu.actualSize}
          onClick={c.onZoomActual}
        >
          100%
        </button>,
        <button
          key="zfit"
          type="button"
          className="btn-ghost btn-xs"
          title={zh.menu.resetView}
          onClick={c.onZoomFit}
        >
          {zh.menu.resetView}
        </button>,
      ],
      extra: <p className="opt-note">{zh.options.zoomHint}</p>,
    };
  }
  /**
   * 标尺工具：轴限制 + 使用测量比例 + 实时读数 + 清除。
   * 读数在选项条上再显一遍，是因为测量线在画布上常常拖到边缘、标签被裁掉。
   */
  if (tool === "ruler") {
    return {
      main: [
        <SegGroup<"free" | "x" | "y">
          key="axis"
          label={zh.options.axis}
          value={c.measureAxis ?? "free"}
          options={[
            { value: "free", label: zh.options.axisFree },
            { value: "x", label: "X" },
            { value: "y", label: "Y" },
          ]}
          onChange={(v) => c.onMeasureAxis?.(v)}
        />,
        <button
          key="scale"
          type="button"
          className="btn-ghost btn-xs"
          onClick={c.onMeasureScaleOpen}
        >
          {zh.options.measureScaleBtn}
        </button>,
        <span key="read" className="opt">
          <span className="opt-label">{c.measureReadout || "—"}</span>
        </span>,
      ],
      extra: (
        <>
          <p className="opt-note">{c.measureScaleNote}</p>
          <button type="button" className="btn-ghost btn-xs" onClick={c.onMeasureClear}>
            {zh.options.toolClear}
          </button>
        </>
      ),
    };
  }
  /** 计数工具：标记颜色 / 大小 / 当前总数 / 清除（PS 的「计数组」按项目另开，这里先给单组）。 */
  if (tool === "count") {
    return {
      main: [
        <ColorField
          key="cc"
          label={zh.options.countColor}
          hex={c.countColor ?? "#ffd166"}
          onChange={(v) => c.onCountColor?.(v)}
        />,
        <Slider
          key="cs"
          label={zh.options.countSize}
          min={6}
          max={32}
          value={c.countSize ?? 9}
          onChange={(v) => c.onCountSize?.(v)}
          suffix="px"
        />,
        <span key="n" className="opt">
          <span className="opt-label">
            {zh.tools.count} {c.countTotal ?? 0}
          </span>
        </span>,
      ],
      extra: (
        <>
          <p className="opt-note">{c.countHint}</p>
          <button type="button" className="btn-ghost btn-xs" onClick={c.onCountClear}>
            {zh.options.toolClear}
          </button>
        </>
      ),
    };
  }
  if (tool === "slice" || tool === "sliceSelect") {
    return {
      main: [
        <Check
          key="slice-lock"
          label="锁定切片"
          on={c.slicesLocked ?? false}
          onChange={(v) => c.onSlicesLocked?.(v)}
        />,
      ],
      extra: null,
    };
  }
  if (tool === "eyedropper")
    return {
      main: [<EyedropperOptions key="sample" />],
      extra: <p className="opt-note">{zh.tools.eyedropperHint}</p>,
    };

  return { main: [], extra: <p className="opt-note">{zh.options.none}</p> };
}

/** 修饰工具的说明文案（主提示 + 可选补充）。 */
const RETOUCH_NOTE: Record<RetouchMode, { hint: string; extra?: string }> = {
  clone: { hint: zh.options.cloneHint, extra: zh.options.cloneHintExtra },
  heal: { hint: zh.options.healHint, extra: zh.options.healHintExtra },
  historyBrush: { hint: zh.options.historyBrushHint, extra: zh.options.historyBrushHintExtra },
  blur: { hint: zh.options.blurHint, extra: zh.options.blurHintExtra },
  sharpen: { hint: zh.options.sharpenHint, extra: zh.options.sharpenHintExtra },
  dodge: { hint: zh.options.dodgeHint, extra: zh.options.dodgeBurnHintExtra },
  burn: { hint: zh.options.burnHint, extra: zh.options.dodgeBurnHintExtra },
  sponge: { hint: zh.options.spongeHint, extra: zh.options.spongeHintExtra },
};

const SPONGE_OPTIONS: SegOption<SpongeMode>[] = [
  { value: "desaturate", label: zh.options.desaturate },
  { value: "saturate", label: zh.options.saturate },
];

const RANGE_OPTIONS: SegOption<ToneRange>[] = [
  { value: "shadows", label: zh.options.shadows },
  { value: "midtones", label: zh.options.midtones },
  { value: "highlights", label: zh.options.highlights },
];

/* ---------------- 「⋯ 更多」 ---------------- */

function MoreMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      // 颜色浮层 portal 到 body 上，仍属于「更多」面板的一部分，点它不算点外面
      if (t?.closest(".color-pop")) return;
      if (!rootRef.current?.contains(t as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector(".color-pop")) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="optbar-more-wrap" ref={rootRef}>
      <button
        type="button"
        className="btn-ghost btn-sm optbar-more"
        aria-expanded={open}
        title={zh.options.moreHint}
        onClick={() => setOpen((v) => !v)}
      >
        ⋯ {zh.options.more}
      </button>
      {open && (
        <div className="optbar-pop" role="dialog" aria-label={zh.options.more}>
          {children}
        </div>
      )}
    </div>
  );
}

