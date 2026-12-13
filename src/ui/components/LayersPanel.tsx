/**
 * 右侧单列面板（立项规划书 §7.1 的第 ③ 条）。
 *
 * 只保留一列标签页：图层 / 通道 / 路径 / 历史。已接入的是「图层」「通道」
 * 与「历史」，路径仍以禁用态呈现并说明去向，不做假面板 —— 其余功能一律
 * 改成按需呼出的浮层（颜色在工具轨底部、命令在 Ctrl+K）。
 *
 * 通道页与其它页的性质不同：它**只看不改** —— 缩略图与「载入选区」都从
 * 合成结果现算，通道的显示开关属于视图状态，一个像素都不动（详见
 * core/channels）。图层页则相反，所有改动都走 core/layerOps 的纯函数，
 * 面板自己不碰像素。
 */
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  useMemo,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { zh } from "../../i18n";
import { activeLayer, type StrataDoc } from "../../core/document";
import { capturePointer } from "../pointer";
import {
  ADJUST_DEFS,
  BLEND_MODES,
  DEFAULT_STOPS,
  STROKE_POSITIONS,
  STYLE_DEFS,
  adjustDef,
  adjustFamily,
  curveOf,
  setCurveOf,
  newAdjustState,
  newBlendIf,
  newLayerStyle,
  initiallyCollapsedGroupIds,
  styleDef,
  type AdjustFamily,
  type AdjustId,
  type AdjustParam,
  type AdjustState,
  type BlendId,
  type CurveChannel,
  type GradientStop,
  type LayerStyle,
  type StrataLayer,
  type StyleId,
} from "../../core/layer";
import { hexToRgb01, monotoneAt, rgb01ToHex, type CurvePoint } from "../../engine/filters";
import { filterDef } from "../../engine/filters/defs";
import { curveFromPick, type CurvePickKind } from "../../core/curvePicker";
import {
  curveFromPencil, gridLines, setPointFrom255, to255, type CurveGrid,
} from "../../core/curveTools";
import { GRADIENT_PRESETS, cloneStops } from "../../core/gradientMap";
import {
  addAdjustLayer,
  addLayer,
  addLayerStyle,
  addMask,
  canShiftLayer,
  duplicateLayer,
  groupLayers,
  invertMask,
  layerToSelection,
  mergeDown,
  moveLayer,
  removeLayer,
  removeMask,
  removeLayerStyle,
  setAdjust,
  setBlend,
  setBlendIf,
  setFillOpacity,
  setOpacity,
  setSelection,
  toggleClip,
  toggleLayerStyle,
  toggleMaskActive,
  ungroupLayers,
  updateLayer,
  updateLayerStyle,
} from "../../core/layerOps";
import { composeDoc } from "../../engine/compositor";
import { cloneSurface, createSurface } from "../../engine/surface";
import { rasterizeVectorMask, traceVectorPath } from "../../engine/vectorMask";
import {
  CHANNEL_ORDER,
  DEFAULT_CHANNEL_VIS,
  channelThumb,
  channelToSelection,
  isChannelViewDefault,
  toggleChannelVis,
  alphaChannelThumb,
  type AlphaChannel,
  type ChannelId,
  type ChannelVis,
} from "../../core/channels";
import {
  alphaChannelsOf,
  createBlankChannel,
  deleteChannel,
  duplicateChannel,
  loadChannelAsSelection,
  saveChannelAsAlpha,
} from "../../core/channelOps";
import { combineSelection, type SelectionMode } from "../../core/selection";
import {
  isVideoLayer,
  sampleFrameIndices,
  setFrameIndex,
} from "../../core/videoLayer";
import ColorChip from "./ColorChip";
import RangeInput from "./RangeInput";
import NumericField from "./NumericField";
import MiniHistogram from "./MiniHistogram";
import LevelsEditor, { type CanvasPickRequest } from "./LevelsEditor";
import BlendIfBar from "./BlendIfBar";
import { channelEnabled, normalizeChannelMask } from "../../core/channelMask";
import Popover from "./Popover";
import PatternPresetPicker from "./PatternPresetPicker";
import VariationsEditor from "./VariationsEditor";
import SelectiveColorEditor from "./SelectiveColorEditor";
import BlackWhiteEditor from "./BlackWhiteEditor";
import ChannelMixerEditor from "./ChannelMixerEditor";
import PhotoFilterEditor from "./PhotoFilterEditor";
import MatchColorEditor from "./MatchColorEditor";
import { useFrameVersion } from "../panelTick";
import { buildPath } from "../../engine/paths";
import type { PathBoolOp } from "../../engine/paths";
import type { VectorMask } from "../../core/vectorMask";
import "./LayersPanel.css";

interface Props {
  doc: StrataDoc;
  /** 会写进历史栈的改动 */
  onChange: (next: StrataDoc, label: string) => void;
  /** 不写历史的即时预览（拖动滑杆） */
  onPreview: (next: StrataDoc) => void;
  /**
   * 切换活动层：必须真正写回文档状态，不能走画布预览 ref。
   * 否则新建文字层之后点背景层只会改预览，activeLayerId 永远切不回来。
   */
  onSelectLayer: (layerId: string) => void;
  /** Ctrl / Shift 多选：真正写回 selectedLayerIds，供移动、对齐等一起处理 */
  onSelectLayers?: (ids: string[], activeId: string) => void;
  /** 当前是否在编辑蒙版（画笔落在蒙版上） */
  maskEdit: boolean;
  onMaskEdit: (on: boolean) => void;
  /** 通道页：各原色通道是否参与合成（纯视图，不入历史） */
  channelVis: ChannelVis;
  /** 通道页：当前正在查看的通道 */
  activeChannel: ChannelId;
  /** 通道页：改视图 —— 只影响屏幕，不写历史 */
  onChannel: (vis: ChannelVis, active: ChannelId) => void;
  /** 通道页：打开「存储选区」对话框 */
  onSaveSelection: () => void;
  /** 通道页：打开「载入选区」对话框 */
  onLoadSelection: () => void;
  /** 通道页：打开「通道运算」对话框 */
  onChannelCalc: () => void;
  /** 正在灰度查看的 Alpha 通道 id（null = 没在看） */
  viewAlpha: string | null;
  /** 切换 / 关闭 Alpha 通道灰度查看 */
  onViewAlpha: (id: string | null) => void;
  /** 图层行右键（菜单浮层在 EditorShell 统一渲染） */
  onLayerContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  /** 蒙版缩略图右键 */
  onMaskContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  /** 双击图层行 → 智能对象开「编辑源内容」，其余开图层样式（PS 习惯） */
  onOpenLayerStyle?: (layerId: string) => void;
  /** 外部受控的页签（「窗口 > 通道」等菜单真切页签用）；不给就用内部 state */
  tab?: TabId;
  onTabChange?: (id: TabId) => void;
  /** 路径页：当前选中的路径 id（"__work" = 工作路径） */
  activePathId?: string | null;
  onActivePath?: (id: string | null) => void;
  /** 路径页：填充 / 描边落到活动层 */
  onPathFill?: (vm: VectorMask, name: string) => void;
  onPathStroke?: (vm: VectorMask, name: string) => void;
  /** 路径页：按路径建立矢量蒙版 */
  onPathMakeMask?: (vm: VectorMask, name: string) => void;
  /** 路径页：载入选区 */
  onPathLoadSelection?: (vm: VectorMask, e: React.MouseEvent) => void;
  /** 路径页：把工作路径存成一条具名路径 */
  onPathSaveWork?: () => void;
  /** 路径页：从当前选区生成路径 */
  onPathFromSelection?: () => void;
  /** 路径页：多选集合（布尔运算用） */
  pathSel?: string[];
  onPathSel?: (ids: string[]) => void;
  onPathBool?: (op: PathBoolOp) => void;
  /** 路径页：上下移动顺序 */
  onPathMove?: (id: string, dir: -1 | 1) => void;
  /** 智能滤镜行操作（眼睛/复制/删除/混合选项），index 是栈内下标 */
  onSmartFilterOp?: (
    op: "toggle" | "dup" | "del" | "blend",
    index: number,
    opts?: { blend?: import("../../core/layer").BlendId; opacity?: number },
  ) => void;
}

type TabId = "layers" | "channels" | "paths";

/**
 * 图层 / 蒙版缩略图的选区组合语义（PS 同款）：
 * 必须先按住 Ctrl / Cmd 才是「载入选区」；再叠 Shift 加选、Alt 减选、
 * Shift+Alt 交叠。普通点击仍然只是选中图层，不偷偷改选区。
 */
function thumbnailSelectionMode(e: React.MouseEvent): SelectionMode | null {
  if (!(e.ctrlKey || e.metaKey)) return null;
  if (e.shiftKey && e.altKey) return "intersect";
  if (e.shiftKey) return "add";
  if (e.altKey) return "subtract";
  return "new";
}

export default function LayersPanel({
  doc,
  onChange,
  onPreview,
  onSelectLayer,
  onSelectLayers,
  maskEdit,
  onMaskEdit,
  channelVis,
  activeChannel,
  onChannel,
  onSaveSelection,
  onLoadSelection,
  onChannelCalc,
  viewAlpha,
  onViewAlpha,
  onLayerContextMenu,
  onMaskContextMenu,
  onOpenLayerStyle,
  onSmartFilterOp,
  tab: tabProp,
  onTabChange,
  activePathId,
  onActivePath,
  onPathFill,
  onPathStroke,
  onPathMakeMask,
  onPathLoadSelection,
  onPathSaveWork,
  onPathFromSelection,
  pathSel,
  onPathSel,
  onPathBool,
  onPathMove,
}: Props) {
  const [localTab, setLocalTab] = useState<TabId>("layers");
  const tab = tabProp ?? localTab;
  const setTab = (id: TabId) => {
    setLocalTab(id);
    onTabChange?.(id);
  };
  const cur = activeLayer(doc);

  return (
    <aside className="panel dock-panel" aria-label={zh.panel.layers}>
      <div className="panel-tabs" role="tablist">
        <TabButton id="layers" tab={tab} onPick={setTab} label={zh.panel.layers} />
        <TabButton
          id="channels"
          tab={tab}
          onPick={setTab}
          label={zh.panel.channels}
          hint={zh.panel.channelHint}
        />
        <TabButton
          id="paths"
          tab={tab}
          onPick={setTab}
          label={zh.panel.paths}
          hint={zh.panel.pathHint}
        />
      </div>

      {tab === "layers" && cur && (
        <LayerTab
          doc={doc}
          cur={cur}
          onChange={onChange}
          onPreview={onPreview}
          onSelectLayer={onSelectLayer}
          onSelectLayers={onSelectLayers}
          maskEdit={maskEdit}
          onMaskEdit={onMaskEdit}
          onLayerContextMenu={onLayerContextMenu}
          onMaskContextMenu={onMaskContextMenu}
          onOpenLayerStyle={onOpenLayerStyle}
          onSmartFilterOp={onSmartFilterOp}
        />
      )}

      {tab === "channels" && (
        <ChannelTab
          doc={doc}
          vis={channelVis}
          active={activeChannel}
          onChannel={onChannel}
          onChange={onChange}
          onSaveSelection={onSaveSelection}
          onLoadSelection={onLoadSelection}
          onChannelCalc={onChannelCalc}
          viewAlpha={viewAlpha}
          onViewAlpha={onViewAlpha}
        />
      )}

      {tab === "paths" && onActivePath && (
        <PathTab
          doc={doc}
          activePathId={activePathId ?? null}
          onActivePath={onActivePath}
          onChange={onChange}
          onFill={(vm, name) => onPathFill?.(vm, name)}
          onStroke={(vm, name) => onPathStroke?.(vm, name)}
          onMakeMask={(vm, name) => onPathMakeMask?.(vm, name)}
          onLoadSel={(vm, e) => onPathLoadSelection?.(vm, e)}
          onSaveWork={() => onPathSaveWork?.()}
          onFromSelection={() => onPathFromSelection?.()}
          pathSel={pathSel ?? []}
          onPathSel={(ids) => onPathSel?.(ids)}
          onPathBool={(op) => onPathBool?.(op)}
          onPathMove={(id, dir) => onPathMove?.(id, dir)}
          workPath={doc.workPathVector}
        />
      )}
    </aside>
  );
}

/* ---------------- 通道页 ---------------- */

/** 通道名的中文文案；复合通道排在最上，与 PS 一致。 */
function channelName(id: ChannelId): string {
  switch (id) {
    case "red":
      return zh.panel.channelRed;
    case "green":
      return zh.panel.channelGreen;
    case "blue":
      return zh.panel.channelBlue;
    case "alpha":
      return zh.panel.channelAlpha;
    default:
      return zh.panel.channelRgb;
  }
}

/**
 * 通道面板。
 *
 * 五行顺序与 PS 一致：RGB 复合通道在最上，下面依次红、绿、蓝、透明度。
 * 两种操作各管一摊、互不干扰：
 *  · **点眼睛** —— 该通道是否参与合成。关掉红，画面整体偏青；关掉透明度，
 *    整幅按不透明看。复合通道没有独立开关，点它等于同时开关红绿蓝。
 *  · **点名字** —— 整幅按该通道的灰度单独查看，看清这一原色的浓淡；
 *    再点回 RGB 就回到完整彩色画面。
 *
 * 缩略图与「载入选区」都从合成结果现算 —— 通道是视图不是数据，面板一个像素
 * 都不改。缩略图算的是**原始**合成结果、不含通道视图本身，否则关掉红之后
 * 红通道的缩略图永远全黑，反而看不出里面有什么。
 */
function ChannelTab({
  doc,
  vis,
  active,
  onChannel,
  onChange,
  onSaveSelection,
  onLoadSelection,
  onChannelCalc,
  viewAlpha,
  onViewAlpha,
}: {
  doc: StrataDoc;
  vis: ChannelVis;
  active: ChannelId;
  onChannel: (vis: ChannelVis, active: ChannelId) => void;
  onChange: (next: StrataDoc, label: string) => void;
  /** 打开「存储选区」对话框 */
  onSaveSelection: () => void;
  /** 打开「载入选区」对话框 */
  onLoadSelection: () => void;
  /** 打开「通道运算」对话框 */
  onChannelCalc: () => void;
  /** 正在查看的 Alpha 通道 id（灰色单独查看）；null = 没在看 */
  viewAlpha: string | null;
  /** 切换 / 关闭 Alpha 通道灰度查看 */
  onViewAlpha: (id: string | null) => void;
}) {
  // 合成结果现算一次，五张缩略图与「载入选区」共用同一张。
  const [flat, setFlat] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = createSurface(doc.width, doc.height);
    composeDoc(doc, c);
    setFlat(c);
  }, [doc]);

  const channels = alphaChannelsOf(doc);
  const current = viewAlpha ? channels.find((c) => c.id === viewAlpha) : undefined;

  /** 修饰键 → 选区组合模式（与 PS 通道页同义）：
   *  Ctrl / Cmd    = 加选（add）
   *  Alt           = 减选（subtract）
   *  Ctrl+Alt      = 交叠（intersect）
   *  无修饰键       = 替换（new）
   *  Mac 上用 Cmd 等同 Ctrl，避免「明明按了组合键却只切换了查看」的别扭。 */
  const loadModeOf = (e: React.MouseEvent): SelectionMode =>
    (e.ctrlKey || e.metaKey) && e.altKey
      ? "intersect"
      : e.ctrlKey || e.metaKey
        ? "add"
        : e.altKey
          ? "subtract"
          : "new";

  /** 把某个通道的明暗当作选区载入 —— 与 PS 的「载入通道作为选区」同一口径。
   *  支持修饰键组合：Ctrl 加选 / Alt 减选 / Ctrl+Alt 交叠（之前只有「替换」）。 */
  const loadChannelAsSel = (id: ChannelId, mode: SelectionMode) => {
    if (!flat) return;
    const mask = channelToSelection(flat, id);
    onChange(
      mode === "new"
        ? setSelection(doc, mask)
        : setSelection(doc, combineSelection(doc.selection, mask, mode)),
      zh.panel.channelLoad,
    );
  };

  const loadChannel = (e: React.MouseEvent) => loadChannelAsSel(active, loadModeOf(e));

  const duplicateSelected = () => {
    if (viewAlpha && current) {
      // 复制一个已存在的 Alpha 通道（存储的选区）
      onChange(duplicateChannel(doc, current.id), zh.panel.channelDuplicate);
    } else if (active !== "rgb" && flat) {
      // 复制当前查看的颜色通道（蓝 / 红 / 绿 / 透明度）成可编辑的 Alpha 副本
      // —— PS 通道抠图第一步就是「复制一个对比度高的颜色通道」，之前颜色通道是
      // 只读视图、复制按钮一直灰着，所以抠图卡在这一步。
      onChange(saveChannelAsAlpha(doc, active, flat), zh.panel.channelDuplicate);
    }
  };
  const deleteSelected = () => {
    if (!current) return;
    onChange(deleteChannel(doc, current.id), zh.panel.channelDelete);
    onViewAlpha(null);
  };
  const newBlank = () => onChange(createBlankChannel(doc), zh.panel.channelNew);

  return (
    <Fragment>
      <div className="ly-list">
        <div className="ch-list">
          {CHANNEL_ORDER.map((id) => (
            <ChannelRow
              key={id}
              id={id}
              flat={flat}
              vis={vis}
              active={active}
              onChannel={onChannel}
              onLoad={(e) => loadChannelAsSel(id, loadModeOf(e))}
            />
          ))}
        </div>

        {/* 正在单独查看某个通道时给一句说明，免得以为画面坏了 */}
        {active !== "rgb" && <p className="ch-note">{zh.panel.channelViewing}</p>}

        {/* Alpha 通道（存储的选区）：持久数据，与上面的派生视图分开成段 */}
        {channels.length > 0 && (
          <>
            <div className="ch-divider">{zh.panel.channelAlphaChannels}</div>
            <div className="ch-list">
              {channels.map((c) => (
                <AlphaChannelRow
                  key={c.id}
                  channel={c}
                  viewed={viewAlpha === c.id}
                  onView={(on) => onViewAlpha(on ? c.id : null)}
                  onLoad={(e) =>
                    onChange(loadChannelAsSelection(doc, c.id, loadModeOf(e)), zh.dialog.channelLoadDone)
                  }
                  onDelete={() => {
                    onChange(deleteChannel(doc, c.id), zh.panel.channelDelete);
                    if (viewAlpha === c.id) onViewAlpha(null);
                  }}
                />
              ))}
            </div>
          </>
        )}

        {/* 查看某个 Alpha 通道时也提示一句，免得以为画面黑了 */}
        {viewAlpha && (
          <>
            <p className="ch-note">{zh.panel.channelViewingAlpha}</p>
            <p className="ch-note ch-note-edit">{zh.panel.channelEditingHint}</p>
          </>
        )}
      </div>

      <div className="ly-foot ch-foot">
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!flat || isChannelViewDefault(vis, active)}
          title={zh.panel.channelReset}
          aria-label={zh.panel.channelReset}
          onClick={() => onChannel(DEFAULT_CHANNEL_VIS, "rgb")}
        >
          <IconReset />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!flat}
          title={zh.panel.channelLoadHint}
          aria-label={zh.panel.channelLoadHint}
          onClick={(e) => loadChannel(e)}
        >
          <IconEye />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!flat}
          title="把当前选区存成 Alpha 通道"
          aria-label="把当前选区存成 Alpha 通道"
          onClick={onSaveSelection}
        >
          <IconSave />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={channels.length === 0}
          title="把某个 Alpha 通道载回选区"
          aria-label="把某个 Alpha 通道载回选区"
          onClick={onLoadSelection}
        >
          <IconMarquee />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={channels.length < 2}
          title="两个 Alpha 通道逐像素运算"
          aria-label="通道计算"
          onClick={onChannelCalc}
        >
          <IconCalc />
        </button>
        <span className="ly-foot-gap" />
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!flat || (active === "rgb" && !viewAlpha)}
          title="复制当前查看的通道"
          aria-label="复制通道"
          onClick={duplicateSelected}
        >
          <IconDup />
        </button>
        <button
          type="button"
          className="ch-act is-icon is-danger"
          disabled={!current}
          title="删除当前查看的通道"
          aria-label="删除通道"
          onClick={deleteSelected}
        >
          <IconTrash />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!flat}
          title="新建一张空白通道"
          aria-label="新建通道"
          onClick={newBlank}
        >
          <IconPlus />
        </button>
      </div>
    </Fragment>
  );
}

/* ---------------- 路径页 ---------------- */

/** 路径缩略图：白底 + 轮廓黑线，缩小到 36×36 也认得出形状。 */function PathThumb({ vm, w, h }: { vm: VectorMask; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / Math.max(1, w), c.height / Math.max(1, h));
    ctx.save();
    ctx.scale(k, k);
    ctx.strokeStyle = "#1b1b20";
    ctx.lineWidth = 1.5 / k;
    ctx.lineJoin = "round";
    if (buildPath(ctx, vm)) ctx.stroke();
    ctx.restore();
  }, [vm, w, h]);
  return <canvas ref={ref} width={36} height={36} className="path-thumb" />;
}

/**
 * 路径面板。
 *
 * 与 PS 同一套心智：**路径不占像素**，它是一份可再编辑的轮廓；只有在
 * 「填充 / 描边 / 载入选区 / 建立矢量蒙版」时才落到画布上。
 *
 * 列表顺序与 PS 一致：工作路径（临时，斜体）排最上，已存储的路径在其下。
 * 双击名字重命名、Delete 删除、点空处取消选中 —— 与图层面板的操作习惯对齐，
 * 不另造一套手势。
 */
function PathTab({
  doc,
  activePathId,
  onActivePath,
  onChange,
  onFill,
  onStroke,
  onMakeMask,
  onLoadSel,
  onSaveWork,
  onFromSelection,
  pathSel,
  onPathSel,
  onPathBool,
  onPathMove,
  workPath,
}: {
  doc: StrataDoc;
  activePathId: string | null;
  onActivePath: (id: string | null) => void;
  onChange: (next: StrataDoc, label: string) => void;
  onFill: (vm: VectorMask, name: string) => void;
  onStroke: (vm: VectorMask, name: string) => void;
  /** 按这条路径给活动层建立矢量蒙版（PS 路径面板底部的「蒙版」按钮） */
  onMakeMask: (vm: VectorMask, name: string) => void;
  onLoadSel: (vm: VectorMask, e: React.MouseEvent) => void;
  onSaveWork: () => void;
  onFromSelection: () => void;
  /** 多选集合（Ctrl / ⌘ 点击累加），布尔运算要两条以上 */
  pathSel: string[];
  onPathSel: (ids: string[]) => void;
  onPathBool: (op: PathBoolOp) => void;
  /** 路径顺序：PS 是拖列表重排，这里给上下箭头（鼠标、键盘都能用） */
  onPathMove: (id: string, dir: -1 | 1) => void;
  workPath?: VectorMask;
}) {
  const paths = doc.paths ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const hasWork = !!workPath && workPath.mode === "path" && workPath.points.length >= 2;
  const active = activePathId === "__work" ? (hasWork ? "__work" : null) : activePathId;
  const activeVm =
    active === "__work" ? workPath : paths.find((p) => p.id === active)?.path;
  const activeName =
    active === "__work" ? zh.panel.pathWork : paths.find((p) => p.id === active)?.name ?? "";

  const commitRename = (id: string) => {
    const name = draft.trim();
    setEditing(null);
    if (!name) return;
    onChange(
      { ...doc, paths: paths.map((p) => (p.id === id ? { ...p, name } : p)) },
      zh.panel.pathRename,
    );
  };

  /** 点一行：普通点击 = 只选它；Ctrl / ⌘ 点击 = 叠加进多选（布尔运算用）。 */
  const pick = (id: string, e: { ctrlKey?: boolean; metaKey?: boolean }) => {
    if (e.ctrlKey || e.metaKey) {
      const next = pathSel.includes(id) ? pathSel.filter((x) => x !== id) : [...pathSel, id];
      onPathSel(next);
      onActivePath(next.length > 0 ? next[next.length - 1] : null);
      return;
    }
    onPathSel([id]);
    onActivePath(id);
  };

  const row = (id: string, name: string, vm: VectorMask, italic: boolean) => (
    <div
      key={id}
      className={pathSel.includes(id) || active === id ? "ch-row is-viewed" : "ch-row"}
      onDoubleClick={() => {
        if (id === "__work") return;
        setEditing(id);
        setDraft(name);
      }}
    >
      <button
        type="button"
        className="ch-thumb"
        title={zh.panel.pathHint}
        onClick={(e) => {
          const multi = e.ctrlKey || e.metaKey;
          if (!multi && active === id) {
            onPathSel([]);
            onActivePath(null);
            return;
          }
          pick(id, e);
        }}
      >
        <PathThumb vm={vm} w={doc.width} h={doc.height} />
      </button>
      {editing === id ? (
        <input
          className="path-name-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commitRename(id)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename(id);
            if (e.key === "Escape") setEditing(null);
            e.stopPropagation();
          }}
        />
      ) : (
        <button
          type="button"
          className={italic ? "ch-name path-name is-work" : "ch-name path-name"}
          onClick={(e) => {
            const multi = e.ctrlKey || e.metaKey;
            if (!multi && active === id) {
              onPathSel([]);
              onActivePath(null);
              return;
            }
            pick(id, e);
          }}
        >
          {name}
        </button>
      )}
      <span className="ly-foot-gap" />
      {id !== "__work" && (
        <span className="path-move">
          <button
            type="button"
            className="ch-act is-icon"
            title={zh.panel.pathMoveUp}
            aria-label={zh.panel.pathMoveUp}
            disabled={paths[0]?.id === id}
            onClick={() => onPathMove(id, -1)}
          >
            <IconChevronUp />
          </button>
          <button
            type="button"
            className="ch-act is-icon"
            title={zh.panel.pathMoveDown}
            aria-label={zh.panel.pathMoveDown}
            disabled={paths[paths.length - 1]?.id === id}
            onClick={() => onPathMove(id, 1)}
          >
            <IconChevronDown />
          </button>
        </span>
      )}
      {id !== "__work" && (
        <button
          type="button"
          className="ch-act is-icon is-danger"
          title={zh.panel.pathDelete}
          aria-label={zh.panel.pathDelete}
          onClick={() => {
            onChange(
              { ...doc, paths: paths.filter((p) => p.id !== id) },
              zh.panel.pathDelete,
            );
            if (active === id) onActivePath(null);
          }}
        >
          <IconTrash />
        </button>
      )}
    </div>
  );

  return (
    <Fragment>
      <div className="ly-list">
        <div className="ch-list">
          {hasWork && row("__work", zh.panel.pathWork, workPath!, true)}
          {paths.map((p) => row(p.id, p.name, p.path, false))}
        </div>
        {paths.length === 0 && !hasWork && <p className="ch-note">{zh.panel.pathEmpty}</p>}
        {paths.length > 0 && <p className="ch-note">{zh.panel.pathHint}</p>}
      </div>

      {/* 布尔运算：只在选中两条以上时出现，避免一排永远点不动的按钮 */}
      {pathSel.length >= 2 && (
        <div className="path-bool">
          <span className="path-bool-label">{zh.panel.pathBoolHint}</span>
          <div className="path-bool-row">
            {(
              [
                ["union", zh.panel.pathUnion],
                ["subtract", zh.panel.pathSubtract],
                ["intersect", zh.panel.pathIntersect],
                ["exclude", zh.panel.pathExclude],
              ] as const
            ).map(([op, label]) => (
              <button
                key={op}
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => onPathBool(op)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="ly-foot ch-foot">
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!hasWork}
          title={zh.panel.pathSaveWork}
          aria-label={zh.panel.pathSaveWork}
          onClick={onSaveWork}
        >
          <IconSave />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          title={zh.panel.pathFromSelection}
          aria-label={zh.panel.pathFromSelection}
          onClick={onFromSelection}
        >
          <IconPlus />
        </button>
        <span className="ly-foot-gap" />
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!activeVm}
          title={zh.panel.pathFill}
          aria-label={zh.panel.pathFill}
          onClick={() => activeVm && onFill(activeVm, activeName)}
        >
          <IconFill />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!activeVm}
          title={zh.panel.pathStroke}
          aria-label={zh.panel.pathStroke}
          onClick={() => activeVm && onStroke(activeVm, activeName)}
        >
          <IconStroke />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!activeVm}
          title={zh.panel.pathLoadSel}
          aria-label={zh.panel.pathLoadSel}
          onClick={(e) => activeVm && onLoadSel(activeVm, e)}
        >
          <IconMarquee />
        </button>
        <button
          type="button"
          className="ch-act is-icon"
          disabled={!activeVm}
          title={zh.panel.pathVectorMask}
          aria-label={zh.panel.pathVectorMask}
          onClick={() => activeVm && onMakeMask(activeVm, activeName)}
        >
          <IconVMask />
        </button>
        <button
          type="button"
          className="ch-act is-icon is-danger"
          disabled={!active || !activeVm}
          title={zh.panel.pathDelete}
          aria-label={zh.panel.pathDelete}
          onClick={() => {
            if (!active) return;
            if (active === "__work") {
              onChange({ ...doc, workPathVector: undefined, workPath: undefined }, "清除工作路径");
              onActivePath(null);
              return;
            }
            onChange(
              { ...doc, paths: paths.filter((p) => p.id !== active) },
              zh.panel.pathDelete,
            );
            onActivePath(null);
          }}
        >
          <IconTrash />
        </button>
      </div>
    </Fragment>
  );
}

/**
 * Alpha 通道行：眼睛管「灰度单独查看」，缩略图点一下把该通道当选区载入，
 * 名字也切到查看。与上面颜色通道同一套行样式，只是底部多了一个删除「×」。
 */
function AlphaChannelRow({
  channel,
  viewed,
  onView,
  onLoad,
  onDelete,
}: {
  channel: AlphaChannel;
  viewed: boolean;
  onView: (on: boolean) => void;
  onLoad: (e: React.MouseEvent) => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(alphaChannelThumb(channel.mask, c.width), 0, 0);
  }, [channel]);

  return (
    <div className={viewed ? "ch-row is-viewed" : "ch-row"}>
      <button
        type="button"
        className={viewed ? "ly-eye" : "ly-eye is-off"}
        aria-pressed={viewed}
        title="查看此通道（灰度）"
        onClick={() => onView(!viewed)}
      >
        <EyeIcon open={viewed} />
      </button>

      <canvas
        ref={ref}
        width={36}
        height={36}
        className="ly-thumb ch-mono"
        title="点击把该通道载入选区（Ctrl 加选 / Alt 减选 / Ctrl+Alt 交叠）"
        onClick={(e) => onLoad(e)}
      />

      <button
        type="button"
        className="ch-name"
        title="查看此通道（灰度）"
        onClick={() => onView(!viewed)}
      >
        {channel.name}
      </button>

      <button
        type="button"
        className="ch-del"
        title={zh.panel.channelDelete}
        aria-label={`${zh.panel.channelDelete}：${channel.name}`}
        onClick={onDelete}
      >
        ×
      </button>
    </div>
  );
}

/** 通道行：眼睛管「是否参与合成」，点名字管「单独查看」；
 *  Ctrl/Alt/Ctrl+Alt 点名字或缩略图则把该通道载入选区（加选 / 减选 / 交叠）。 */
function ChannelRow({
  id,
  flat,
  vis,
  active,
  onChannel,
  onLoad,
}: {
  id: ChannelId;
  flat: HTMLCanvasElement | null;
  vis: ChannelVis;
  active: ChannelId;
  onChannel: (vis: ChannelVis, active: ChannelId) => void;
  onLoad?: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c || !flat) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    // 缩略图统一走 channels 的纯函数：等比居中 + 单通道灰度化都在那里
    ctx.drawImage(channelThumb(flat, id, c.width), 0, 0);
  }, [flat, id]);

  // 复合通道的「眼睛」是红绿蓝的总开关：三个都亮才算亮着。
  const on = id === "rgb" ? vis.red && vis.green && vis.blue : vis[id];
  const viewed = id === active;

  // 普通点击 = 单独查看；按住修饰键 = 把该通道载入选区（与 PS 通道页一致）
  const handlePick = (e: React.MouseEvent) => {
    if ((e.ctrlKey || e.metaKey || e.altKey) && onLoad) onLoad(e);
    else onChannel(vis, id);
  };

  return (
    <div className={viewed ? "ch-row is-viewed" : "ch-row"}>
      <button
        type="button"
        className={on ? "ly-eye" : "ly-eye is-off"}
        aria-pressed={on}
        title={on ? zh.layers.visible : zh.layers.hidden}
        onClick={() => onChannel(toggleChannelVis(vis, id), active)}
      >
        <EyeIcon open={on} />
      </button>

      <canvas
        ref={ref}
        width={36}
        height={36}
        className={id === "rgb" ? "ly-thumb" : "ly-thumb ch-mono"}
        title="点击单独查看（Ctrl 加选 / Alt 减选 / Ctrl+Alt 交叠 载入选区）"
        onClick={handlePick}
      />

      <button
        type="button"
        className="ch-name"
        title="点击单独查看（Ctrl 加选 / Alt 减选 / Ctrl+Alt 交叠 载入选区）"
        onClick={handlePick}
      >
        {channelName(id)}
      </button>
    </div>
  );
}

/* ---------------- 标签页 ---------------- */

interface TabProps {
  id: TabId;
  tab: TabId;
  label: string;
  hint?: string;
  /** 尚未接入的页签（通道 / 路径）：置灰不可点 */
  disabled?: boolean;
  onPick: (id: TabId) => void;
}

function TabButton({ id, tab, label, hint, disabled, onPick }: TabProps) {
  const on = id === tab;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      className={on ? "panel-tab is-on" : "panel-tab"}
      disabled={disabled}
      title={hint ?? label}
      onClick={() => onPick(id)}
    >
      {label}
    </button>
  );
}

/* ---------------- 图层页 ---------------- */

interface LayerTabProps {
  doc: StrataDoc;
  cur: StrataLayer;
  onChange: (next: StrataDoc, label: string) => void;
  onPreview: (next: StrataDoc) => void;
  onSelectLayer: (layerId: string) => void;
  onSelectLayers?: (ids: string[], activeId: string) => void;
  maskEdit: boolean;
  onMaskEdit: (on: boolean) => void;
  onLayerContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  onMaskContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  /** 双击图层行 → 智能对象开「编辑源内容」，其余开图层样式（PS 习惯） */
  onOpenLayerStyle?: (layerId: string) => void;
  /** 智能滤镜行操作（眼睛/复制/删除/混合选项），index 是栈内下标 */
  onSmartFilterOp?: (
    op: "toggle" | "dup" | "del" | "blend",
    index: number,
    opts?: { blend?: import("../../core/layer").BlendId; opacity?: number },
  ) => void;
}

/**
 * 把扁平的 layers 数组摊成面板要显示的行。
 *
 * 两个变换：① 面板自上而下对应图层自顶向下，所以从数组末尾往前遍历（组内
 * 子层在数组里排在组的「下面」，倒着走正好落在组的下方，与 PS 的从属关系
 * 一致）；② 被折叠的组，它整棵子树都跳过 —— 折叠纯粹是显示的收起，文档
 * 结构一点不动。
 */
function buildRows(
  doc: StrataDoc,
  collapsed: Set<string>,
): { layer: StrataLayer; depth: number }[] {
  const byId = new Map(doc.layers.map((l) => [l.id, l]));
  const depthOf = (l: StrataLayer): number => {
    let d = 0;
    let p = l.parent ?? null;
    while (p) {
      const g = byId.get(p);
      if (!g) break;
      d += 1;
      p = g.parent ?? null;
    }
    return d;
  };
  /**
   * 调色层不在图层面板里显示 —— 它们统一在「调色台 > 二级」里管理。
   *
   * 理由：每圈一个范围就多一层，图层列表很快被「调色 · 椭圆」塞满，
   * 而这些层既不能画也不能拖像素，留在列表里只会碍事。
   * 隐藏 / 删除 / 切换在二级页的列表里都有对应的按钮。
   */
  const isGradeLayer = (l: StrataLayer): boolean =>
    l.kind === "adjust" && l.adjust?.id === "grade";

  const hidden = (l: StrataLayer): boolean => {
    let p = l.parent ?? null;
    while (p) {
      if (collapsed.has(p)) return true;
      const g = byId.get(p);
      if (!g) break;
      p = g.parent ?? null;
    }
    return false;
  };

  const rows: { layer: StrataLayer; depth: number }[] = [];
  for (let i = doc.layers.length - 1; i >= 0; i -= 1) {
    const l = doc.layers[i];
    if (hidden(l)) continue;
    if (isGradeLayer(l)) continue; // 调色层交给「调色台 > 二级」
    rows.push({ layer: l, depth: depthOf(l) });
  }
  return rows;
}

function LayerTab({
  doc,
  cur,
  onChange,
  onPreview,
  onSelectLayer,
  onSelectLayers,
  maskEdit,
  onMaskEdit,
  onLayerContextMenu,
  onMaskContextMenu,
  onOpenLayerStyle,
  onSmartFilterOp,
}: LayerTabProps) {
  /**
   * 不透明度 / 填充：PS 同款是数字输入框（能直接键入），不是滑杆。
   * 输入 / 擦洗过程走 onPreview 即时预览，手势结束（blur / 松手）才写历史。
   * 用 ref 记住手势里的最新值，避免 setState 时序把落库值弄旧。
   */
  const opLive = useRef(cur.opacity);
  const fillLive = useRef(cur.fillOpacity ?? 100);
  const opOrigin = useRef(cur.opacity);
  const fillOrigin = useRef(cur.fillOpacity ?? 100);
  opLive.current = cur.opacity;
  fillLive.current = cur.fillOpacity ?? 100;
  /** 被折叠起来的组 id（只影响面板显示，不动文档） */
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(initiallyCollapsedGroupIds(doc.layers)),
  );
  const rows = buildRows(doc, collapsed);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Ctrl 点加/减选，Shift 点选一段；只改选择状态，不进历史。 */
  const selectMulti = (id: string, range: boolean) => {
    const base =
      doc.selectedLayerIds && doc.selectedLayerIds.length > 0
        ? doc.selectedLayerIds
        : doc.activeLayerId
          ? [doc.activeLayerId]
          : [];
    let next: string[];
    if (range && doc.activeLayerId) {
      const a = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
      const b = doc.layers.findIndex((l) => l.id === id);
      next =
        a >= 0 && b >= 0
          ? doc.layers.slice(Math.min(a, b), Math.max(a, b) + 1).map((l) => l.id)
          : [...new Set([...base, id])];
    } else {
      const set = new Set(base);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      if (set.size === 0) set.add(id);
      next = [...set];
    }
    next = next.filter((x) => doc.layers.some((l) => l.id === x));
    const ids = next.length > 1 ? next : [id];
    if (onSelectLayers) {
      onSelectLayers(ids, id);
      return;
    }
    onPreview({
      ...doc,
      activeLayerId: id,
      selectedLayerIds: ids.length > 1 ? ids : undefined,
    });
  };

  /** 手势结束才落库：值没动过就不写历史。 */
  const commitOpacity = () => {
    if (opLive.current !== opOrigin.current) {
      onChange(setOpacity(doc, cur.id, opLive.current), zh.layers.opacity);
      opOrigin.current = opLive.current;
    }
  };

  const commitFill = () => {
    if (fillLive.current !== fillOrigin.current) {
      onChange(setFillOpacity(doc, cur.id, fillLive.current), zh.layers.fillOpacity);
      fillOrigin.current = fillLive.current;
    }
  };

  return (
    <>
      <div className="ly-props">
        <div className="ly-quick">
          <select
            className="ly-select"
            value={cur.blend}
            title={zh.layers.blend}
            onChange={(e) => onChange(setBlend(doc, cur.id, e.target.value as BlendId), zh.layers.blend)}
          >
            {BLEND_MODES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
          <div className="ly-op" title={zh.layers.opacity}>
            <NumericField
              label={zh.layers.opacity}
              value={cur.opacity}
              min={0}
              max={100}
              step={1}
              onGestureStart={() => {
                opOrigin.current = opLive.current;
              }}
              onChange={(v) => {
                opLive.current = v;
                onPreview(setOpacity(doc, cur.id, v));
              }}
              onGestureEnd={commitOpacity}
            />
          </div>
          <div className="ly-op" title={zh.layers.fillOpacity}>
            <NumericField
              label={zh.layers.fillOpacity}
              value={cur.fillOpacity ?? 100}
              min={0}
              max={100}
              step={1}
              onGestureStart={() => {
                fillOrigin.current = fillLive.current;
              }}
              onChange={(v) => {
                fillLive.current = v;
                onPreview(setFillOpacity(doc, cur.id, v));
              }}
              onGestureEnd={commitFill}
            />
          </div>
        </div>

        {cur.mask && (
          <div className="ly-maskbar">
            <span className="ly-prop-label">{zh.layers.mask}</span>
            <button
              type="button"
              className={maskEdit ? "ly-toggle is-on" : "ly-toggle"}
              title={maskEdit ? zh.layers.maskEditPixel : zh.layers.maskEdit}
              onClick={() => onMaskEdit(!maskEdit)}
            >
              {maskEdit ? zh.layers.mask : zh.layers.maskEdit}
            </button>
            <button
              type="button"
              className="ly-toggle"
              title={zh.layers.maskEnable}
              onClick={() => onChange(toggleMaskActive(doc), zh.layers.maskEnable)}
            >
              {cur.maskActive ? "◉" : "○"}
            </button>
            <button
              type="button"
              className="ly-toggle"
              title={zh.layers.maskInvert}
              onClick={() => onChange(invertMask(doc), zh.layers.maskInvert)}
            >
              ⇄
            </button>
            <button
              type="button"
              className="ly-toggle"
              title={zh.layers.maskRemove}
              onClick={() => {
                onMaskEdit(false);
                onChange(removeMask(doc), zh.layers.maskRemove);
              }}
            >
              ✕
            </button>
          </div>
        )}
      </div>

      <div className="ly-list" role="listbox" aria-label={zh.panel.layers}>
        {doc.layers.length === 0 && <p className="ly-empty">{zh.layers.empty}</p>}
        {rows.map(({ layer, depth }) => (
          <LayerRow
            key={layer.id}
            doc={doc}
            layer={layer}
            depth={depth}
            on={layer.id === cur.id}
            collapsed={collapsed.has(layer.id)}
            onToggleCollapse={() => toggleCollapse(layer.id)}
            onChange={onChange}
            onSelectLayer={onSelectLayer}
            onSelectMulti={selectMulti}
            onContextMenu={onLayerContextMenu}
            onMaskContextMenu={onMaskContextMenu}
            onDoubleClick={onOpenLayerStyle}
            onSmartFilterOp={onSmartFilterOp}
          />
        ))}
      </div>

    </>
  );
}


/**
 * 图层面板底部那排操作（新建 / 复制 / 删除 / 建组 / 合并 / 上下移动）。
 *
 * 从面板里抽出来单独渲染，是因为它要**永远钉在停靠坞底部**：
 * 上面那些面板怎么拖高拖矮、怎么折叠，这排按钮的位置都不能动 ——
 * 否则用户一缩小图层列表，常用的「新建图层」就跟着跑到半空了。
 */
export function LayersFooter({
  doc,
  onChange,
  onMaskEdit,
}: {
  doc: StrataDoc;
  onChange: (next: StrataDoc, label: string) => void;
  /** 加蒙版后顺手把蒙版编辑模式打开（面板里原本就是这个行为） */
  onMaskEdit: (on: boolean) => void;
}) {
  const at = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
  /** 当前图层：底部这排按钮都作用于它 */
  const cur = doc.layers[at] ?? doc.layers[0];
  const canRemove = doc.layers.length > 1;
  /** 向下合并的可用态：与 layerOps.mergeDown 的守卫一一对应 */
  const mergeOk =
    at > 0 &&
    doc.layers[at].kind !== "group" &&
    doc.layers[at - 1].kind === "pixel" &&
    (doc.layers[at].parent ?? null) === (doc.layers[at - 1].parent ?? null);
  return (
    <div className="ly-foot">
      <button
        type="button"
        className="ly-act"
        title={`${zh.layers.new}（Ctrl + Shift + N）`}
        onClick={() => onChange(addLayer(doc), zh.layers.new)}
      >
        +
      </button>
      <button
        type="button"
        className="ly-act"
        title={`${zh.layers.duplicate}（Ctrl + J）`}
        onClick={() => onChange(duplicateLayer(doc), zh.layers.duplicate)}
      >
        ⧉
      </button>
      <button
        type="button"
        className="ly-act"
        disabled={!canRemove}
        title={canRemove ? zh.layers.delete : zh.layers.onlyOne}
        onClick={() => onChange(removeLayer(doc), zh.layers.delete)}
      >
        −
      </button>
      <button
        type="button"
        className={cur.mask ? "ly-act is-on" : "ly-act"}
        disabled={Boolean(cur.mask)}
        title={cur.mask ? zh.layers.mask : zh.layers.maskAdd}
        onClick={() => {
          onMaskEdit(true);
          onChange(addMask(doc, "reveal"), zh.layers.maskAdd);
        }}
      >
        ▣
      </button>
      <button
        type="button"
        className={cur.clip ? "ly-act is-on" : "ly-act"}
        disabled={at <= 0 || cur.kind === "adjust"}
        title={
          cur.kind === "adjust"
            ? zh.layers.clipAdjustDenied
            : at <= 0
              ? zh.layers.clipDenied
              : cur.clip
                ? zh.layers.clipOn
                : zh.layers.clipOff
        }
        onClick={() =>
          onChange(toggleClip(doc), cur.clip ? zh.layers.clipRelease : zh.layers.clipCreate)
        }
      >
        ⊂
      </button>
      <AdjustMenu onAdd={(id) => onChange(addAdjustLayer(doc, newAdjustState(id)), zh.layers.adjustAdd)} />
      <button
        type="button"
        className="ly-act"
        title={`${zh.layers.group}（Ctrl + G）`}
        onClick={() => onChange(groupLayers(doc), zh.layers.group)}
      >
        <GroupIcon />
      </button>
      <button
        type="button"
        className="ly-act"
        disabled={cur.kind !== "group"}
        title={cur.kind === "group" ? `${zh.layers.ungroup}（Ctrl + Shift + G）` : zh.layers.groupDenied}
        onClick={() => onChange(ungroupLayers(doc), zh.layers.ungroup)}
      >
        <UngroupIcon />
      </button>
      <span className="ly-foot-gap" />
      <button
        type="button"
        className="ly-act"
        disabled={!mergeOk}
        title={zh.layers.mergeDown}
        onClick={() => onChange(mergeDown(doc), zh.layers.mergeDown)}
      >
        ⤓
      </button>
      <button
        type="button"
        className="ly-act"
        disabled={!canShiftLayer(doc, 1)}
        title={zh.layers.up}
        onClick={() => onChange(moveLayer(doc, 1), zh.layers.up)}
      >
        ↑
      </button>
      <button
        type="button"
        className="ly-act"
        disabled={!canShiftLayer(doc, -1)}
        title={zh.layers.down}
        onClick={() => onChange(moveLayer(doc, -1), zh.layers.down)}
      >
        ↓
      </button>
    </div>
  );
}

/* ---------------- 调整图层 ---------------- */

/** 族的显示名与顺序（与 core/layer 的 AdjustFamily 一一对应）。 */
const FAMILY_LABEL: Record<AdjustFamily, string> = {
  tone: zh.layers.adjustFamilyTone,
  color: zh.layers.adjustFamilyColor,
  effect: zh.layers.adjustFamilyEffect,
};

const FAMILY_ORDER: readonly AdjustFamily[] = ["tone", "color", "effect"];

/** 底部「调整」按钮：点开按族分节列出可用的调整类型。 */
function AdjustMenu({ onAdd }: { onAdd: (id: AdjustId) => void }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div className="ly-menu-wrap" ref={boxRef}>
      <button
        type="button"
        className={open ? "ly-act is-on" : "ly-act"}
        title={zh.layers.adjustAdd}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        fx
      </button>
      {open && boxRef.current && (
        <Popover anchor={boxRef.current} onClose={() => setOpen(false)} width={200}>
          {FAMILY_ORDER.map((fam) => {
            const items = ADJUST_DEFS.filter((d) => d.family === fam);
            if (items.length === 0) return null;
            return (
              <Fragment key={fam}>
                <span className="ly-menu-group">{FAMILY_LABEL[fam]}</span>
                {items.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    role="menuitem"
                    className="ly-menu-item"
                    onClick={() => {
                      setOpen(false);
                      onAdd(d.id);
                    }}
                  >
                    {d.label}
                  </button>
                ))}
              </Fragment>
            );
          })}
        </Popover>
      )}
    </div>
  );
}

const NOOP_PICK: CanvasPickRequest = () => {};

/** 调整图层的参数区（改参数不碰像素，随时可调可删）。 */
export function AdjustProps({
  doc,
  docs,
  layer,
  onChange,
  onPreview,
  compSource,
  compVersion,
  pickSource,
  docW,
  docH,
  onRequestPick = NOOP_PICK,
}: {
  doc: StrataDoc;
  /** 所有打开的文档，供匹配颜色选源图；省略时只有当前文档 */
  docs?: StrataDoc[];
  layer: StrataLayer;
  onChange: (next: StrataDoc, label: string) => void;
  onPreview: (next: StrataDoc) => void;
  /** 合成画布：色阶类调整拿它算直方图 */
  compSource?: HTMLCanvasElement | null;
  /** 省略时订阅外壳全局面板帧号 */
  compVersion?: number;
  /** 色阶吸管取样用的未调整基础合成图 */
  pickSource?: HTMLCanvasElement | null;
  docW?: number;
  docH?: number;
  onRequestPick?: CanvasPickRequest;
}) {
  const activeCompVersion = useFrameVersion(compVersion);
  const st = layer.adjust;
  if (!st) return null;
  const def = adjustDef(st.id);

  /** 最近一次实时预览的文档：松手写历史时用它，避免拿「拖动前的旧 st」回退掉刚拖的改动。
   *  (预览只走 ref、不进 React 状态，所以这里的 st 仍是拖动前的旧值，
   *    直接用 setAdjust(doc, layer.id, st) 会在松手时把拖动结果冲掉。) */
  const lastPreviewRef = useRef<StrataDoc | null>(null);
  const preview = (next: StrataDoc) => {
    lastPreviewRef.current = next;
    onPreview(next);
  };

  /** 只动一个数值，曲线 / 色标原样带走。 */
  const setParam = (id: string, value: number) =>
    preview(setAdjust(doc, layer.id, { ...st, params: { ...st.params, [id]: value } }));

  /**
   * 一次改多个参数（三点吸管会同时动黑白场和伽马）。必须基于同一份 st 生成，
   * 连着调三次 setParam 会用同一份旧 doc，后两次把前两次覆盖掉。
   */
  const setParams = (patch: Record<string, number>) =>
    preview(setAdjust(doc, layer.id, { ...st, params: { ...st.params, ...patch } }));

  /** 改 AdjustState 的结构字段（源统计等），与 setParams 同一份 st 语义。 */
  const setAdjustPatch = (patch: Partial<AdjustState>) =>
    preview(setAdjust(doc, layer.id, { ...st, ...patch }));

  /** 松手时把「当前这份（已预览的）状态」写进历史，而不是直接用旧的 st 重建。 */
  const commit = () => onChange(lastPreviewRef.current ?? setAdjust(doc, layer.id, st), zh.layers.adjustParams);

  // 带 group 的参数按 group 分段显示（色彩平衡、通道混合器参数多，不分段会糊成一片）
  const sections: { title?: string; items: AdjustParam[] }[] = [];
  for (const p of def.params) {
    const last = sections[sections.length - 1];
    if (last && last.title === p.group) last.items.push(p);
    else sections.push({ title: p.group, items: [p] });
  }

  return (
    <div className="ly-adjust">
      <div className="ly-adjust-head">
        <span className="ly-adjust-title">{FAMILY_LABEL[adjustFamily(st.id)]} · {def.label}</span>
        <button
          type="button"
          className="ly-mini"
          title={zh.layers.adjustReset}
          onClick={() => onChange(setAdjust(doc, layer.id, newAdjustState(st.id)), zh.layers.adjustReset)}
        >
          ↺
        </button>
      </div>

      {/* 亮度 / 对比度：给一张亮度直方图，参数走通用滑杆 */}
      {st.id === "bc" && (
        <MiniHistogram
          source={compSource ?? null}
          version={activeCompVersion}
          height={62}
        />
      )}

      {/* 色阶 / 通道色阶：专用编辑器（顶部可拖数字 + 直方图拖手柄，双向联动）。
         不再用底部那套和顶部数字重复的黑场滑杆。 */}
      {(st.id === "levels" || st.id === "channellevels") && (
        <LevelsEditor
          id={st.id}
          params={st.params}
          source={compSource ?? null}
          pickSource={pickSource ?? null}
          docW={docW ?? 0}
          docH={docH ?? 0}
          onRequestPick={onRequestPick}
          canPick={Boolean(pickSource && docW && docH && onRequestPick !== NOOP_PICK)}
          version={activeCompVersion}
          setParam={setParam}
          setParams={setParams}
          commit={commit}
        />
      )}

      {st.id === "curves" && (
        <CurveEditor
        doc={doc}
        layer={layer}
        st={st}
        onChange={onChange}
        onPreview={preview}
        commit={commit}
        pickSource={pickSource}
        docW={docW}
        docH={docH}
        onRequestPick={onRequestPick}
        canPick={Boolean(pickSource && docW && docH && onRequestPick !== NOOP_PICK)}
      />
      )}
      {st.id === "gradientmap" && (
        <GradientEditor
          doc={doc} layer={layer} st={st} onChange={onChange} onPreview={preview}
          setParam={setParam} commit={commit}
        />
      )}

      {st.id === "selectivecolor" && (
        <SelectiveColorEditor st={st} setParam={setParam} commit={commit} />
      )}

      {st.id === "blackwhite" && (
        <BlackWhiteEditor
          st={st}
          source={pickSource ?? compSource}
          version={activeCompVersion}
          setParam={setParam}
          setParams={setParams}
          commit={commit}
        />
      )}

      {st.id === "channelmixer" && (
        <ChannelMixerEditor st={st} setParam={setParam} setParams={setParams} commit={commit} />
      )}

      {st.id === "photofilter" && (
        <PhotoFilterEditor st={st} setParam={setParam} setParams={setParams} commit={commit} />
      )}

      {st.id === "matchcolor" && (
        <MatchColorEditor
          doc={doc} docs={docs} st={st}
          setParam={setParam} setAdjustPatch={setAdjustPatch} commit={commit}
        />
      )}

      {st.id === "variations" && (
        <VariationsEditor
          st={st}
          source={pickSource ?? compSource}
          version={activeCompVersion}
          setParam={setParam}
          setParams={setParams}
          commit={commit}
        />
      )}

      {/* 调色台有五十多个参数，塞进这里会糊成一片 —— 指到专门的调色台面板 */}
      {st.id === "grade" && (
        <p className="ly-adjust-note">
          这一层的参数在右侧「调色台」面板里调：一级校色 / 四档色轮 / 色彩切片器 / 曲线。
          打开方式：窗口 &gt; 调色台。
        </p>
      )}

      {st.id !== "grade" && st.id !== "levels" && st.id !== "channellevels" &&
        st.id !== "variations" && st.id !== "selectivecolor" && st.id !== "blackwhite" &&
        st.id !== "channelmixer" && st.id !== "photofilter" && st.id !== "matchcolor" &&
        sections.map((sec, si) => (
        <Fragment key={sec.title ?? `s${si}`}>
          {sec.title && <span className="ly-group">{sec.title}</span>}
          {sec.items.map((p) => {
            const v = st.params[p.id] ?? p.def;
            return (
              <div className="ly-prop" key={p.id}>
                <span className="ly-prop-label">{p.label}</span>
                {p.choices ? (
                  <select
                    className="ly-select"
                    value={v}
                    onChange={(e) => setParam(p.id, Number(e.target.value))}
                    onBlur={commit}
                  >
                    {p.choices.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                ) : (
                  <RangeInput
                    className="ly-range"
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={v}
                    aria-label={p.label}
                    onChange={(nv) => setParam(p.id, nv)}
                    onDragEnd={commit}
                  />
                )}
                {!p.choices && (
                  <span className="ly-opacity">
                    {v.toFixed(p.dec ?? 0)}
                    {p.unit ?? ""}
                  </span>
                )}
              </div>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/* ---------------- 图层样式（M2） ---------------- */

/** 样式里可以拖滑杆的四个数值字段。 */
type NumField = "opacity" | "size" | "distance" | "angle";

/**
 * 图层样式的编辑区。
 *
 * 只列出真实能渲染出来的六种（见 core/layer 的 STYLE_DEFS），不做假条目。
 * 每种样式能单独开关、改参数、重置、删除；拖滑杆时走 onPreview 实时预览，
 * 松手才写进历史，和调整图层一个套路。
 */
export function StyleProps({
  doc,
  layer,
  onChange,
  onPreview,
}: {
  doc: StrataDoc;
  layer: StrataLayer;
  onChange: (next: StrataDoc, label: string) => void;
  onPreview: (next: StrataDoc) => void;
}) {
  const list = layer.styles ?? [];
  /** 收起的样式（默认全展开，样式多了点标题能收起来） */
  const [folded, setFolded] = useState<StyleId[]>([]);
  /** Blend If 拖动中的最新文档；松手才落历史，避免每段手势几十条记录。 */
  const biPreviewRef = useRef<StrataDoc | null>(null);
  useEffect(() => {
    biPreviewRef.current = null;
  }, [doc]);
  const [pick, setPick] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pick) return;
    const away = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setPick(false);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [pick]);

  /** live = true 时只预览不写历史。 */
  const setNum = (id: StyleId, field: NumField, v: number, live: boolean) => {
    const p = { [field]: v } as Partial<LayerStyle>;
    if (live) onPreview(updateLayerStyle(doc, id, p));
    else onChange(updateLayerStyle(doc, id, p), zh.layers.styleTitle);
  };

  /** Blend If：拖动中只预览，松手以「最新预览文档」落一条历史。 */
  const setBI = (patch: Partial<NonNullable<StrataLayer["blendIf"]>>, commitNow: boolean) => {
    const base = biPreviewRef.current ?? doc;
    const next = setBlendIf(base, layer.id, patch);
    biPreviewRef.current = next;
    if (commitNow) onChange(next, zh.dialog.biTitle);
    else onPreview(next);
  };

  /** 混合选项里的 R/G/B 通道：三个都勾上就退回缺省，至少保留一个。 */
  const toggleChannel = (ch: "r" | "g" | "b") => {
    const set = new Set<string>(normalizeChannelMask(layer.channelMask) ?? "rgb");
    if (set.has(ch)) set.delete(ch);
    else set.add(ch);
    if (set.size === 0) return;
    const next = (["r", "g", "b"] as const).filter((c) => set.has(c)).join("");
    onChange(
      updateLayer(doc, layer.id, { channelMask: next === "rgb" ? undefined : next }),
      zh.dialog.channelBlendTitle,
    );
  };

  const missing = STYLE_DEFS.filter((d) => !list.some((s) => s.id === d.id));

  return (
    <div className="ly-adjust ly-style">
      <div className="ly-adjust-head">
        <span className="ly-adjust-title">{zh.layers.style}</span>
        <div className="ly-menu-wrap" ref={boxRef}>
          <button
            type="button"
            className={pick ? "ly-mini is-on" : "ly-mini"}
            title={zh.layers.styleAdd}
            aria-haspopup="menu"
            aria-expanded={pick}
            onClick={() => setPick((v) => !v)}
          >
            +
          </button>
          {pick && boxRef.current && (
            <Popover anchor={boxRef.current} onClose={() => setPick(false)} preferUp width={168}>
              {missing.length === 0 ? (
                <span className="ly-menu-group">{zh.layers.styleAllAdded}</span>
              ) : (
                missing.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    role="menuitem"
                    className="ly-menu-item"
                    onClick={() => {
                      setPick(false);
                      onChange(addLayerStyle(doc, d.id), zh.layers.styleAdd);
                    }}
                  >
                    {d.label}
                  </button>
                ))
              )}
            </Popover>
          )}
        </div>
      </div>

      {/* Blend If 是图层级混合选项，不属于任何一条样式，所以放在样式列表之上 */}
      {(() => {
        const bi = layer.blendIf ?? newBlendIf();
        return (
          <div className="ly-blendif">
            <div className="ly-blendif-head">
              <button
                type="button"
                className={bi.enabled ? "ly-check is-on" : "ly-check"}
                title={zh.dialog.biEnable}
                aria-pressed={bi.enabled}
                onClick={() => setBI({ enabled: !bi.enabled }, true)}
              >
                {bi.enabled ? "◉" : "○"}
              </button>
              <span>{zh.dialog.biTitle}</span>
            </div>
            {bi.enabled && (
              <>
                <BlendIfBar
                  label={zh.dialog.biThis}
                  black={bi.thisBlack}
                  white={bi.thisWhite}
                  onChange={(b, w, phase) => setBI({ thisBlack: b, thisWhite: w }, phase === "commit")}
                />
                <BlendIfBar
                  label={zh.dialog.biUnder}
                  black={bi.underBlack}
                  white={bi.underWhite}
                  onChange={(b, w, phase) => setBI({ underBlack: b, underWhite: w }, phase === "commit")}
                />
                <div className="ly-blendif-feather">
                  <span>{zh.dialog.biFeather}</span>
                  <RangeInput
                    min={0}
                    max={128}
                    step={1}
                    value={bi.feather}
                    aria-label={zh.dialog.biFeather}
                    onChange={(v) => setBI({ feather: v }, false)}
                    onDragEnd={() => setBI({}, true)}
                  />
                  <span>{bi.feather}</span>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* 通道开关是故障艺术教程里 RGB 错位的真入口，不是换个混合模式名字。 */}
      <div className="ly-blendif ly-channel-blend">
        <div className="ly-blendif-head">
          <span>{zh.dialog.channelBlendTitle}</span>
          <span className="ly-channel-hint">{zh.dialog.channelBlendHint}</span>
        </div>
        <div className="ly-channel-row">
          {([
            ["r", zh.dialog.channelBlendR],
            ["g", zh.dialog.channelBlendG],
            ["b", zh.dialog.channelBlendB],
          ] as const).map(([ch, label]) => (
            <button
              key={ch}
              type="button"
              className={channelEnabled(layer.channelMask, ch) ? "ly-check is-on" : "ly-check"}
              title={`${zh.dialog.channelBlendTitle} ${label}`}
              aria-pressed={channelEnabled(layer.channelMask, ch)}
              onClick={() => toggleChannel(ch)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 && <span className="ly-hint">{zh.layers.styleEmpty}</span>}

      {list.map((s) => {
        const def = styleDef(s.id);
        const shut = folded.includes(s.id);

        /** 一条数值滑杆。 */
        const numRow = (label: string, field: NumField, min: number, max: number) => (
          <div className="ly-prop" key={field}>
            <span className="ly-prop-label">{label}</span>
            <RangeInput
              className="ly-range"
              min={min}
              max={max}
              step={1}
              value={s[field]}
              aria-label={label}
              onChange={(v) => setNum(s.id, field, v, true)}
              onDragEnd={(v) => setNum(s.id, field, v, false)}
            />
            <span className="ly-opacity">
              {s[field]}
              {field === "angle" ? "°" : ""}
            </span>
          </div>
        );

        return (
          <div className="ly-style-item" key={s.id}>
            <div className="ly-style-head">
              <button
                type="button"
                className={s.enabled ? "ly-check is-on" : "ly-check"}
                title={zh.layers.styleEnable}
                aria-pressed={s.enabled}
                onClick={() => onChange(toggleLayerStyle(doc, s.id), zh.layers.styleEnable)}
              >
                {s.enabled ? "◉" : "○"}
              </button>
              <button
                type="button"
                className="ly-style-name"
                title={zh.layers.styleTitle}
                onClick={() =>
                  setFolded((f) => (f.includes(s.id) ? f.filter((x) => x !== s.id) : [...f, s.id]))
                }
              >
                {def.label}
              </button>
              <button
                type="button"
                className="ly-mini"
                title={zh.layers.styleReset}
                onClick={() =>
                  onChange(updateLayerStyle(doc, s.id, newLayerStyle(s.id)), zh.layers.styleReset)
                }
              >
                ↺
              </button>
              <button
                type="button"
                className="ly-mini"
                title={zh.layers.styleRemove}
                onClick={() => onChange(removeLayerStyle(doc, s.id), zh.layers.styleRemove)}
              >
                ✕
              </button>
            </div>

            {!shut && (
              <>
                <div className="ly-prop">
                  <span className="ly-prop-label">{zh.layers.styleColor}</span>
                  <ColorChip
                    className="ly-color"
                    label={zh.layers.styleColor}
                    hex={s.color}
                    onChange={(hex) => onPreview(updateLayerStyle(doc, s.id, { color: hex }))}
                    onCommit={() =>
                      onChange(updateLayerStyle(doc, s.id, { color: s.color }), zh.layers.styleTitle)
                    }
                  />
                </div>

                {numRow(zh.layers.styleOpacity, "opacity", 0, 100)}
                {s.id === "patternoverlay" && (
                  <div className="ly-prop">
                    <span className="ly-prop-label">{zh.panel.patternOverlayPattern}</span>
                    <PatternPresetPicker
                      value={s.patternId}
                      onChange={(patternId) =>
                        onChange(updateLayerStyle(doc, s.id, { patternId }), zh.panel.patternSelect)
                      }
                    />
                  </div>
                )}
                {def.size && numRow(def.sizeLabel, "size", 0, def.sizeMax)}
                {def.offset && numRow(zh.layers.styleDistance, "distance", 0, def.sizeMax)}
                {def.offset && numRow(zh.layers.styleAngle, "angle", -180, 180)}

                {def.position && (
                  <div className="ly-prop">
                    <span className="ly-prop-label">{zh.layers.stylePosition}</span>
                    <div className="ly-seg">
                      {STROKE_POSITIONS.map((p, i) => (
                        <button
                          key={p}
                          type="button"
                          className={s.position === i ? "ly-seg-btn is-on" : "ly-seg-btn"}
                          onClick={() =>
                            onChange(
                              updateLayerStyle(doc, s.id, { position: i }),
                              zh.layers.stylePosition,
                            )
                          }
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="ly-prop">
                  <span className="ly-prop-label">{zh.layers.styleBlend}</span>
                  <select
                    className="ly-select"
                    value={s.blend}
                    onChange={(e) =>
                      onChange(
                        updateLayerStyle(doc, s.id, { blend: e.target.value as BlendId }),
                        zh.layers.styleBlend,
                      )
                    }
                  >
                    {BLEND_MODES.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- 曲线编辑器 ---------------- */

const CURVE_BOX = 200;
const CURVE_PAD = 12;

/** 数据坐标（0–1）→ 画布坐标。 */
function curvePx(p: CurvePoint) {
  return {
    x: CURVE_PAD + p.x * (CURVE_BOX - CURVE_PAD * 2),
    y: CURVE_PAD + (1 - p.y) * (CURVE_BOX - CURVE_PAD * 2),
  };
}

/**
 * 曲线编辑器。
 *
 * 控制点存在调整状态里（st.curve），这里只负责编辑与预览 —— 画的曲线用
 * 和滤镜同一套单调三次插值，所见即所得。
 */
function CurveEditor({
  doc,
  layer,
  st,
  onChange,
  onPreview,
  commit,
  pickSource,
  docW,
  docH,
  onRequestPick,
  canPick = true,
}: {
  doc: StrataDoc;
  layer: StrataLayer;
  st: AdjustState;
  onChange: (next: StrataDoc, label: string) => void;
  onPreview: (next: StrataDoc) => void;
  /** 松手写历史：用「最近一次预览的文档」，避免拿旧的 st 把拖动的曲线冲掉 */
  commit?: () => void;
  pickSource?: HTMLCanvasElement | null;
  docW?: number;
  docH?: number;
  onRequestPick?: CanvasPickRequest;
  canPick?: boolean;
}) {
  const [channel, setChannel] = useState<CurveChannel>("rgb");
  // 当前编辑的是哪条曲线：切通道等于换一组点，写回也写到对应那一组
  const pts = useMemo(() => curveOf(st, channel), [st, channel]);
  const ref = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<number | null>(null);
  // 刚刚由「空白处单击」新增的点，双击时不能立刻删掉它
  const freshRef = useRef<number | null>(null);
  const [picking, setPicking] = useState<CurvePickKind | null>(null);
  // PS 曲线工具：点（默认）与铅笔（沿轨迹自由画）；显示网格档位与当前选中点
  const [tool, setTool] = useState<"point" | "pencil">("point");
  const [grid, setGrid] = useState<CurveGrid>(1);
  const [selected, setSelected] = useState<number>(-1);
  const pencilRef = useRef<CurvePoint[]>([]);

  useEffect(() => () => onRequestPick?.(null), [onRequestPick]);
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onRequestPick?.(null);
      setPicking(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onRequestPick, picking]);

  /** 把编辑后的点集写回对应通道（预览不进历史，松手才落一条）。 */
  const push = (next: CurvePoint[], label?: string) => {
    const doc2 = setAdjust(doc, layer.id, setCurveOf(st, channel, next));
    if (label) onChange(doc2, label);
    else onPreview(doc2);
  };

  /** 曲线三点吸管：从基础合成图取样，按黑 / 灰 / 白场语义移动控制点。 */
  const beginPick = (kind: CurvePickKind) => {
    if (!onRequestPick) return;
    onRequestPick((x, y) => {
      let applied = false;
      try {
        const cv = pickSource;
        if (!cv || cv.width < 1 || cv.height < 1) return;
        const sx = Math.max(0, Math.min(cv.width - 1, Math.round((x / Math.max(1, docW ?? 0)) * cv.width)));
        const sy = Math.max(0, Math.min(cv.height - 1, Math.round((y / Math.max(1, docH ?? 0)) * cv.height)));
        const px = cv.getContext("2d")?.getImageData(sx, sy, 1, 1).data;
        if (!px) return;
        const level =
          channel === "r" ? px[0] / 255
          : channel === "g" ? px[1] / 255
          : channel === "b" ? px[2] / 255
          : (0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2]) / 255;
        push(curveFromPick(pts, kind, level));
        applied = true;
      } catch {
        // 取色失败不写半条曲线
      } finally {
        onRequestPick(null);
        setPicking(null);
        if (applied) {
          (commit ?? (() => onChange(setAdjust(doc, layer.id, st), zh.layers.adjustParams)))();
        }
      }
    });
    setPicking(kind);
  };

  const CHANNEL_TABS: { id: CurveChannel; label: string; hue: string }[] = [
    { id: "rgb", label: "RGB", hue: "var(--text-2)" },
    { id: "r", label: zh.dialog.lvRed, hue: "#e05252" },
    { id: "g", label: zh.dialog.lvGreen, hue: "#4caf50" },
    { id: "b", label: zh.dialog.lvBlue, hue: "#5b8def" },
  ];

  const activeHue = CHANNEL_TABS.find((c) => c.id === channel)?.hue ?? "var(--accent)";

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = CURVE_BOX * dpr;
    cv.height = CURVE_BOX * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cs = getComputedStyle(cv);
    const ink = (name: string, fallback: string) =>
      cs.getPropertyValue(name).trim() || fallback;
    const border = ink("--border", "#2b2b2f");
    const surface = ink("--surface", "#1a1a1f");
    // 曲线与控制点用「当前通道」的色：RGB 复合走强调色，单通道各自带本色
    const accent = ink("--ly-curve-hue", ink("--accent", "#6fc0ff"));

    ctx.clearRect(0, 0, CURVE_BOX, CURVE_BOX);
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, CURVE_BOX, CURVE_BOX);

    // 显示网格：PS 的「显示数量」档位（无 / 四分 / 十六分）
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    for (const g of gridLines(grid)) {
      const t = CURVE_PAD + g * (CURVE_BOX - CURVE_PAD * 2);
      ctx.beginPath();
      ctx.moveTo(t, CURVE_PAD);
      ctx.lineTo(t, CURVE_BOX - CURVE_PAD);
      ctx.moveTo(CURVE_PAD, t);
      ctx.lineTo(CURVE_BOX - CURVE_PAD, t);
      ctx.stroke();
    }
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(CURVE_PAD, CURVE_BOX - CURVE_PAD);
    ctx.lineTo(CURVE_BOX - CURVE_PAD, CURVE_PAD);
    ctx.stroke();
    ctx.setLineDash([]);

    // 曲线本体
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const steps = 72;
    for (let i = 0; i <= steps; i += 1) {
      const x = i / steps;
      const q = curvePx({ x, y: monotoneAt(pts, x) });
      if (i === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();

    // 控制点（选中的点画成空心 + 外圈，便于数值框对应）
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      const q = curvePx(p);
      const on = i === selected;
      ctx.beginPath();
      ctx.arc(q.x, q.y, on ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = on ? surface : accent;
      ctx.fill();
      ctx.lineWidth = on ? 2 : 1.5;
      ctx.strokeStyle = on ? accent : surface;
      ctx.stroke();
    }
  }, [pts, grid, selected]);

  /** 指针位置 → 数据坐标（两端夹到 0–1）。 */
  const toData = (e: { clientX: number; clientY: number }) => {
    const cv = ref.current;
    if (!cv) return { x: 0, y: 0 };
    const r = cv.getBoundingClientRect();
    const span = CURVE_BOX - CURVE_PAD * 2;
    const raw = (v: number) => ((v / (r.width || 1)) * CURVE_BOX - CURVE_PAD) / span;
    return {
      x: Math.max(0, Math.min(1, raw(e.clientX - r.left))),
      y: Math.max(0, Math.min(1, 1 - raw(e.clientY - r.top))),
    };
  };

  /** 找出离指针最近的控制点（超过阈值算没点到）。 */
  const hit = (d: CurvePoint) => {
    const target = curvePx(d);
    let best = -1;
    let bestD = 13;
    pts.forEach((p, i) => {
      const q = curvePx(p);
      const dist = Math.hypot(q.x - target.x, q.y - target.y);
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    return best;
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = toData(e);
    if (tool === "pencil") {
      // 铅笔：沿轨迹采样，实时把整条笔画抽成曲线点集
      pencilRef.current = [d];
      dragRef.current = -1; // 铅笔模式用 -1 标记，不走控制点拖动分支
      capturePointer(e.currentTarget, e.pointerId);
      push(curveFromPencil(pencilRef.current));
      return;
    }
    const found = hit(d);
    let next: CurvePoint[];
    let idx: number;
    if (found >= 0) {
      next = pts.map((p) => ({ ...p }));
      idx = found;
      freshRef.current = null;
    } else {
      const fresh: CurvePoint = { ...d };
      next = [...pts.map((p) => ({ ...p })), fresh].sort((a, b) => a.x - b.x);
      idx = next.indexOf(fresh);
      freshRef.current = idx;
    }
    dragRef.current = idx;
    setSelected(idx);
    capturePointer(e.currentTarget, e.pointerId);
    push(next);
  };

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const idx = dragRef.current;
    if (idx === null) return;
    const d = toData(e);
    if (tool === "pencil") {
      // 快速划过时 pointermove 稀疏，按 1/128 步长补采样，避免曲线断成折线
      const last = pencilRef.current[pencilRef.current.length - 1];
      if (last) {
        const steps = Math.max(1, Math.ceil(Math.abs(d.x - last.x) / (1 / 128)));
        for (let s = 1; s <= steps; s += 1) {
          const t = s / steps;
          pencilRef.current.push({ x: last.x + (d.x - last.x) * t, y: last.y + (d.y - last.y) * t });
        }
      } else pencilRef.current.push(d);
      push(curveFromPencil(pencilRef.current));
      return;
    }
    const next = pts.map((p) => ({ ...p }));
    const p = next[idx];
    if (!p) return;
    p.y = d.y;
    // 两个端点只能上下动；中间点的 x 不许越过左右邻居
    if (idx > 0 && idx < next.length - 1) {
      p.x = Math.max(next[idx - 1].x + 0.01, Math.min(next[idx + 1].x - 0.01, d.x));
    }
    push(next);
  };

  const onUp = () => {
    if (dragRef.current === null) return;
    const pencil = tool === "pencil";
    dragRef.current = null;
    pencilRef.current = [];
    const touched = freshRef.current;
    freshRef.current = null;
    // 松手落一条：走 commit（用最近一次预览的文档），不要拿旧的 st 重建 ——
    // 否则会把刚才拖动的曲线点冲掉。
    if (pencil || touched === null) {
      (commit ?? (() => onChange(setAdjust(doc, layer.id, st), zh.layers.adjustParams)))();
    }
  };

  const onDbl = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (tool === "pencil") return;
    const idx = hit(toData(e));
    // 刚加的点不删，端点也不删
    if (idx <= 0 || idx >= pts.length - 1 || idx === freshRef.current) return;
    const next = pts.filter((_, i) => i !== idx).map((p) => ({ ...p }));
    push(next, zh.layers.adjustParams);
  };

  return (
    <div className="ly-curve">
      <div className="ly-curve-tabs" role="tablist" aria-label="曲线通道">
        {CHANNEL_TABS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={channel === c.id}
            className={channel === c.id ? "ly-curve-tab is-on" : "ly-curve-tab"}
            style={{ "--ly-tab-hue": c.hue } as React.CSSProperties}
            onClick={() => setChannel(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="ly-curve-tools" role="group" aria-label={zh.dialog.cvToolHint}>
        <button
          type="button"
          className={tool === "point" ? "ly-curve-tool is-on" : "ly-curve-tool"}
          title={zh.dialog.cvToolPoint}
          onClick={() => setTool("point")}
        >
          {zh.dialog.cvToolPoint}
        </button>
        <button
          type="button"
          className={tool === "pencil" ? "ly-curve-tool is-on" : "ly-curve-tool"}
          title={zh.dialog.cvToolPencil}
          onClick={() => setTool("pencil")}
        >
          {zh.dialog.cvToolPencil}
        </button>
        <label className="ly-curve-grid">
          {zh.dialog.cvGrid}
          <select
            className="ly-select"
            value={grid}
            onChange={(e) => setGrid(Number(e.target.value) as CurveGrid)}
          >
            <option value={0}>{zh.dialog.cvGridNone}</option>
            <option value={1}>{zh.dialog.cvGridQuarter}</option>
            <option value={2}>{zh.dialog.cvGridFine}</option>
          </select>
        </label>
      </div>
      {canPick && (
        <>
          <div className="ly-curve-picks" role="group" aria-label={zh.dialog.lvPickGray}>
            <button
              type="button"
              className={picking === "black" ? "ly-curve-pick is-on" : "ly-curve-pick"}
              title={zh.dialog.lvPickBlack}
              onClick={() => beginPick("black")}
            >
              ◑ {zh.dialog.lvBlack}
            </button>
            <button
              type="button"
              className={picking === "gray" ? "ly-curve-pick is-on" : "ly-curve-pick"}
              title={zh.dialog.lvPickGray}
              onClick={() => beginPick("gray")}
            >
              ◐ {zh.dialog.lvGray}
            </button>
            <button
              type="button"
              className={picking === "white" ? "ly-curve-pick is-on" : "ly-curve-pick"}
              title={zh.dialog.lvPickWhite}
              onClick={() => beginPick("white")}
            >
              ◒ {zh.dialog.lvWhite}
            </button>
          </div>
          {picking && <span className="ly-curve-pick-hint">{zh.dialog.lvPickHint}</span>}
        </>
      )}
      <canvas
        ref={ref}
        className="ly-curve-canvas"
        style={{ "--ly-curve-hue": activeHue } as React.CSSProperties}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDbl}
      />
      {selected >= 0 && selected < pts.length && tool === "point" && (
        <div className="ly-curve-values">
          {([
            ["x", zh.dialog.cvInput],
            ["y", zh.dialog.cvOutput],
          ] as const).map(([which, label]) => (
            <label className="ly-curve-value" key={which}>
              <span>{label}</span>
              <input
                type="number"
                min={0}
                max={255}
                value={to255(pts[selected][which])}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isFinite(v)) return;
                  push(setPointFrom255(pts, selected, which, v), zh.layers.adjustParams);
                }}
              />
            </label>
          ))}
        </div>
      )}
      <span className="ly-hint">{zh.layers.curveHint}</span>
    </div>
  );
}

/* ---------------- 渐变映射编辑器 ---------------- */

/** 在色标之间取插值色（用来给新加的色标一个合理的初始色）。 */
function sampleColor(stops: readonly GradientStop[], at: number): string {
  if (stops.length === 0) return "#000000";
  const s = [...stops].sort((a, b) => a.at - b.at);
  if (at <= s[0].at) return s[0].color;
  if (at >= s[s.length - 1].at) return s[s.length - 1].color;
  for (let i = 0; i < s.length - 1; i += 1) {
    const a = s[i];
    const b = s[i + 1];
    if (at >= a.at && at <= b.at) {
      const t = b.at === a.at ? 0 : (at - a.at) / (b.at - a.at);
      const ca = hexToRgb01(a.color);
      const cb = hexToRgb01(b.color);
      return rgb01ToHex(ca.map((v, k) => v + ((cb[k] ?? v) - v) * t));
    }
  }
  return s[0].color;
}

/** 渐变映射的色标条：拖动标改位置，双击删，空白处单击加。 */
const GM_PRESET_LABELS: Record<string, string> = {
  gray: zh.dialog.gmPregray, sepia: zh.dialog.gmPresepia, steel: zh.dialog.gmPresteel,
  infrared: zh.dialog.gmPreinfrared, copper: zh.dialog.gmPrecopper, neon: zh.dialog.gmPreneon,
  green: zh.dialog.gmPregreen, bwcontrast: zh.dialog.gmPrebwcontrast,
};

function GradientEditor({
  doc,
  layer,
  st,
  onChange,
  onPreview,
  setParam,
  commit: commitParams,
}: {
  doc: StrataDoc;
  layer: StrataLayer;
  st: AdjustState;
  onChange: (next: StrataDoc, label: string) => void;
  onPreview: (next: StrataDoc) => void;
  setParam: (id: string, value: number) => void;
  commit: () => void;
}) {
  const raw = st.stops ?? DEFAULT_STOPS;
  // 拖动过程中用本地数组顶住，避免每次预览都重排导致指针跟丢
  const [live, setLive] = useState<GradientStop[] | null>(null);
  const stops = live ?? [...raw].sort((a, b) => a.at - b.at);
  const [sel, setSel] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<number | null>(null);
  const freshRef = useRef<number | null>(null);

  const preview = (next: GradientStop[]) => {
    setLive(next);
    onPreview(setAdjust(doc, layer.id, { ...st, stops: next }));
  };

  const commit = (next: GradientStop[], label: string = zh.layers.adjustParams) => {
    setLive(null);
    onChange(
      setAdjust(doc, layer.id, { ...st, stops: [...next].sort((a, b) => a.at - b.at) }),
      label,
    );
  };

  const atOf = (e: { clientX: number }) => {
    const el = barRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = atOf(e);
    let found = -1;
    let bestD = 0.06;
    stops.forEach((s, i) => {
      const d = Math.abs(s.at - at);
      if (d < bestD) {
        bestD = d;
        found = i;
      }
    });
    let next: GradientStop[];
    let idx: number;
    if (found >= 0) {
      next = stops.map((s) => ({ ...s }));
      idx = found;
      freshRef.current = null;
    } else {
      const fresh: GradientStop = { at, color: sampleColor(stops, at) };
      next = [...stops.map((s) => ({ ...s })), fresh];
      idx = next.indexOf(fresh);
      freshRef.current = idx;
    }
    dragRef.current = idx;
    setSel(idx);
    capturePointer(e.currentTarget, e.pointerId);
    preview(next);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const idx = dragRef.current;
    if (idx === null) return;
    const next = stops.map((s) => ({ ...s }));
    const s = next[idx];
    if (!s) return;
    s.at = atOf(e);
    preview(next);
  };

  const onUp = () => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    freshRef.current = null;
    commit(stops);
  };

  const onDbl = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = atOf(e);
    let found = -1;
    let bestD = 0.06;
    stops.forEach((s, i) => {
      const d = Math.abs(s.at - at);
      if (d < bestD) {
        bestD = d;
        found = i;
      }
    });
    // 至少留两个色标，刚加的那个也不删
    if (found < 0 || stops.length <= 2 || found === freshRef.current) return;
    const next = stops.filter((_, i) => i !== found).map((s) => ({ ...s }));
    setSel(Math.max(0, Math.min(found, next.length - 1)));
    commit(next);
  };

  const current = stops[Math.min(sel, stops.length - 1)];
  const ramp = stops.map((s) => `${s.color} ${(s.at * 100).toFixed(1)}%`).join(", ");

  const presetIdx = Math.max(0, Math.min(GRADIENT_PRESETS.length - 1, Math.round(st.params.preset ?? 0)));
  const ditherOn = (st.params.dither ?? 0) > 0.5;
  const method = Math.max(0, Math.min(2, Math.round(st.params.method ?? 0)));

  return (
    <div className="ly-grad">
      <div className="ly-prop">
        <span className="ly-prop-label">{zh.dialog.gmPreset}</span>
        <select
          className="ly-select"
          value={presetIdx}
          onChange={(e) => {
            const idx = Number(e.target.value);
            // 预设真改色标 + preset 参数，预览与落库同源
            const nextStops = cloneStops(GRADIENT_PRESETS[idx].stops);
            setLive(nextStops);
            onPreview(setAdjust(doc, layer.id, { ...st, stops: nextStops, params: { ...st.params, preset: idx } }));
            onChange(setAdjust(doc, layer.id, { ...st, stops: [...nextStops].sort((a, b) => a.at - b.at), params: { ...st.params, preset: idx } }), zh.dialog.gmPreset);
          }}
        >
          {GRADIENT_PRESETS.map((presetItem, i) => (
            <option key={presetItem.id} value={i}>{GM_PRESET_LABELS[presetItem.id] ?? presetItem.label}</option>
          ))}
        </select>
      </div>
      <div className="ly-prop">
        <span className="ly-prop-label">{zh.dialog.gmMethod}</span>
        <select
          className="ly-select"
          value={method}
          onChange={(e) => { setParam("method", Number(e.target.value)); commitParams(); }}
        >
          <option value={0}>{zh.dialog.gmMethodPerceptual}</option>
          <option value={1}>{zh.dialog.gmMethodLinear}</option>
          <option value={2}>{zh.dialog.gmMethodMax}</option>
        </select>
      </div>
      <label className="ly-check">
        <input
          type="checkbox"
          checked={ditherOn}
          onChange={(e) => { setParam("dither", e.target.checked ? 1 : 0); commitParams(); }}
        />
        {zh.dialog.gmDither}
      </label>
      <div
        className="ly-grad-bar"
        ref={barRef}
        style={{ backgroundImage: `linear-gradient(90deg, ${ramp})` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDbl}
      >
        {stops.map((s, i) => (
          <span
            key={`${i}-${s.at}`}
            className={i === Math.min(sel, stops.length - 1) ? "ly-grad-stop is-on" : "ly-grad-stop"}
            style={{ left: `${s.at * 100}%`, background: s.color }}
          />
        ))}
      </div>

      <div className="ly-prop">
        <span className="ly-prop-label">{zh.layers.gradientStop}</span>
        <ColorChip
          className="ly-color"
          label={zh.layers.gradientStop}
          hex={current?.color ?? "#000000"}
          onChange={(hex) => {
            const i = Math.min(sel, stops.length - 1);
            preview(stops.map((s, k) => (k === i ? { ...s, color: hex } : { ...s })));
          }}
          onCommit={() => commit(stops)}
        />
        <span className="ly-opacity">{((current?.at ?? 0) * 100).toFixed(0)}%</span>
        <button
          type="button"
          className="ly-mini"
          title={zh.layers.gradientReverse}
          onClick={() => commit(stops.map((s) => ({ ...s, at: 1 - s.at })))}
        >
          ⇄
        </button>
        <button
          type="button"
          className="ly-mini"
          title={zh.layers.adjustReset}
          onClick={() => commit(DEFAULT_STOPS.map((s) => ({ ...s })), zh.layers.gradientReset)}
        >
          ↺
        </button>
      </div>

      <span className="ly-hint">{zh.layers.gradientHint}</span>
    </div>
  );
}


/* ---------------- 一行 ---------------- */

interface RowProps {
  doc: StrataDoc;
  layer: StrataLayer;
  on: boolean;
  /** 嵌套深度，用来算左边缩进 */
  depth: number;
  /** 仅组有意义：子树是否收起 */
  collapsed: boolean;
  onToggleCollapse: () => void;
  onChange: (next: StrataDoc, label: string) => void;
  onSelectLayer: (layerId: string) => void;
  /** Ctrl / Shift 点行：多选图层（移动、对齐等一起处理） */
  onSelectMulti?: (layerId: string, range: boolean) => void;
  /** 行右键 / 蒙版缩略图右键（菜单浮层统一在 EditorShell） */
  onContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  onMaskContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
  /** 双击行 → 智能对象开「编辑源内容」，其余开图层样式对话框（PS 习惯） */
  onDoubleClick?: (layerId: string) => void;
  /** 智能滤镜行操作（眼睛/复制/删除/混合选项），index 是栈内下标 */
  onSmartFilterOp?: (
    op: "toggle" | "dup" | "del" | "blend",
    index: number,
    opts?: { blend?: BlendId; opacity?: number },
  ) => void;
}

/** 单条智能滤镜的行内混合选项编辑器：模式 + 不透明度，改一下就真渲染。 */
function SmartFilterList({
  layer,
  onOp,
}: {
  layer: StrataLayer;
  onOp?: NonNullable<RowProps["onSmartFilterOp"]>;
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const stack = layer.smartFilters ?? [];
  if (!stack.length || !onOp) return null;
  // 渲染顺序：PS 面板里最后应用的滤镜显示在最上面（栈顶朝上）
  const shown = stack.map((f, i) => ({ f, i })).reverse();
  return (
    <div className="ly-sf-list" role="group" aria-label={zh.layers.sfTitle}>
      {shown.map(({ f, i }) => {
        const label = filterDef(f.id)?.label ?? f.id;
        return (
          <div className="ly-sf-row" key={`${f.id}-${i}`}>
            <button
              type="button"
              className={f.enabled ? "ly-eye" : "ly-eye is-off"}
              title={f.enabled ? zh.layers.visible : zh.layers.hidden}
              aria-pressed={f.enabled}
              onClick={(e) => {
                e.stopPropagation();
                onOp("toggle", i);
              }}
            >
              <EyeIcon open={f.enabled} />
            </button>
            <span className="ly-sf-name" title={zh.layers.sfEditBlend}>
              {label}
            </span>
            <button type="button" className="ly-sf-btn" title={zh.layers.sfEditBlend}
              onClick={(e) => { e.stopPropagation(); setOpenIdx(openIdx === i ? null : i); }}>
              ⚙
            </button>
            <button type="button" className="ly-sf-btn" title={zh.layers.sfDup}
              onClick={(e) => { e.stopPropagation(); onOp("dup", i); }}>
              ⧉
            </button>
            <button type="button" className="ly-sf-btn" title={zh.layers.sfDel}
              onClick={(e) => { e.stopPropagation(); onOp("del", i); }}>
              ✕
            </button>
            {openIdx === i && (
              <div className="ly-sf-blend" onClick={(e) => e.stopPropagation()}>
                <select
                  className="ly-select"
                  value={f.blend ?? "normal"}
                  onChange={(e) => onOp("blend", i, { blend: e.target.value as BlendId })}
                >
                  {BLEND_MODES.map((b) => (
                    <option key={b.id} value={b.id}>{b.label}</option>
                  ))}
                </select>
                <input
                  className="ly-sf-opacity"
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round((f.opacity ?? 1) * 100)}
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    onOp("blend", i, { opacity: v / 100 });
                  }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function LayerRow({
  doc,
  layer,
  on,
  depth,
  collapsed,
  onToggleCollapse,
  onChange,
  onSelectLayer,
  onSelectMulti,
  onContextMenu,
  onMaskContextMenu,
  onDoubleClick,
  onSmartFilterOp,
}: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(layer.name);
  const isGroup = layer.kind === "group";

  /** Ctrl+点击图层缩略图 = 把这一层的透明度载入为选区（PS 常用动作）。 */
  const loadThumbSelection = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mode = thumbnailSelectionMode(e);
    if (!mode || !onChange) return;
    e.stopPropagation();
    const shape = layerToSelection(doc, layer.id);
    if (!shape) return;
    onChange(
      setSelection(
        doc,
        mode === "new" ? shape : combineSelection(doc.selection, shape, mode),
      ),
      zh.panel.channelLoad,
    );
  };

  /** Ctrl+点击蒙版缩略图 = 把蒙版灰度载入为选区。 */
  const loadMaskSelection = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mode = thumbnailSelectionMode(e);
    if (!mode || !onChange || !layer.mask) return;
    e.stopPropagation();
    const shape = cloneSurface(layer.mask);
    onChange(
      setSelection(
        doc,
        mode === "new" ? shape : combineSelection(doc.selection, shape, mode),
      ),
      zh.panel.channelLoad,
    );
  };

  const commitName = () => {
    setEditing(false);
    const name = draft.trim();
    if (!name || name === layer.name) {
      setDraft(layer.name);
      return;
    }
    onChange(updateLayer(doc, layer.id, { name }), zh.menu.renameLayer);
  };

  return (
    <div
      className={`ly-row${on ? " is-on" : ""}${doc.selectedLayerIds?.includes(layer.id) ? " is-multi" : ""}`}
      role="option"
      aria-selected={on}
      aria-level={depth + 1}
      onClick={(e) => {
        if ((e.ctrlKey || e.metaKey || e.shiftKey) && onSelectMulti) {
          e.preventDefault();
          onSelectMulti(layer.id, e.shiftKey);
          return;
        }
        onSelectLayer(layer.id);
      }}
      onDoubleClick={() => onDoubleClick?.(layer.id)}
      onContextMenu={(e) => onContextMenu?.(e, layer.id)}
    >
      {/* 缩进靠一段可伸缩的空白，子层往右让一格，一眼看出归属 */}
      <span className="ly-indent" style={{ width: depth * 14 }} aria-hidden="true" />

      {isGroup ? (
        <button
          type="button"
          className="ly-caret"
          aria-expanded={!collapsed}
          title={collapsed ? zh.layers.groupExpand : zh.layers.groupCollapse}
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse();
          }}
        >
          <CaretIcon />
        </button>
      ) : (
        <span className="ly-caret is-empty" aria-hidden="true" />
      )}

      <button
        type="button"
        className={layer.visible ? "ly-eye" : "ly-eye is-off"}
        title={layer.visible ? zh.layers.visible : zh.layers.hidden}
        aria-pressed={layer.visible}
        onClick={(e) => {
          e.stopPropagation();
          onChange(
            updateLayer(doc, layer.id, { visible: !layer.visible }),
            zh.menu.toggleVisible,
          );
        }}
      >
        <EyeIcon open={layer.visible} />
      </button>

      <LayerThumb
        layer={layer}
        doc={doc}
        onChange={onChange}
        onLoadSelection={loadThumbSelection}
      />

      {layer.mask && (
        <button
          type="button"
          className={layer.maskLinked === false ? "ly-mask-link is-off" : "ly-mask-link"}
          title={layer.maskLinked === false ? zh.layers.maskLink : zh.layers.maskUnlink}
          aria-label={layer.maskLinked === false ? zh.layers.maskLink : zh.layers.maskUnlink}
          onClick={(e) => {
            e.stopPropagation();
            const linked = layer.maskLinked === false;
            onChange(
              updateLayer(doc, layer.id, { maskLinked: linked }),
              linked ? zh.layers.maskLink : zh.layers.maskUnlink,
            );
          }}
        >
          <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeWidth="1.4">
              <rect x="1" y="1.5" width="4" height="3" rx="0.7" />
              <rect x="7" y="11.5" width="4" height="3" rx="0.7" />
              <path d="M3 4.5v5a3 3 0 0 0 3 3" />
              {layer.maskLinked === false && <path d="M1 15 11 1" />}
            </g>
          </svg>
        </button>
      )}

      {layer.mask && (
        <MaskThumb
          layer={layer}
          doc={doc}
          onLoadSelection={loadMaskSelection}
          onContextMenu={onMaskContextMenu}
        />
      )}

      {layer.vectorMask && (
        <VectorMaskThumb layer={layer} doc={doc} onChange={onChange} />
      )}

      {editing ? (
        <input
          className="ly-name-input"
          value={draft}
          autoFocus
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitName();
            if (e.key === "Escape") {
              setDraft(layer.name);
              setEditing(false);
            }
          }}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <span
          className="ly-name"
          title={zh.layers.renameHint}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setDraft(layer.name);
            setEditing(true);
          }}
        >
          {layer.name}
        </span>
      )}

      {layer.clip && (
        <span className="ly-flag is-accent" title={zh.layers.clipHint}>
          ⊂
        </span>
      )}

      {layer.styles?.some((s) => s.enabled) && (
        <span className="ly-flag is-accent" title={zh.layers.style}>
          fx
        </span>
      )}

      {layer.locked && <span className="ly-flag">{zh.layers.locked}</span>}
      {layer.alphaLock && <span className="ly-flag is-accent">α</span>}

      {layer.kind === "pixel" && (
        <button
          type="button"
          className={layer.alphaLock ? "ly-lock ly-alpha is-on" : "ly-lock ly-alpha"}
          title={layer.alphaLock ? zh.layers.alphaUnlock : zh.layers.alphaLock}
          aria-label={layer.alphaLock ? zh.layers.alphaUnlock : zh.layers.alphaLock}
          aria-pressed={Boolean(layer.alphaLock)}
          onClick={(e) => {
            e.stopPropagation();
            onChange(
              updateLayer(doc, layer.id, { alphaLock: !layer.alphaLock }),
              layer.alphaLock ? zh.layers.alphaUnlock : zh.layers.alphaLock,
            );
          }}
        >
          α
        </button>
      )}

      <button
        type="button"
        className={layer.locked ? "ly-lock is-on" : "ly-lock"}
        title={layer.locked ? zh.layers.unlock : zh.layers.lock}
        aria-pressed={layer.locked}
        onClick={(e) => {
          e.stopPropagation();
          onChange(
            updateLayer(doc, layer.id, { locked: !layer.locked }),
            layer.locked ? zh.layers.unlock : zh.layers.lock,
          );
        }}
      >
        <LockIcon closed={layer.locked} />
      </button>
      {layer.smartFilters?.length ? <SmartFilterList layer={layer} onOp={onSmartFilterOp} /> : null}
    </div>
  );
}

/**
 * 图层缩略图。
 *
 * 直接画在 canvas 上而不是生成 dataURL：绘制过程中图层像素是原地改的，
 * 每次文档对象更新都重画一遍最省事，也不会攒下一堆 base64 字符串。
 *
 * 调整层与图层组都没有自己的像素（surface 只是 1×1 占位），画出来只会是
 * 一坨拉伸的噪点，所以各给一枚徽标。
 */
function LayerThumb({
  layer,
  doc,
  onChange,
  onLoadSelection,
}: {
  layer: StrataLayer;
  doc: StrataDoc;
  onChange?: (next: StrataDoc, label: string) => void;
  onLoadSelection?: (e: React.MouseEvent<HTMLCanvasElement>) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const kind = layer.kind;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (kind !== "pixel") return;
    const k = Math.min(c.width / doc.width, c.height / doc.height);
    const w = doc.width * k;
    const h = doc.height * k;
    ctx.drawImage(layer.surface, (c.width - w) / 2, (c.height - h) / 2, w, h);
    // 只跟「这一层的像素 / 文档尺寸」走：选区变化、别的图层改动都会换 doc 对象，
    // 以前会顺手把整列缩略图全部重画，图层一多就是无意义的主线程开销。
  }, [layer.surface, kind, doc.width, doc.height]);

  if (kind === "adjust") {
    return (
      <span className="ly-thumb ly-thumb-fx" title={zh.layers.adjust}>
        fx
      </span>
    );
  }
  if (kind === "group") {
    return (
      <span className="ly-thumb ly-thumb-group" title={zh.layers.groupHint}>
        <FolderIcon />
      </span>
    );
  }
  // 视频层不再只显示「当前帧一张」——展示真实分帧并允许点选跳帧
  if (isVideoLayer(layer) && layer.video.frames.length > 1 && onChange) {
    return <FrameThumbStrip layer={layer} doc={doc} onChange={onChange} />;
  }
  return (
    <canvas
      ref={ref}
      width={36}
      height={36}
      className="ly-thumb"
      title={`${zh.panel.channelLoad} · Ctrl+Click / Shift+ / Alt− / Shift+Alt∩`}
      onClick={onLoadSelection}
    />
  );
}

/** 视频层的分帧缩略图条：取样首尾 + 当前帧，点哪帧跳哪帧。 */
function FrameThumbStrip({
  layer,
  doc,
  onChange,
}: {
  layer: StrataLayer & { video: NonNullable<StrataLayer["video"]> };
  doc: StrataDoc;
  onChange: (next: StrataDoc, label: string) => void;
}) {
  const v = layer.video;
  const indices = useMemo(
    () => sampleFrameIndices(v.frames.length, v.index, 4),
    [v.frames.length, v.index],
  );
  return (
    <span className="ly-frames" title={zh.layers.frameThumb} role="group" aria-label={zh.layers.frameThumb}>
      {indices.map((idx) => (
        <button
          key={idx}
          type="button"
          className={idx === v.index ? "ly-frame is-on" : "ly-frame"}
          title={`${idx + 1} / ${v.frames.length}`}
          aria-pressed={idx === v.index}
          onClick={(e) => {
            e.stopPropagation();
            onChange(setFrameIndex(doc, layer.id, idx), zh.layers.frameThumb);
          }}
        >
          <FrameTile surface={v.frames[idx].surface} docW={doc.width} docH={doc.height} />
        </button>
      ))}
    </span>
  );
}

/** 单帧缩略图画布：按文档比例缩放，不做 dataURL，帧内容原地变了也能重画。 */
function FrameTile({ surface, docW, docH }: { surface: HTMLCanvasElement; docW: number; docH: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / Math.max(1, docW), c.height / Math.max(1, docH));
    const w = docW * k;
    const h = docH * k;
    ctx.drawImage(surface, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }, [surface, docW, docH]);
  return <canvas ref={ref} width={16} height={16} />;
}

/** 蒙版缩略图：alpha 直接当灰度画在白底上，所见即所得。 */
function MaskThumb({
  layer,
  doc,
  onLoadSelection,
  onContextMenu,
}: {
  layer: StrataLayer;
  doc: StrataDoc;
  onLoadSelection?: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onContextMenu?: (e: ReactMouseEvent, layerId: string) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    const m = layer.mask;
    if (!c || !m) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / doc.width, c.height / doc.height);
    const w = doc.width * k;
    const h = doc.height * k;
    const x = (c.width - w) / 2;
    const y = (c.height - h) / 2;
    // 先画黑底，再把蒙版按 alpha 叠上去，透明处自然呈现为黑。
    ctx.fillStyle = "#000000";
    ctx.fillRect(x, y, w, h);
    ctx.drawImage(m, x, y, w, h);
  }, [layer, doc]);

  return (
    <canvas
      ref={ref}
      width={36}
      height={36}
      className={layer.maskActive ? "ly-mask-thumb is-on" : "ly-mask-thumb is-off"}
      title={`${layer.maskActive ? zh.layers.maskOff : zh.layers.maskOn} · ${zh.panel.channelLoad} · Ctrl+Click`}
      onClick={onLoadSelection}
      onContextMenu={(e) => onContextMenu?.(e, layer.id)}
    />
  );
}

/**
 * 矢量蒙版缩略图：把路径按当前文档尺寸栅格成 36×36 预览。
 * 教程截图的核心交互：Shift+点击切换启用，停用时画红色 X。
 */
function VectorMaskThumb({
  layer,
  doc,
  onChange,
}: {
  layer: StrataLayer;
  doc: StrataDoc;
  onChange: (next: StrataDoc, label: string) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const vm = layer.vectorMask;
  const on = vm?.enabled !== false;
  useEffect(() => {
    const c = ref.current;
    if (!c || !vm) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.clearRect(0, 0, c.width, c.height);
    // 白底 + 路径 alpha 当灰度画（与像素蒙版缩略图观感一致）
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, c.width, c.height);
    const buf = rasterizeVectorMask({ ...vm, enabled: true, density: 100, feather: 0 }, doc.width, doc.height);
    if (!buf) return;
    const k = Math.min(c.width / doc.width, c.height / doc.height);
    ctx.drawImage(buf, 0, 0, doc.width, doc.height, 0, 0, doc.width * k, doc.height * k);
    // 路径轮廓描一遍蓝线，让矢量蒙版一眼可辨
    ctx.save();
    ctx.scale(k, k);
    ctx.strokeStyle = "#4a9eff";
    ctx.lineWidth = 2 / k;
    traceVectorPath(ctx, vm.points, vm.closed);
    for (const hole of vm.holes ?? []) traceVectorPath(ctx, hole, vm.closed, true);
    ctx.stroke();
    ctx.restore();
  }, [vm, doc.width, doc.height]);
  return (
    <button
      type="button"
      className={on ? "ly-vmask-thumb is-on" : "ly-vmask-thumb is-off"}
      title={on ? "矢量蒙版：双击编辑路径 · Shift+点击停用 · Ctrl+点击载入选区" : "矢量蒙版已停用：双击编辑路径 · Shift+点击启用 · Ctrl+点击载入选区"}
      aria-label={on ? "停用矢量蒙版" : "启用矢量蒙版"}
      onDoubleClick={(e) => {
        e.stopPropagation();
        window.dispatchEvent(
          new CustomEvent("strata:vm-edit", { detail: { layerId: layer.id } }),
        );
      }}
      onClick={(e) => {
        e.stopPropagation();
        // Ctrl/⌘+点击 = 把矢量蒙版轮廓载入为选区（PS 教程核心交互）
        const selMode = thumbnailSelectionMode(e);
        if (selMode) {
          if (!vm) return;
          const buf = rasterizeVectorMask({ ...vm, enabled: true }, doc.width, doc.height);
          if (!buf) return;
          const shape = cloneSurface(buf);
          onChange(
            setSelection(
              doc,
              selMode === "new" ? shape : combineSelection(doc.selection, shape, selMode),
            ),
            zh.panel.channelLoad,
          );
          return;
        }
        if (!e.shiftKey) return;
        onChange(
          updateLayer(doc, layer.id, { vectorMask: { ...vm!, enabled: !on } }),
          on ? "停用矢量蒙版" : "启用矢量蒙版",
        );
      }}
    >
      <canvas ref={ref} width={36} height={36} />
      {!on && <span className="ly-vmask-off" aria-hidden="true">×</span>}
    </button>
  );
}

/* ---------------- 图标 ---------------- */

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="2.8" />
        {!open && <path d="M4 20 20 4" />}
      </g>
    </svg>
  );
}

function LockIcon({ closed }: { closed: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="4.5" y="10.5" width="15" height="9.5" rx="1.8" />
        {closed ? (
          <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
        ) : (
          <path d="M8 10.5V7.8a4 4 0 0 1 7.7-1.5" />
        )}
      </g>
    </svg>
  );
}

/** 组的折叠三角；展开时由 CSS 转 90°。 */
function CaretIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M4 2.5 8 6l-4 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 文件夹轮廓：图层组的通用符号。 */
function FoldIcon() {
  return (
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h3.7l1.6 2h9.7A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z" />
  );
}

/** 组缩略图上的徽标。 */
function FolderIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <FoldIcon />
      </g>
    </svg>
  );
}

/** 编组：文件夹里多一个加号。 */
function GroupIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <FoldIcon />
        <path d="M12 10.8v5.4M9.3 13.5h5.4" />
      </g>
    </svg>
  );
}

/** 取消编组：文件夹里多一个减号。 */
function UngroupIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <FoldIcon />
        <path d="M9.3 13.5h5.4" />
      </g>
    </svg>
  );
}

/* ------------------------------------------------- 通道页脚的图标 */

/** 统一 16×16 线性图标，与工具轨同一套笔触。 */
const icoProps = {
  width: 15,
  height: 15,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function IconReset() {
  return (
    <svg {...icoProps}>
      <path d="M13 8a5 5 0 1 1-1.6-3.7" />
      <path d="M13 2.6V5.4h-2.8" />
    </svg>
  );
}

function IconEye() {
  return (
    <svg {...icoProps}>
      <path d="M1.8 8s2.4-3.6 6.2-3.6S14.2 8 14.2 8s-2.4 3.6-6.2 3.6S1.8 8 1.8 8Z" />
      <circle cx="8" cy="8" r="1.8" />
    </svg>
  );
}

function IconSave() {
  return (
    <svg {...icoProps}>
      <path d="M3 2.8h7.2L13 5.6V13H3Z" />
      <path d="M8 5.2v4.2M6.2 7.8 8 9.6l1.8-1.8" />
    </svg>
  );
}

function IconMarquee() {
  return (
    <svg {...icoProps} strokeDasharray="2.6 2">
      <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="1.2" />
    </svg>
  );
}

function IconFill() {
  return (
    <svg {...icoProps}>
      <path d="M7.9 2.2 3 7.1a1.4 1.4 0 0 0 0 2l3.6 3.6a1.4 1.4 0 0 0 2 0l4.9-4.9z" />
      <path d="M12.6 10.6c.7 1 1 1.7 1 2.2a1 1 0 0 1-2 0c0-.5.3-1.2 1-2.2" />
    </svg>
  );
}

/** 矢量蒙版：方框里一条曲线，与 PS 路径面板的「蒙版」按钮同义 */
function IconVMask() {
  return (
    <svg {...icoProps}>
      <rect x="2.4" y="2.4" width="11.2" height="11.2" rx="1.4" strokeDasharray="2.4 1.8" />
      <path d="M4.6 10.2c1.6-3.4 3.2 1.6 4.8-1.2" />
    </svg>
  );
}

function IconStroke() {
  return (
    <svg {...icoProps}>
      <path d="M9.8 2.4 12 4.6 5.4 11.2 2.6 12l.8-2.8z" />
      <path d="M2.6 13.6h10.8" />
    </svg>
  );
}

function IconCalc() {
  return (
    <svg {...icoProps}>
      <circle cx="6" cy="8" r="3.4" />
      <circle cx="10" cy="8" r="3.4" />
    </svg>
  );
}

function IconDup() {
  return (
    <svg {...icoProps}>
      <rect x="2.6" y="2.6" width="7.4" height="7.4" rx="1.2" />
      <path d="M6 13.4h6.2a1.2 1.2 0 0 0 1.2-1.2V6" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg {...icoProps}>
      <path d="M2.8 4.4h10.4" />
      <path d="M6 4.4V2.8h4v1.6" />
      <path d="M4.2 4.4 4.9 13h6.2l.7-8.6" />
    </svg>
  );
}

function IconChevronUp() {
  return (
    <svg {...icoProps}>
      <path d="M4 9.6 8 5.6l4 4" />
    </svg>
  );
}

function IconChevronDown() {
  return (
    <svg {...icoProps}>
      <path d="M4 6.4 8 10.4l4-4" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg {...icoProps}>
      <path d="M8 3.4v9.2M3.4 8h9.2" />
    </svg>
  );
}

