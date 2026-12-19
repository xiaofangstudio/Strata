/**
 * 滤镜参数弹窗（试点框架的 UI 侧）。
 *
 * 与 FilterGallery 同一套实时预览模型：打开那一刻的文档作 base，滑块拖动
 * 中每帧重算预览（useMemo 直推 onPreview，不进历史），确定才落盘一条历史。
 * 列表按 模糊 / 锐化 / 杂色 / 像素化 分组，全部读 FilterDef 注册表。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FILTER_DEFS,
  filterDef,
  filterParams,
  type FilterDef,
  type FilterGroup,
} from "../../engine/filters/defs";
import { applyFilterToLayer, applyFilterToLayerAsync } from "../../core/filterOps";
import { currentPrefs } from "../../stores/prefs";
import { registerTextureMap, textureMapName } from "../../engine/filters/glass";
import type { StrataDoc } from "../../core/document";
import { zh } from "../../i18n";
import { useBaseComposite, useComposedPreview } from "../hooks/useComposedPreview";
import { useDialogUndo } from "../hooks/useDialogUndo";
import DialogUndoButtons from "./DialogUndoButtons";
import DraggableModal from "./DraggableModal";
import FilterPreview from "./FilterPreview";
import MiniHistogram from "./MiniHistogram";
import NumericField from "./NumericField";
import "./FilterGallery.css";
import "./FilterFxDialog.css";

/** 对话框自己的历史快照：当前滤镜 + 它的全部参数。 */
interface FxSettings {
  id: string;
  params: Record<string, number>;
}

interface Props {
  doc: StrataDoc;
  /** 从菜单进来时点名的滤镜 id */
  filterId: string;
  /** 拖动参数时的即时预览（不进历史） */
  onPreview: (next: StrataDoc) => void;
  /** 确定：把结果写进当前图层，进历史 */
  onApply: (next: StrataDoc) => void;
  onClose: () => void;
}

const GROUP_LABELS: Record<FilterGroup, string> = {
  blur: "模糊",
  blurGallery: "模糊画廊",
  sharpen: "锐化",
  noise: "杂色",
  pixelate: "像素化",
  distort: "扭曲",
  brushStrokes: "画笔描边",
  stylize: "风格化",
  sketch: "素描",
  texture: "纹理",
  artistic: "艺术效果",
  other: "其他",
  render: "渲染",
  video: "视频",
  retouch: "人像修图",
};

const GROUP_ORDER: FilterGroup[] = [
  "blur",
  "blurGallery",
  "sharpen",
  "noise",
  "pixelate",
  "distort",
  "stylize",
  "sketch",
  "texture",
  "artistic",
  "render",
  "other",
  "video",
];

/**
 * 每个参数窗复用小画布和放大画布。
 *
 * 拖动参数时每帧都要「缩图 → 滤镜 → 放回原尺寸」；如果每帧都新建一张 4K
 * 画布（约 33MB），一分钟就能反复分配几 GB，低配机直接开始换页。
 * base 在对话框生命周期内不变，所以按 base 缓存这两张画布，只重绘内容。
 */
const previewCanvases = new WeakMap<
  StrataDoc,
  { small: HTMLCanvasElement; big: HTMLCanvasElement }
>();

/**
 * 预览用的滤镜：**在小图上算，再放大回原尺寸**。
 *
 * 原来这里是 `applyFilterToLayer(base, ...)` 直接跑全分辨率 ——
 * 高斯模糊这类卷积在 24MP 上要好几百毫秒，而拖动时每帧都要跑一次，
 * 结果就是"拖一下、等半秒"。缩到 ~1100px 后成本降到几十分之一，
 * 放大回原尺寸只是一次 GPU 拉伸，几乎免费。
 *
 * 确认（onApply）时仍走全分辨率，所以最终结果不受影响；
 * 预览只是"形状对得上"，这正是调参数时需要的。
 */
export function previewFilter(base: StrataDoc, def: FilterDef, params: Record<string, number>): StrataDoc {
  // 预览边长取偏好设置里的档位：低 640 / 中 1024 / 高 1600（确认时才跑全分辨率）
  const q = currentPrefs().previewQuality;
  const maxSide = q === 0 ? 640 : q === 2 ? 1600 : 1024;
  const s = Math.min(1, maxSide / Math.max(base.width, base.height));
  const act = base.layers.find((l) => l.id === base.activeLayerId);
  if (s >= 0.999 || !act || act.kind !== "pixel" || !act.surface) {
    return applyFilterToLayer(base, def, params);
  }

  const sw = Math.max(1, Math.round(base.width * s));
  const sh = Math.max(1, Math.round(base.height * s));
  const cached = previewCanvases.get(base);
  const small = cached?.small ?? document.createElement("canvas");
  if (small.width !== sw) small.width = sw;
  if (small.height !== sh) small.height = sh;
  const sc = small.getContext("2d");
  if (!sc) return applyFilterToLayer(base, def, params);
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.globalAlpha = 1;
  sc.globalCompositeOperation = "source-over";
  sc.clearRect(0, 0, sw, sh);
  sc.imageSmoothingQuality = "medium";
  sc.drawImage(act.surface, 0, 0, sw, sh);

  const smallDoc: StrataDoc = {
    ...base,
    width: sw,
    height: sh,
    layers: base.layers.map((l) => (l.id === act.id ? { ...l, surface: small, mask: null } : l)),
  };
  const res = applyFilterToLayer(smallDoc, def, params);
  if (res === smallDoc) return base;

  const resLayer = res.layers.find((l) => l.id === act.id);
  if (!resLayer || !resLayer.surface) return base;

  // 放大回文档尺寸：doc 的宽高一致，后续合成 / 存盘都不会错位
  const big = cached?.big ?? document.createElement("canvas");
  if (big.width !== base.width) big.width = base.width;
  if (big.height !== base.height) big.height = base.height;
  const bc = big.getContext("2d");
  if (!bc) return base;
  bc.setTransform(1, 0, 0, 1, 0, 0);
  bc.globalAlpha = 1;
  bc.globalCompositeOperation = "source-over";
  bc.clearRect(0, 0, base.width, base.height);
  bc.imageSmoothingQuality = "medium";
  bc.drawImage(resLayer.surface, 0, 0, base.width, base.height);
  if (!cached) previewCanvases.set(base, { small, big });

  return {
    ...base,
    layers: base.layers.map((l) => (l.id === act.id ? { ...l, surface: big } : l)),
  };
}

export default function FilterFxDialog({ doc, filterId, onPreview, onApply, onClose }: Props) {
  const base = useRef(doc).current;
  const initialId = filterDef(filterId)?.id ?? FILTER_DEFS[0].id;
  const {
    state: fx,
    setState: setFx,
    beginGesture,
    endGesture,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useDialogUndo<FxSettings>({
    id: initialId,
    params: filterParams(filterDef(initialId) ?? FILTER_DEFS[0]),
  });
  const { id, params } = fx;

  const def: FilterDef = filterDef(id) ?? FILTER_DEFS[0];

  /** 置换 / 玻璃的「载入纹理」：文件 → ImageData → 模块级纹理表 → 参数 id。 */
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileParamRef = useRef<string | null>(null);
  const [mapVersion, setMapVersion] = useState(0);
  const [mapError, setMapError] = useState("");

  const loadTexture = useCallback(async (paramId: string, file: File | undefined) => {
    if (!file) return;
    setMapError("");
    try {
      const bmp = await createImageBitmap(file);
      const cv = document.createElement("canvas");
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height);
      bmp.close();
      const mapId = registerTextureMap(img.data, cv.width, cv.height, file.name);
      setFx((prev) => ({ ...prev, params: { ...prev.params, [paramId]: mapId } }));
      setMapVersion((v) => v + 1);
    } catch {
      // 解码不了就明确报错，绝不让「载入」按钮变成看起来点了却没反应的假入口
      setMapError(zh.dialog.filterMapLoadFailed);
    }
  }, [setFx]);

  const preview = useMemo(() => previewFilter(base, def, params), [base, def, params, mapVersion]);
  const usable = preview !== base;

  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const closedRef = useRef(false);

  useEffect(() => {
    previewRef.current(preview);
  }, [preview]);

  /** 目录里 77 个滤镜，从菜单直接点名深色列表里的一项时，把它滚到可见处。 */
  const catalogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = catalogRef.current?.querySelector(".fg-item.is-on");
    on?.scrollIntoView({ block: "nearest" });
  }, [id]);

  /** 窗口内独立预览：滤镜预览文档合成离屏画布（尾随节流，不是防抖）。 */
  const { canvas: previewCanvas, version: previewVersion } = useComposedPreview(preview, 120);
  const baseCanvas = useBaseComposite(base);

  const cancel = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    previewRef.current(base);
    onClose();
  }, [base, onClose]);

  const [applying, setApplying] = useState(false);
  const apply = useCallback(() => {
    if (closedRef.current || applying) return;
    closedRef.current = true;
    setApplying(true);
    /**
     * 全分辨率滤镜是同步 CPU 活，4K 上可能要一两秒。
     * 先让出一帧把「应用中…」画出来，再开算，避免按钮点下去像死了。
     */
    window.setTimeout(() => {
      // 确认时重算全分辨率：预览是缩放近似，落库必须是真东西。
      // 计算放 Worker，主线程保持能响应，低配机不会像死掉。
      void (async () => {
        try {
          const full = await applyFilterToLayerAsync(base, def, params);
          onApply(full === base ? base : full);
        } catch {
          // 兜底：异步路径异常时退回同步，至少不能把用户点下的「确定」吞掉
          const full = applyFilterToLayer(base, def, params);
          onApply(full === base ? base : full);
        }
      })();
    }, 32);
  }, [applying, base, def, onApply, params]);

  const pick = (next: FilterDef) => {
    setFx(() => ({ id: next.id, params: filterParams(next) }));
  };

  return (
    <DraggableModal
      id="filterFx"
      title={def.label}
      badge="滤镜"
      onClose={cancel}
      width={980}
      height={640}
      minWidth={820}
      minHeight={520}
      footer={
        <>
          <span className="fg-note">{usable ? def.label : zh.dialog.filterNoPixel}</span>
          <DialogUndoButtons
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
          />
          <span className="fg-foot-spacer" />
          <button className="btn-ghost" onClick={cancel}>
            {zh.dialog.cancel}
          </button>
          <button className="btn-primary" onClick={apply} disabled={!usable || applying}>
            {applying ? "应用中…" : zh.dialog.confirm}
          </button>
        </>
      }
    >
      <div className="fxw">
        {/* 左：滤镜目录（沿用滤镜库的分组列表样式） */}
        <div className="fxw-catalog" role="listbox" aria-label={zh.dialog.filterTitle} ref={catalogRef}>
          <div className="ad-pane-head">{zh.dialog.filterTitle}</div>
          {GROUP_ORDER.map((g) => {
            const items = FILTER_DEFS.filter((d) => d.group === g);
            if (!items.length) return null;
            return (
              <div key={g}>
                <div className="fg-group">{GROUP_LABELS[g]}</div>
                {items.map((d) => {
                  const on = d.id === id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="option"
                      aria-selected={on}
                      className={on ? "fg-item is-on" : "fg-item"}
                      onClick={() => pick(d)}
                    >
                      <span className="fg-item-name">{d.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* 中：窗口内独立预览 + 直方图（真合成结果，不压暗背景） */}
        <div className="fxw-preview-pane">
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
            <MiniHistogram source={previewCanvas} version={previewVersion} height={52} />
          </div>
        </div>

        {/* 右：参数 */}
        <div className="fxw-params-pane">
          <div className="ad-pane-head">{zh.dialog.fpParams}</div>
          <div className="fxw-params-scroll">
            <p className="fg-hint">{zh.dialog.filterHint}</p>
            {def.params.map((p) => {
              const v = params[p.id] ?? p.def;
              if (p.file) {
                const name = v > 0 ? textureMapName(v) : null;
                return (
                  <div className="fg-field fg-file-field" key={p.id}>
                    <span className="fg-field-head"><b>{p.label}</b></span>
                    <div className="fg-file-row">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          fileParamRef.current = p.id;
                          fileInputRef.current?.click();
                        }}
                      >
                        {zh.dialog.filterLoadMap}
                      </button>
                      {name && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() =>
                            setFx((prev) => ({ ...prev, params: { ...prev.params, [p.id]: 0 } }))
                          }
                        >
                          {zh.dialog.filterClearMap}
                        </button>
                      )}
                    </div>
                    <span className="fg-file-name">{name ?? zh.dialog.filterNoMap}</span>
                    {mapError && <span className="fg-file-error">{mapError}</span>}
                  </div>
                );
              }
              /* 枚举参数只给下拉框：以前数字框和下拉并排出现，同一个「插值方式」写两遍。 */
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
                      onChange={(e) =>
                        setFx((prev) => ({
                          ...prev,
                          params: { ...prev.params, [p.id]: Number(e.target.value) },
                        }))
                      }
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
                      onChange={(nv) => setFx((prev) => ({ ...prev, params: { ...prev.params, [p.id]: nv } }))}
                      onGestureStart={beginGesture}
                      onGestureEnd={endGesture}
                    />
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const paramId = fileParamRef.current;
          fileParamRef.current = null;
          void loadTexture(paramId ?? "", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </DraggableModal>
  );
}
