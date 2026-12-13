/**
 * 滤镜库（PhotoCraft Filter Gallery 形态）。
 *
 * 与旧版「6 个效果单选 + 滑块」不同：现在是效果堆栈 ——
 * 左侧效果目录，往中间堆栈里加项，多个效果按顺序叠加；每项可显隐、重排、删除；
 * 右侧调选中项的参数。确定时整条堆栈一次落库成一条历史。
 *
 * 预览从打开那一刻的 base 快照重算整条堆栈，绝不在上一次预览上叠加。
 * 参数核心见 core/filterStack.ts（纯函数、可测），活动层 id 全程不变。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ADJUST_DEFS,
  adjustDef,
  newAdjustState,
  type AdjustId,
} from "../../core/layer";
import { applyFilterStack, moveItem, toggleItem, type FilterStackItem } from "../../core/filterStack";
import type { StrataDoc } from "../../core/document";
import { getPerfMode } from "../../engine/input/perfMode";
import { zh } from "../../i18n";
import { useBaseComposite, useComposedPreview } from "../hooks/useComposedPreview";
import { useDialogUndo } from "../hooks/useDialogUndo";
import DialogUndoButtons from "./DialogUndoButtons";
import DraggableModal from "./DraggableModal";
import FilterPreview from "./FilterPreview";
import MiniHistogram from "./MiniHistogram";
import NumericField from "./NumericField";
import "./FilterGallery.css";

interface Props {
  doc: StrataDoc;
  onPreview: (next: StrataDoc) => void;
  onApply: (next: StrataDoc) => void;
  onClose: () => void;
}

const FILTERS = ADJUST_DEFS.filter((d) => d.family === "effect");
let uidSeq = 0;
const nextUid = () => `fx-${++uidSeq}`;

/**
 * 滤镜库的预览缓存：整条堆栈在缩图上算，再拉伸回文档尺寸。
 *
 * 之前直接 `applyFilterStack(base, items)` 对 4K 活动层跑全分辨率，
 * 每次加一项 / 改一个参数都要重算几千万像素，低配机在打开滤镜库时
 * 就会先愣十几秒。预览只需要看效果方向，缩到 ~1100px 足够；
 * 确定时才重新跑全分辨率（见 apply）。
 */
const stackPreviewCanvases = new WeakMap<
  StrataDoc,
  { small: HTMLCanvasElement; big: HTMLCanvasElement }
>();

function previewFilterStack(
  base: StrataDoc,
  items: readonly FilterStackItem[],
): { doc: StrataDoc; applied: number } {
  const act = base.layers.find((l) => l.id === base.activeLayerId);
  if (!act || act.kind !== "pixel" || !act.surface) {
    return applyFilterStack(base, items);
  }
  const maxSide =
    getPerfMode() === "fast" ? 760 : getPerfMode() === "quality" ? 1300 : 1100;
  const s = Math.min(1, maxSide / Math.max(base.width, base.height));
  if (s >= 0.999) return applyFilterStack(base, items);

  const sw = Math.max(1, Math.round(base.width * s));
  const sh = Math.max(1, Math.round(base.height * s));
  const cached = stackPreviewCanvases.get(base);
  const small = cached?.small ?? document.createElement("canvas");
  if (small.width !== sw) small.width = sw;
  if (small.height !== sh) small.height = sh;
  const sc = small.getContext("2d");
  if (!sc) return applyFilterStack(base, items);
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.clearRect(0, 0, sw, sh);
  sc.imageSmoothingQuality = "medium";
  sc.drawImage(act.surface, 0, 0, sw, sh);

  const smallDoc: StrataDoc = {
    ...base,
    width: sw,
    height: sh,
    layers: base.layers.map((l) =>
      l.id === act.id ? { ...l, surface: small, mask: null } : l,
    ),
  };
  const res = applyFilterStack(smallDoc, items);
  if (!res.applied) return { doc: base, applied: 0 };
  const resLayer = res.doc.layers.find((l) => l.id === act.id);
  if (!resLayer?.surface) return res;

  const big = cached?.big ?? document.createElement("canvas");
  if (big.width !== base.width) big.width = base.width;
  if (big.height !== base.height) big.height = base.height;
  const bc = big.getContext("2d");
  if (!bc) return res;
  bc.setTransform(1, 0, 0, 1, 0, 0);
  bc.clearRect(0, 0, base.width, base.height);
  bc.imageSmoothingQuality = "medium";
  bc.drawImage(resLayer.surface, 0, 0, base.width, base.height);
  if (!cached) stackPreviewCanvases.set(base, { small, big });

  return {
    doc: {
      ...res.doc,
      width: base.width,
      height: base.height,
      layers: res.doc.layers.map((l) =>
        l.id === act.id ? { ...l, surface: big } : l,
      ),
    },
    applied: res.applied,
  };
}

export default function FilterGallery({ doc, onPreview, onApply, onClose }: Props) {
  const base = useRef(doc).current;
  /**
   * 历史只管效果堆栈本身；「当前选中哪一项」是视图状态，不进撤销栈 ——
   * 否则按一次 Ctrl+Z 先退选中项，用户会以为撤销坏了。
   */
  const {
    state: items,
    setState: setItems,
    beginGesture,
    endGesture,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useDialogUndo<FilterStackItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const preview = useMemo(
    () => previewFilterStack(base, items),
    [base, items],
  );
  const usable = items.some((i) => i.visible) && preview.applied > 0;

  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const closedRef = useRef(false);

  useEffect(() => {
    previewRef.current(preview.doc);
  }, [preview.doc]);

  /** 窗口内独立预览：整条效果堆栈的合成结果（尾随节流）。 */
  const { canvas: previewCanvas, version: previewVersion } = useComposedPreview(preview.doc, 120);
  const baseCanvas = useBaseComposite(base);

  const cancel = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    previewRef.current(base);
    onClose();
  }, [base, onClose]);

  const apply = useCallback(() => {
    if (closedRef.current || !usable) return;
    closedRef.current = true;
    setApplying(true);
    // 先让「应用中…」画出来，再跑全分辨率；4K 上这一刀仍会占住主线程，
    // 但至少用户知道按钮点到了，不会以为界面死了。
    window.setTimeout(() => {
      const full = applyFilterStack(base, items);
      onApply(full.applied > 0 ? full.doc : base);
    }, 24);
  }, [usable, base, items, onApply]);

  const addEffect = (id: AdjustId) => {
    const item: FilterStackItem = { uid: nextUid(), id, params: newAdjustState(id).params, visible: true };
    setItems((prev) => [...prev, item]);
    setSelected(item.uid);
  };

  const selectedItem = items.find((i) => i.uid === selected) ?? null;
  const selDef = selectedItem ? adjustDef(selectedItem.id) : null;

  const setParam = (paramId: string, value: number) => {
    if (!selectedItem) return;
    setItems((prev) => prev.map((it) =>
      it.uid === selectedItem.uid ? { ...it, params: { ...it.params, [paramId]: value } } : it,
    ));
  };

  // 控件与按钮都要 stopPropagation，免得点它们时把「选中项」也一起换了
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <DraggableModal
      id="filterGallery"
      title={zh.dialog.filterTitle}
      badge={zh.dialog.fglBadge}
      onClose={cancel}
      width={1080}
      height={640}
      minWidth={920}
      minHeight={520}
      footer={
        <>
          <span className="fg-note">
            {usable
              ? zh.dialog.fglStacked.replace("{n}", String(items.filter((i) => i.visible).length))
              : zh.dialog.fglEmpty}
          </span>
          <DialogUndoButtons
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
          />
          <span className="fg-foot-spacer" />
          <button className="btn-ghost" onClick={cancel}>{zh.dialog.cancel}</button>
          <button className="btn-primary" onClick={apply} disabled={!usable || applying}>
            {applying ? "应用中…" : zh.dialog.confirm}
          </button>
        </>
      }
    >
      <div className="fgl">
        {/* 左：效果目录 */}
        <div className="fgl-catalog" role="listbox" aria-label={zh.dialog.filterTitle}>
          <div className="fgl-col-head">{zh.dialog.fglEffects}</div>
          {FILTERS.map((d) => (
            <button key={d.id} type="button" className="fg-item" onClick={() => addEffect(d.id)} title={`${zh.dialog.fglAdd} ${d.label}`}>
              <span className="fg-item-name">{d.label}</span>
              <span className="fg-item-sub">+ {zh.dialog.fglAdd}</span>
            </button>
          ))}
        </div>

        {/* 中左：窗口内独立预览 + 直方图 —— 看的是整条堆栈生效后的真合成结果 */}
        <div className="fgl-preview-pane">
          <div className="ad-pane-head">{zh.dialog.fpPreview}</div>
          <FilterPreview
            source={previewCanvas}
            compareSource={baseCanvas}
            docW={base.width}
            docH={base.height}
            version={previewVersion}
            height="100%"
          />
          <div className="ad-hist">
            <span className="ad-hist-label">{zh.dialog.fpHistogram}</span>
            <MiniHistogram source={previewCanvas} version={previewVersion} height={48} />
          </div>
        </div>

        {/* 中右：效果堆栈（自下而上叠加，与 PhotoCraft 一致） */}
        <div className="fgl-stack">
          <div className="fgl-col-head">
            <span>{zh.dialog.fglStack}</span>
            <span className="fgl-col-sub">{zh.dialog.fglItems.replace("{n}", String(items.length))}</span>
          </div>
          {items.length === 0 && <p className="fgl-empty">{zh.dialog.fglEmpty}</p>}
          <div className="fgl-stack-list">
            {items.map((it, i) => {
              const d = adjustDef(it.id);
              const on = it.uid === selected;
              return (
                <div
                  key={it.uid}
                  className={`fgl-card${on ? " is-on" : ""}${it.visible ? "" : " is-off"}`}
                  onClick={() => setSelected(it.uid)}
                  role="option"
                  aria-selected={on}
                >
                  <button
                    type="button"
                    className="fgl-eye"
                    title={it.visible ? zh.dialog.fglHide : zh.dialog.fglShow}
                    onClick={(e) => { stop(e); setItems(toggleItem(items, i)); }}
                  >
                    {it.visible ? "◉" : "○"}
                  </button>
                  <div className="fgl-card-main">
                    <span className="fgl-card-name">{d.label}</span>
                    <span className="fgl-card-sub">{zh.dialog.fglItems.replace("{n}", String(i + 1))} · {d.params.length} {zh.dialog.fpParams}</span>
                  </div>
                  <div className="fgl-card-ops">
                    <button type="button" title={zh.dialog.fglUp} disabled={i === 0}
                      onClick={(e) => { stop(e); setItems(moveItem(items, i, i - 1)); }}>↑</button>
                    <button type="button" title={zh.dialog.fglDown} disabled={i === items.length - 1}
                      onClick={(e) => { stop(e); setItems(moveItem(items, i, i + 1)); }}>↓</button>
                    <button type="button" title={zh.dialog.fglDelete}
                      onClick={(e) => {
                        stop(e);
                        setItems((prev) => prev.filter((x) => x.uid !== it.uid));
                        if (on) setSelected(null);
                      }}>×</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 右：选中项参数 */}
        <div className="fgl-params">
          <div className="fgl-col-head">{selDef ? selDef.label : zh.dialog.fpParams}</div>
          {!selectedItem && <p className="fgl-empty">{zh.dialog.fglPick}</p>}
          {selectedItem && selDef && (
            <div className="fg-body">
              {selDef.params.map((p) => {
                const v = selectedItem.params[p.id] ?? p.def;
                if (p.choices) {
                  return (
                    <label className="fg-field" key={p.id}>
                      <span className="fg-field-head">
                        <b>{p.label}</b>
                      </span>
                      <select
                        className="fg-select"
                        value={v}
                        aria-label={p.label}
                        onChange={(e) => setParam(p.id, Number(e.currentTarget.value))}
                      >
                        {p.choices.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                }
                return (
                  <label className="fg-field" key={p.id}>
                    <span className="fg-field-head">
                      <NumericField
                        label={p.label}
                        value={v}
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        dec={p.dec}
                        unit={p.unit}
                        onChange={(nv) => setParam(p.id, nv)}
                        onGestureStart={beginGesture}
                        onGestureEnd={endGesture}
                      />
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </DraggableModal>
  );
}
