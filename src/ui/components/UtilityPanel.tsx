/**
 * 辅助面板（窗口 > 面板 里那些独立小面板）。
 *
 * 一个组件、按 kind 渲染不同内容 —— 与 ImageOpsDialog 同一套思路：
 * 这些小面板都是「看一列表 / 点一下就作用到文档」，拆成十几个文件只会更难找。
 *
 * 原则不变：**能做真的就做真的**。
 * - 信息 / 测量记录 / 注释 / 色板 / 样式 / 图案 / 调整 / 渐变 / 形状 /
 *   图层复合 / 时间轴 / 修饰键 / 工具预设：都是真数据、真作用。
 * - 路径：Strata 没有独立矢量路径对象，界面里如实说明；
 *   动作面板是真录制器：录制的是 layerOps 里真实存在的文档操作。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { StrataDoc } from "../../core/document";
import ActionPanelAdvanced from "./ActionPanelAdvanced";
import { ADJUST_DEFS, STYLE_DEFS, createLayer } from "../../core/layer";
import {
  addAdjustLayer,
  addGradientFillLayer,
  addLayerStyle,
  addPatternFillLayer,
  applyLayerComp,
} from "../../core/layerOps";
import { measureDocument } from "../../core/imageOps";
import { patternList } from "../../core/patterns";
import {
  deleteFrame,
  duplicateFrame,
  insertBlankFrame,
  isVideoLayer,
  setFrameIndex,
  setFrameRate,
  toggleKeyframe,
  videoSummary,
} from "../../core/videoLayer";
import type { OnionSettings } from "../../core/onionSkin";
import { TEXT_FAMILIES } from "../../engine/text";
import type { BrushSettings } from "../../engine/paint";
import {
  type ToolPreset,
  listToolPresets,
  removeToolPreset,
  saveToolPreset,
} from "../../engine/input/toolPresets";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import RangeInput from "./RangeInput";
import "./UtilityPanel.css";

export type PanelKind =
  | "info"
  | "measurementLog"
  | "notes"
  | "swatches"
  | "styles"
  | "patterns"
  | "adjustments"
  | "gradients"
  | "shapes"
  | "layerComps"
  | "timeline"
  | "modifierKeys"
  | "toolPresets"
  | "paths"
  | "actions"
  | "cloneSource"
  | "libraries"
  | "threeD";

interface Props {
  kind: PanelKind;
  doc: StrataDoc;
  /** 当前指针的文档坐标（信息面板用） */
  cursor?: { x: number; y: number };
  /** 仿制 / 修复的取样点（仿制源面板用） */
  cloneAnchor?: { x: number; y: number } | null;
  onCloneAnchor?: (p: { x: number; y: number } | null) => void;
  fg: string;
  onFg: (hex: string) => void;
  onApply: (next: StrataDoc, label: string) => void;
  /** 所有打开的文档（批处理源） */
  docs?: StrataDoc[];
  /** 批处理结果作为新文档打开 */
  onOpenDoc?: (doc: StrataDoc) => void;
  onClose: () => void;
  /** 洋葱皮是视图状态，不写进文档历史 */
  onion: OnionSettings;
  onOnion: (patch: Partial<OnionSettings>) => void;
  /** 工具预设面板用：当前工具 / 当前笔刷参数 / 两者切换入口 */
  tool?: string;
  brush?: BrushSettings;
  onToolChange?: (tool: string) => void;
  onBrush?: (patch: Partial<BrushSettings>) => void;
}

const TITLES: Record<PanelKind, string> = {
  info: "信息",
  measurementLog: "测量记录",
  notes: "注释",
  swatches: "色板",
  styles: "样式",
  patterns: "图案",
  adjustments: "调整",
  gradients: "渐变",
  shapes: "形状",
  layerComps: "图层复合",
  timeline: "时间轴",
  modifierKeys: "修饰键",
  toolPresets: "工具预设",
  paths: "路径",
  actions: "动作",
  cloneSource: "仿制源",
  libraries: "库",
  threeD: "3D",
};

/** 内置色板：中性阶 + 品牌蓝 + 常用纯色。 */
const SWATCHES = [
  "#000000", "#1f1f24", "#3d3d44", "#5c5c66", "#8a8a95", "#b8b8c2", "#dcdce2", "#ffffff",
  "#cf4038", "#e2766f", "#e8a33d", "#f0c75e", "#4f9e58", "#7ac07f", "#2f6fd0", "#6fc0ff",
  "#7a6ff0", "#b18cff", "#0f766e", "#14b8a6",
];

/** 渐变预设（两端色 + 角度）。 */
const GRADIENTS: { label: string; from: string; to: string; angle: number }[] = [
  { label: "黑 → 白", from: "#000000", to: "#ffffff", angle: 90 },
  { label: "白 → 黑", from: "#ffffff", to: "#000000", angle: 90 },
  { label: "品牌蓝", from: "#6fc0ff", to: "#1e4a8a", angle: 135 },
  { label: "暖阳", from: "#ffd88a", to: "#e2766f", angle: 120 },
  { label: "青绿", from: "#a8f0e0", to: "#0f766e", angle: 90 },
];

/** 工具预设：工具 + 常用参数，点一下就切回去。 */
const TOOL_PRESETS: { label: string; tool: string }[] = [
  { label: "移动", tool: "move" },
  { label: "矩形选框", tool: "marquee" },
  { label: "套索", tool: "lasso" },
  { label: "魔棒", tool: "wand" },
  { label: "画笔", tool: "brush" },
  { label: "橡皮", tool: "eraser" },
  { label: "渐变", tool: "gradient" },
  { label: "仿制图章", tool: "clone" },
  { label: "减淡", tool: "dodge" },
  { label: "文字", tool: "text" },
  { label: "标尺", tool: "ruler" },
  { label: "计数", tool: "count" },
];

/** 修饰键速查（静态参考，按工具分组）。 */
const MODIFIERS: { tool: string; rows: [string, string][] }[] = [
  {
    tool: "选框类（矩形/椭圆/套索）",
    rows: [
      ["Shift + 拖动", "加到已有选区"],
      ["Alt + 拖动", "从已有选区减去"],
      ["Shift + Alt", "只保留交集"],
      ["Shift（松手前）", "约束为正方形 / 正圆"],
    ],
  },
  {
    tool: "画笔 / 橡皮",
    rows: [
      ["Alt + 单击", "临时吸管取色"],
      ["[ / ]", "减小 / 增大笔刷"],
      ["Shift + 单击", "从上一落点连直线"],
    ],
  },
  {
    tool: "自由变换（Ctrl + T）",
    rows: [
      ["Shift", "等比缩放"],
      ["Alt", "以中心为基准"],
      ["拖动角外", "旋转"],
    ],
  },
  {
    tool: "画布",
    rows: [
      ["空格 + 拖动", "平移视图"],
      ["Ctrl + +/-", "放大 / 缩小"],
      ["Ctrl + 0", "适应窗口"],
    ],
  },
];

/** 会读画笔参数的工具（工具预设里存笔刷快照的范围） */
const USES_BRUSH = new Set([
  "brush",
  "eraser",
  "smudge",
  "mixerBrush",
  "clone",
  "patternStamp",
  "historyBrush",
  "dodge",
  "burn",
  "sponge",
  "heal",
  "spotHeal",
]);

/** 帧缩略图：直接把帧画布缩绘到小画布，不缓存假图。 */
function FrameThumb({ frame }: { frame: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(frame, 0, 0, c.width, c.height);
  }, [frame]);
  return <canvas ref={ref} width={56} height={40} className="util-frame-thumb" />;
}


/* ---------------------------------------------------------------- 动作面板 */

/* ---------------------------------------------------------------- 动作面板 */
/* 高级动作面板（组/按钮模式/对话框/回放/.atn/批处理）独立在 ActionPanelAdvanced。 */

/** 库面板：本地素材（数据 URL）持久化，随点随置入当前文档。 */
type LibItem = { id: string; name: string; data: string; w: number; h: number };
const LIB_KEY = "strata.libraries.v1";

function readLib(): LibItem[] {
  try {
    const raw = localStorage.getItem(LIB_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (x): x is LibItem =>
        Boolean(x) &&
        typeof (x as LibItem).data === "string" &&
        typeof (x as LibItem).name === "string",
    ).slice(0, 40);
  } catch {
    return [];
  }
}

export default function UtilityPanel({
  kind,
  doc,
  cursor,
  cloneAnchor,
  onCloneAnchor,
  fg,
  onFg,
  onApply,
  docs,
  onOpenDoc,
  onClose,
  onion,
  onOnion,
  tool,
  brush,
  onToolChange,
  onBrush,
}: Props) {
  const [note, setNote] = useState(doc.note ?? "");
  const [compName, setCompName] = useState("");
  const [tpName, setTpName] = useState("");
  const [tpList, setTpList] = useState<ToolPreset[]>(() => listToolPresets());
  const [lib, setLib] = useState<LibItem[]>(() => readLib());
  useEffect(() => {
    if (kind !== "toolPresets") return;
    setTpList(listToolPresets());
    const sync = () => setTpList(listToolPresets());
    window.addEventListener("strata:tool-presets", sync);
    return () => window.removeEventListener("strata:tool-presets", sync);
  }, [kind]);

  const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
  const rows = useMemo(() => (kind === "measurementLog" ? measureDocument(doc) : []), [doc, kind]);
  const patterns = useMemo(() => (kind === "patterns" ? patternList() : []), [kind]);

  const body = () => {
    switch (kind) {
      case "info":
        return (
          <table className="util-table">
            <tbody>
              <tr>
                <td>文档</td>
                <td>
                  {doc.width} × {doc.height} px · {doc.dpi ?? 72} dpi
                </td>
              </tr>
              <tr>
                <td>指针</td>
                <td>{cursor ? `${Math.round(cursor.x)}, ${Math.round(cursor.y)}` : "—"}</td>
              </tr>
              <tr>
                <td>图层</td>
                <td>
                  {layer?.name ?? "—"}（{doc.layers.length} 层）
                </td>
              </tr>
              <tr>
                <td>选区</td>
                <td>{doc.selection ? "有" : "无"}</td>
              </tr>
              <tr>
                <td>前景色</td>
                <td>
                  <span className="util-dot" style={{ background: fg }} /> {fg.toUpperCase()}
                </td>
              </tr>
              <tr>
                <td>颜色模式</td>
                <td>{doc.colorMode ?? "rgb"}</td>
              </tr>
            </tbody>
          </table>
        );
      case "measurementLog":
        return rows.length === 0 ? (
          <p className="isz-hint">先建立选区或选中一个有内容的图层。</p>
        ) : (
          <table className="util-table">
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case "notes":
        return (
          <>
            {!note && <p className="isz-hint">{zh.hint.notesEmpty}</p>}
            {note && <p className="isz-hint">{zh.hint.notesExisting}</p>}
            <textarea
              rows={6}
              style={{ width: "100%", resize: "vertical" }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="isz-row" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onApply({ ...doc, note }, zh.hint.notesSave)}
              >
                {zh.hint.notesSave}
              </button>
            </div>
          </>
        );
      case "swatches":
        return (
          <>
            <p className="isz-hint">点色块设为前景色。</p>
            <div className="util-grid">
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="util-swatch"
                  style={{ background: c }}
                  title={c}
                  onClick={() => onFg(c)}
                />
              ))}
            </div>
          </>
        );
      case "styles":
        return (
          <>
            <p className="isz-hint">
              给「{layer?.name ?? "—"}」加图层样式（点一下即添加，可在图层属性里细调）。
            </p>
            <div className="util-list">
              {STYLE_DEFS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => onApply(addLayerStyle(doc, d.id), `添加样式：${d.label}`)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </>
        );
      case "patterns":
        return (
          <>
            <p className="isz-hint">
              共 {patterns.length} 个图案。用「编辑 &gt; 定义图案」把选区存进来，点一下就铺一层。
            </p>
            {patterns.length === 0 ? (
              <p className="isz-hint">还没有图案。</p>
            ) : (
              <div className="util-list">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => onApply(addPatternFillLayer(doc, fg, "#000000"), "图案填充层")}
                >
                  用最新图案建填充层
                </button>
                {patterns.map((p) => (
                  <span key={p.id} className="util-chip">
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </>
        );
      case "adjustments":
        return (
          <>
            <p className="isz-hint">新建调整图层（非破坏，随时改）。</p>
            <div className="util-list">
              {ADJUST_DEFS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => onApply(addAdjustLayer(doc, d.id as never), `调整层：${d.label}`)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </>
        );
      case "gradients":
        return (
          <>
            <p className="isz-hint">点一下建一层渐变填充。</p>
            <div className="util-list">
              {GRADIENTS.map((g) => (
                <button
                  key={g.label}
                  type="button"
                  className="btn-ghost btn-sm"
                  style={{
                    background: `linear-gradient(${g.angle}deg, ${g.from}, ${g.to})`,
                    color: "#fff",
                    textShadow: "0 1px 2px rgba(0,0,0,.45)",
                  }}
                  onClick={() =>
                    onApply(addGradientFillLayer(doc, g.from, g.to, g.angle as never), `渐变：${g.label}`)
                  }
                >
                  {g.label}
                </button>
              ))}
            </div>
          </>
        );
      case "shapes":
        return (
          <>
            <p className="isz-hint">形状工具是参数化的：选好工具再到画布上拖。</p>
            <div className="util-list">
              {[
                ["shapeRect", "矩形"],
                ["shapeEllipse", "椭圆"],
                ["shapeLine", "直线"],
              ].map(([id, label]) => (
                <span key={id} className="util-chip">
                  {label}（U 切换）
                </span>
              ))}
            </div>
          </>
        );
      case "layerComps": {
        const comps = doc.layerComps ?? [];
        return (
          <>
            <p className="isz-hint">{zh.panel.compHint}</p>
            <div className="isz-row">
              <input
                type="text"
                placeholder={zh.panel.compNamePlaceholder}
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => {
                  const name = compName.trim() || `${zh.panel.compDefaultName} ${comps.length + 1}`;
                  const visible: Record<string, boolean> = {};
                  const appearance: NonNullable<StrataDoc["layerComps"]>[number]["appearance"] = {};
                  for (const l of doc.layers) {
                    visible[l.id] = l.visible;
                    appearance[l.id] = { blend: l.blend, opacity: l.opacity, styles: l.styles };
                  }
                  onApply(
                    {
                      ...doc,
                      layerComps: [
                        ...comps.filter((c) => c.name !== name),
                        { name, visible, order: doc.layers.map((l) => l.id), appearance },
                      ],
                    },
                    zh.panel.compSave,
                  );
                  setCompName("");
                }}
              >
                {zh.panel.compSave}
              </button>
            </div>
            {comps.map((c) => (
              <div className="util-row" key={c.name}>
                <span>{c.name}</span>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() =>
                    onApply(
                      applyLayerComp(doc, c),
                      `${zh.panel.compApply}：${c.name}`,
                    )
                  }
                >
                  {zh.panel.compApply}
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() =>
                    onApply(
                      { ...doc, layerComps: comps.filter((x) => x.name !== c.name) },
                      zh.panel.compDelete,
                    )
                  }
                >
                  {zh.panel.compDelete}
                </button>
              </div>
            ))}
          </>
        );
      }
      case "timeline": {
        const vl = isVideoLayer(layer) ? layer : null;
        if (!vl) return <p className="isz-hint">{zh.onion.noVideo}</p>;
        const v = vl.video;
        return (
          <>
            <p className="isz-hint">{videoSummary(vl as never)}</p>
            <div className="util-timeline">
              {v.frames.map((f, i) => (
                <button
                  key={i}
                  type="button"
                  className={`util-frame${i === v.index ? " is-on" : ""}${f.key ? " is-key" : ""}`}
                  onClick={() => onApply(setFrameIndex(doc, vl.id, i), `跳到第 ${i + 1} 帧`)}
                  title={f.key ? zh.onion.keyframe : undefined}
                >
                  <FrameThumb frame={f.surface} />
                  <span>
                    {i + 1}
                    {f.key ? " ◆" : ""}
                  </span>
                </button>
              ))}
            </div>
            <div className="isz-row">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => onApply(insertBlankFrame(doc, vl.id), zh.onion.addFrame)}
              >
                {zh.onion.addFrame}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => onApply(duplicateFrame(doc, vl.id), zh.onion.dupFrame)}
              >
                {zh.onion.dupFrame}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={v.frames.length <= 1}
                onClick={() => onApply(deleteFrame(doc, vl.id), zh.onion.deleteFrame)}
              >
                {zh.onion.deleteFrame}
              </button>
              <button
                type="button"
                className={`btn-ghost btn-sm${v.frames[v.index].key ? " is-on" : ""}`}
                onClick={() => onApply(toggleKeyframe(doc, vl.id), zh.onion.keyframe)}
              >
                {zh.onion.keyframe}
              </button>
            </div>
            <label className="field">
              <span className="field-label">{zh.onion.fps}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={v.fps}
                  onChange={(e) => {
                    const fps = Number(e.target.value);
                    if (Number.isFinite(fps) && fps >= 1 && fps <= 60) {
                      onApply(setFrameRate(doc, vl.id, fps), zh.onion.fps);
                    }
                  }}
                />
              </span>
            </label>
            <h4 className="util-h">{zh.onion.title}</h4>
            <div className="isz-row">
              <label className="field">
                <span className="field-label">{zh.onion.enabled}</span>
                <input
                  type="checkbox"
                  checked={onion.enabled}
                  onChange={(e) => onOnion({ enabled: e.target.checked })}
                />
              </label>
              <label className="field">
                <span className="field-label">{zh.onion.keyframesOnly}</span>
                <input
                  type="checkbox"
                  checked={onion.keyframesOnly}
                  onChange={(e) => onOnion({ keyframesOnly: e.target.checked })}
                />
              </label>
            </div>
            <div className="isz-row">
              <label className="field">
                <span className="field-label">{zh.onion.prev}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={onion.prev}
                    onChange={(e) => onOnion({ prev: Number(e.target.value) || 0 })}
                  />
                </span>
              </label>
              <label className="field">
                <span className="field-label">{zh.onion.next}</span>
                <span className="field-input">
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={onion.next}
                    onChange={(e) => onOnion({ next: Number(e.target.value) || 0 })}
                  />
                </span>
              </label>
            </div>
            <label className="field">
              <span className="field-label">{zh.onion.opacity}</span>
              <span className="field-input">
                <RangeInput
                  min={0}
                  max={100}
                  value={onion.opacity}
                  aria-label={zh.onion.opacity}
                  onChange={(v) => onOnion({ opacity: v })}
                />
              </span>
            </label>
            <div className="isz-row">
              <label className="field">
                <span className="field-label">{zh.onion.colorPrev}</span>
                <input
                  type="color"
                  value={onion.colorPrev}
                  onChange={(e) => onOnion({ colorPrev: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">{zh.onion.colorNext}</span>
                <input
                  type="color"
                  value={onion.colorNext}
                  onChange={(e) => onOnion({ colorNext: e.target.value })}
                />
              </label>
            </div>
            <p className="isz-hint">{zh.onion.hint}</p>
          </>
        );
      }
      case "modifierKeys":
        return (
          <>
            {MODIFIERS.map((g) => (
              <section key={g.tool} style={{ marginBottom: 12 }}>
                <h4 className="util-h">{g.tool}</h4>
                <table className="util-table">
                  <tbody>
                    {g.rows.map(([k, v]) => (
                      <tr key={k}>
                        <td style={{ width: "42%" }}>{k}</td>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </>
        );
      case "toolPresets":
        return (
          <>
            <p className="isz-hint">
              点一下就切到那个工具（<b>工具预设</b> 还能连笔刷参数一起换）。存好的预设跨会话保留。
            </p>
            <div className="tp-save">
              <input
                className="tp-input"
                value={tpName}
                placeholder="预设名，如「粉笔擦」"
                aria-label="工具预设名称"
                onChange={(e) => setTpName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (!onToolChange || !tool) return;
                  const brushOk = !!(brush && USES_BRUSH.has(tool));
                  const p = saveToolPreset(tpName, tool, brushOk ? (brush as BrushSettings) : null);
                  if (p) {
                    setTpName("");
                    setTpList(listToolPresets());
                  }
                }}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                title={tool ? `保存「${tool}」当前参数为预设` : "先选一个工具"}
                onClick={() => {
                  if (!tool) return;
                  const brushOk = !!(brush && USES_BRUSH.has(tool));
                  const p = saveToolPreset(tpName || "新预设", tool, brushOk ? (brush as BrushSettings) : null);
                  if (p) {
                    setTpName("");
                    setTpList(listToolPresets());
                  }
                }}
              >
                存为预设
              </button>
            </div>
            {tpList.length > 0 && (
              <div className="util-list">
                {tpList.map((p) => (
                  <span className="tp-chip" key={p.id}>
                    <button
                      type="button"
                      className="tp-apply"
                      title={`切到 ${p.tool}${p.brush ? " 并应用保存的笔刷参数" : ""}`}
                      onClick={() => {
                        onToolChange?.(p.tool);
                        if (p.brush) onBrush?.(p.brush);
                      }}
                    >
                      {p.label}
                    </button>
                    <button
                      type="button"
                      className="tp-del"
                      title="删除"
                      aria-label={`删除 ${p.label}`}
                      onClick={() => {
                        removeToolPreset(p.id);
                        setTpList(listToolPresets());
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <p className="isz-hint">内置常用工具：</p>
            <div className="util-list">
              {TOOL_PRESETS.map((p) => (
                <span
                  key={p.tool}
                  className={`util-chip${p.tool === tool ? " is-on" : ""}`}
                  role="button"
                  tabIndex={0}
                  title={`切到「${p.label}」`}
                  onClick={() => onToolChange?.(p.tool)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onToolChange?.(p.tool);
                    }
                  }}
                >
                  {p.label}
                </span>
              ))}
            </div>
            <p className="isz-hint">字体族（文字工具）：{TEXT_FAMILIES.map((f) => f.label).join(" / ")}</p>
          </>
        );
      case "cloneSource": {
        const ax = cloneAnchor?.x ?? 0;
        const ay = cloneAnchor?.y ?? 0;
        const set = (x: number, y: number): void => onCloneAnchor?.({ x, y });
        return (
          <>
            <p className="isz-hint">
              仿制图章 / 污点修复的取样点。在画布上按住 <kbd>Alt</kbd> 单击也能直接定；
              这里可以精确输入，或者按偏移量挪。
            </p>
            <table className="util-table">
              <tbody>
                <tr>
                  <td>当前取样点</td>
                  <td>{cloneAnchor ? `${Math.round(ax)}, ${Math.round(ay)}` : "未设定"}</td>
                </tr>
              </tbody>
            </table>
            <div className="isz-row">
              <label className="field">
                <span className="field-label">X</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={Math.round(ax)}
                    onChange={(e) => set(Number(e.target.value) || 0, ay)}
                  />
                </span>
              </label>
              <label className="field">
                <span className="field-label">Y</span>
                <span className="field-input">
                  <input
                    type="number"
                    value={Math.round(ay)}
                    onChange={(e) => set(ax, Number(e.target.value) || 0)}
                  />
                </span>
              </label>
            </div>
            <p className="isz-hint">按偏移量移动取样点：</p>
            <div className="util-list">
              {(
                [
                  ["↑ 上 50", 0, -50],
                  ["↓ 下 50", 0, 50],
                  ["← 左 50", -50, 0],
                  ["→ 右 50", 50, 0],
                  ["居中", doc.width / 2, doc.height / 2],
                  ["左上角", 0, 0],
                ] as [string, number, number][]
              ).map(([label, dx, dy]) => (
                <button
                  key={label}
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() =>
                    label === "居中" || label === "左上角"
                      ? set(dx, dy)
                      : set(ax + dx, ay + dy)
                  }
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => onCloneAnchor?.(null)}
              >
                清除取样点
              </button>
            </div>
          </>
        );
      }
      case "paths":
        return (
          <p className="isz-hint">
            路径面板在右侧「图层 / 通道 / 路径」页签里：可存储工作路径、从选区生成路径，
            也能填充、描边、载入选区，或把路径用成矢量蒙版。这里不再重复列一份。
          </p>
        );
      case "actions":
        return (
          <ActionPanelAdvanced
            doc={doc}
            docs={docs}
            onApply={onApply}
            onOpenDoc={onOpenDoc}
          />
        );
      case "libraries": {
        const saveActive = () => {
          if (!layer) return;
          const c = document.createElement("canvas");
          c.width = layer.surface.width;
          c.height = layer.surface.height;
          const ctx = c.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(layer.surface, 0, 0);
          const data = c.toDataURL("image/webp", 0.92);
          const next: LibItem[] = [
            { id: `lib-${Date.now()}`, name: layer.name, data, w: c.width, h: c.height },
            ...lib,
          ].slice(0, 40);
          setLib(next);
          try {
            localStorage.setItem(LIB_KEY, JSON.stringify(next));
          } catch {
            /* 超出配额时仍保留会话内列表 */
          }
        };
        const place = (it: LibItem) => {
          const img = new Image();
          img.onload = () => {
            const nl = createLayer(doc.width, doc.height, it.name);
            const ctx = nl.surface.getContext("2d");
            if (ctx) {
              const k = Math.min(doc.width / img.width, doc.height / img.height, 1);
              ctx.drawImage(
                img,
                (doc.width - img.width * k) / 2,
                (doc.height - img.height * k) / 2,
                img.width * k,
                img.height * k,
              );
            }
            onApply(
              { ...doc, layers: [...doc.layers, nl], activeLayerId: nl.id, dirty: true },
              `从库置入：${it.name}`,
            );
          };
          img.src = it.data;
        };
        return (
          <>
            <p className="isz-hint">库里存的是本机素材（WebP 数据，最多 40 项），点缩略图直接置入当前文档。</p>
            <div className="isz-row">
              <button type="button" className="btn-ghost btn-sm" onClick={saveActive} disabled={!layer}>
                将当前图层存入库
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => {
                  setLib([]);
                  localStorage.removeItem(LIB_KEY);
                }}
              >
                清空
              </button>
            </div>
            <div className="lib-grid">
              {lib.map((it) => (
                <button
                  type="button"
                  className="lib-card"
                  key={it.id}
                  title={`${it.name} · ${it.w}×${it.h}`}
                  onClick={() => place(it)}
                >
                  <img src={it.data} alt={it.name} />
                  <span>{it.name}</span>
                </button>
              ))}
              {lib.length === 0 && <p className="isz-hint">库还是空的。选中一个图层，点上面的按钮存进来。</p>}
            </div>
          </>
        );
      }
      case "threeD": {
        const extrude = () => {
          if (!layer || layer.kind !== "pixel") return;
          const out = createLayer(doc.width, doc.height, `${layer.name} 3D 挤压`);
          const ctx = out.surface.getContext("2d");
          if (!ctx) return;
          for (let d = 14; d >= 1; d -= 1) {
            ctx.globalAlpha = 0.85;
            ctx.drawImage(layer.surface, d * 0.7, d);
          }
          ctx.globalAlpha = 1;
          ctx.drawImage(layer.surface, 0, 0);
          onApply(
            { ...doc, layers: [...doc.layers, out], activeLayerId: out.id, dirty: true },
            "3D 挤压",
          );
        };
        return (
          <>
            <p className="isz-hint">
              轻量 3D：把当前像素层向后偏移叠出一圈厚度，生成独立图层，原层不动。复杂建模请用 Blender。
            </p>
            <div className="isz-row">
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={extrude}
                disabled={!layer || layer.kind !== "pixel"}
              >
                生成 3D 挤压
              </button>
            </div>
            <table className="util-table">
              <tbody>
                <tr><th>深度</th><td>14 px</td></tr>
                <tr><th>方向</th><td>右下 45°</td></tr>
                <tr><th>输出</th><td>新像素图层</td></tr>
              </tbody>
            </table>
          </>
        );
      }
      default:
        return null;
    }
  };

  return (
    <DraggableModal id="utility-panel"
      title={TITLES[kind]}
      onClose={onClose}
      width={kind === "modifierKeys" ? 560 : 460}
      footer={
        <button type="button" className="btn-primary btn-sm" onClick={onClose}>
          {zh.preferences.done}
        </button>
      }
    >
      <div className="util-panel">{body()}</div>
    </DraggableModal>
  );
}
