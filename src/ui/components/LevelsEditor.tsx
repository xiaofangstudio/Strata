/**
 * 色阶编辑器（替代「色阶 / 通道色阶」调整层的通用滑杆）。
 *
 * 为什么单独写：用户在做真实抠图测试时明确吐槽——之前的色阶面板是「顶部数字 +
 * 底部滑杆」两套控件各管各的，数字不能拖、滑杆又和顶上数字脱节。这里改成 PS 同款：
 *
 *   ① 顶部的黑场 / 灰场 / 白场（输出色阶）数字本身就能直接左右拖；
 *   ② 直方图下方画三根可拖手柄（黑 / 灰 / 白），灰场手柄按伽马系数定位；
 *   ③ 直方图手柄与顶部数字双向联动——拖手柄顶上数字跟着变，拖数字手柄跟着走；
 *   ④ 去掉了原来那套和顶上数字重复的底部黑场滑杆。
 *
 * 所有改动都只走父层给的 setParam / commit：拖动中走 setParam（实时预览，不写历史），
 * 松手才 commit 写进撤销栈，和调整图层其它参数一个套路。
 */
import { useEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  clampLevel as clamp,
  gammaFromMid,
  gammaMid,
  levelsFromSample,
  type LevelPickKind,
} from "../../core/levelsPicker";
import {
  autoLevelsFromHistogram,
  LEVELS_EXTENSION,
  loadAutoCorrection,
  parseLevels,
  saveAutoCorrection,
  serializeLevels,
  type AutoCorrectionOptions,
} from "../../core/levelsPresets";
import { readFileBytes, writeFileBytes } from "../../engine/image";
import { zh } from "../../i18n";
import ColorChip from "./ColorChip";
import DraggableModal from "./DraggableModal";
import { computeHistogram, type HistStats } from "./HistogramPanel";

type DragKey = "black" | "white" | "gamma" | "outBlack" | "outWhite";

/** 画布取色回调；mods 让色彩范围吸管区分 Shift 加选 / Alt 减选。 */
export type CanvasPickCallback = (
  x: number,
  y: number,
  mods?: { shift: boolean; alt: boolean },
) => void;
/** 申请接管下一次画布点击；传 null 表示取消申请。 */
export type CanvasPickRequest = (cb: CanvasPickCallback | null) => void;

interface LevelsEditorProps {
  id: "levels" | "channellevels";
  params: Record<string, number>;
  source: HTMLCanvasElement | null;
  /** 未应用参数的基础合成图，吸管只从它取样（否则越调吸管越飘）。 */
  pickSource: HTMLCanvasElement | null;
  docW: number;
  docH: number;
  /** 向编辑壳申请「下一次画布点击交给色阶吸管」。 */
  onRequestPick: CanvasPickRequest;
  /** 没有可用画布取样通道时（例如右侧普通属性面板）隐藏吸管，避免假按钮。 */
  canPick?: boolean;
  version: number;
  setParam: (id: string, value: number) => void;
  /** 一次改多个参数（吸管会同时动黑白场和伽马），避免三次调用互相覆盖。 */
  setParams: (patch: Record<string, number>) => void;
  commit: () => void;
}

const CHANNEL_COLOR: Record<"r" | "g" | "b" | "lum", [number, number, number]> = {
  lum: [111, 192, 255],
  r: [255, 92, 92],
  g: [92, 220, 120],
  b: [110, 170, 255],
};

export default function LevelsEditor({
  id,
  params,
  source,
  pickSource,
  docW,
  docH,
  onRequestPick,
  canPick = true,
  version,
  setParam,
  setParams,
  commit,
}: LevelsEditorProps) {
  const isChannel = id === "channellevels";
  const [ch, setCh] = useState<"r" | "g" | "b">("r");

  const blackKey = isChannel ? `${ch}Black` : "inBlack";
  const whiteKey = isChannel ? `${ch}White` : "inWhite";
  const gammaKey = isChannel ? `${ch}Gamma` : "gamma";
  const hasOutput = !isChannel;

  const black = params[blackKey] ?? 0;
  const white = params[whiteKey] ?? 255;
  const gamma = params[gammaKey] ?? 100;
  const outBlack = hasOutput ? params.outBlack ?? 0 : 0;
  const outWhite = hasOutput ? params.outWhite ?? 255 : 255;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const outRef = useRef<HTMLCanvasElement | null>(null);
  const binsRef = useRef<HistStats | null>(null);
  const dragRef = useRef<{ key: DragKey; value: number } | null>(null);
  const [, force] = useState(0);
  const [picking, setPicking] = useState<LevelPickKind | null>(null);

  // 色阶对话框右侧四件套：载入 / 存储 / 自动 / 选项
  const [autoOpt, setAutoOpt] = useState<AutoCorrectionOptions>(() => loadAutoCorrection());
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!optionsOpen) return;
    // 子对话框先吞掉 Esc，别连带把外层的参数窗一起关了
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOptionsOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [optionsOpen]);

  const runAuto = () => {
    const hist = binsRef.current;
    if (!hist) {
      setNotice(zh.dialog.lvNoHistogram);
      return;
    }
    setParams(autoLevelsFromHistogram(hist, autoOpt, isChannel));
    commit();
    setNotice(zh.dialog.lvAutoDone);
  };

  const saveLevels = async () => {
    try {
      const target = await save({
        defaultPath: `${id}.${LEVELS_EXTENSION}`,
        filters: [{ name: zh.dialog.lvLevelsFile, extensions: [LEVELS_EXTENSION] }],
      });
      if (typeof target !== "string") return;
      await writeFileBytes(target, new TextEncoder().encode(serializeLevels(id, params)));
      setNotice(zh.dialog.lvSaved);
    } catch (e) {
      setNotice(`${zh.dialog.lvSaveFailed} ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const loadLevels = async () => {
    try {
      const picked = await open({
        filters: [{ name: zh.dialog.lvLevelsFile, extensions: [LEVELS_EXTENSION] }],
      });
      if (typeof picked !== "string") return;
      const file = parseLevels(new TextDecoder().decode(await readFileBytes(picked)));
      if (!file) {
        setNotice(zh.dialog.lvInvalidFile);
        return;
      }
      const allowed = new Set(
        isChannel
          ? ["rBlack", "rWhite", "rGamma", "gBlack", "gWhite", "gGamma", "bBlack", "bWhite", "bGamma"]
          : ["inBlack", "inWhite", "gamma", "outBlack", "outWhite"],
      );
      const patch: Record<string, number> = {};
      for (const [k, v] of Object.entries(file.params)) if (allowed.has(k)) patch[k] = v;
      if (Object.keys(patch).length === 0) {
        setNotice(zh.dialog.lvInvalidFile);
        return;
      }
      setParams(patch);
      commit();
      setNotice(zh.dialog.lvLoaded);
    } catch (e) {
      setNotice(`${zh.dialog.lvLoadFailed} ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const applyOptions = () => {
    saveAutoCorrection(autoOpt);
    setOptionsOpen(false);
    setNotice(zh.dialog.lvOptionsDone);
  };

  // 组件卸载 / 切调整类型时，别把「下一次画布点击」的申请留在编辑壳里
  useEffect(() => () => onRequestPick(null), [onRequestPick]);

  // 吸管待命期间：十字光标 + Esc 取消（捕获阶段拦住，免得顺手把整个对话框关了）
  useEffect(() => {
    if (!picking) return;
    const prev = document.body.style.cursor;
    document.body.style.cursor = "crosshair";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onRequestPick(null);
      setPicking(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.cursor = prev;
    };
  }, [onRequestPick, picking]);

  // 直方图数据：合成结果变化时重算一次，存 ref，拖动期间不反复统计
  useEffect(() => {
    binsRef.current = source ? computeHistogram(source) : null;
    force((n) => n + 1);
  }, [source, version]);

  // 每次渲染都重画（拖动时靠 force 触发，参数变化也走这里）——画布小，开销可忽略
  useEffect(() => {
    const c = canvasRef.current;
    if (c) {
      drawHistogram(
        c,
        binsRef.current,
        black,
        white,
        gamma,
        isChannel ? ch : "lum",
      );
    }
    if (hasOutput && outRef.current) drawOutput(outRef.current, outBlack, outWhite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  /** 有效值：拖动中的那一根用手柄的实时量，保证拇指压在指尖下。 */
  const eff = (k: DragKey) =>
    dragRef.current && dragRef.current.key === k ? dragRef.current.value : null;
  const vBlack = eff("black") ?? black;
  const vWhite = eff("white") ?? white;
  const vGamma = eff("gamma") ?? gamma;
  const vOutBlack = eff("outBlack") ?? outBlack;
  const vOutWhite = eff("outWhite") ?? outWhite;

  const apply = (k: DragKey, value: number) => {
    dragRef.current = { key: k, value };
    setParam(
      k === "black" ? blackKey : k === "white" ? whiteKey : k === "gamma" ? gammaKey : k,
      Math.round(value),
    );
    force((n) => n + 1);
  };

  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    commit();
    force((n) => n + 1);
  };

  /** 点吸管按钮 → 下一次画布点击由这里接管，从「基础合成图」取样。 */
  const beginPick = (kind: LevelPickKind) => {
    onRequestPick((x, y) => {
      let applied = false;
      try {
        const cv = pickSource;
        if (!cv || cv.width < 1 || cv.height < 1) return;
        const sx = clamp(Math.round((x / Math.max(1, docW)) * cv.width), 0, cv.width - 1);
        const sy = clamp(Math.round((y / Math.max(1, docH)) * cv.height), 0, cv.height - 1);
        const px = cv.getContext("2d")?.getImageData(sx, sy, 1, 1).data;
        if (!px) return;
        const next = levelsFromSample({
          kind,
          black,
          white,
          gamma,
          channel: isChannel ? ch : "lum",
          sample: [px[0], px[1], px[2]],
        });
        setParams({
          [blackKey]: next.black,
          [whiteKey]: next.white,
          [gammaKey]: next.gamma,
        });
        commit();
        applied = true;
      } catch {
        // 取色失败（画布被污染 / 尺寸异常）就安静退出，绝不把一半参数写进去
      } finally {
        onRequestPick(null);
        setPicking(null);
        if (applied) force((n) => n + 1);
      }
    });
    setPicking(kind);
  };

  const onHistDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const W = rect.width || 1;
    const xb = (vBlack / 255) * W;
    const xw = (vWhite / 255) * W;
    const xg = (gammaMid(vBlack, vWhite, vGamma) / 255) * W;
    const cand: [DragKey, number][] = [
      ["black", Math.abs(x - xb)],
      ["white", Math.abs(x - xw)],
      ["gamma", Math.abs(x - xg)],
    ];
    cand.sort((a, b) => a[1] - b[1]);
    if (cand[0][1] > 18) return; // 离三根手柄都远：不当作拖手柄
    const key = cand[0][0];
    c.setPointerCapture(e.pointerId);
    const val =
      key === "black"
        ? clamp((x / W) * 255, 0, vWhite - 1)
        : key === "white"
          ? clamp((x / W) * 255, vBlack + 1, 255)
          : gammaFromMid(vBlack, vWhite, (x / W) * 255);
    apply(key, val);
  };

  const onHistMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const c = canvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const W = rect.width || 1;
    const key = dragRef.current.key;
    const val =
      key === "black"
        ? clamp((x / W) * 255, 0, vWhite - 1)
        : key === "white"
          ? clamp((x / W) * 255, vBlack + 1, 255)
          : gammaFromMid(vBlack, vWhite, (x / W) * 255);
    apply(key, val);
  };

  const onOutDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = outRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const W = rect.width || 1;
    const xb = (vOutBlack / 255) * W;
    const xw = (vOutWhite / 255) * W;
    const cand: [DragKey, number][] = [
      ["outBlack", Math.abs(x - xb)],
      ["outWhite", Math.abs(x - xw)],
    ];
    cand.sort((a, b) => a[1] - b[1]);
    if (cand[0][1] > 18) return;
    const key = cand[0][0];
    c.setPointerCapture(e.pointerId);
    apply(key, clamp((x / W) * 255, 0, key === "outBlack" ? vOutWhite - 1 : 255));
  };

  const onOutMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const c = outRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const W = rect.width || 1;
    const key = dragRef.current.key;
    const val =
      key === "outBlack"
        ? clamp((x / W) * 255, 0, vOutWhite - 1)
        : clamp((x / W) * 255, vOutBlack + 1, 255);
    apply(key, val);
  };

  return (
    <div className="ly-levels">
      {isChannel && (
        <div className="lv-tabs">
          {(["r", "g", "b"] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={ch === c ? "lv-tab is-on" : "lv-tab"}
              style={ch === c ? ({ "--lv-hue": `rgb(${CHANNEL_COLOR[c].join(",")})` } as React.CSSProperties) : undefined}
              onClick={() => setCh(c)}
            >
              {c === "r" ? zh.dialog.lvRed : c === "g" ? zh.dialog.lvGreen : zh.dialog.lvBlue}
            </button>
          ))}
        </div>
      )}

      {/* 顶部数字：直接左右拖改值，和直方图手柄双向联动 */}
      <div className="lv-top">
        <DraggableNum label={zh.dialog.lvBlack} value={vBlack} min={0} max={254} onChange={(v) => apply("black", v)} onCommit={endDrag} />
        <DraggableNum label={zh.dialog.lvGray} value={vGamma} min={10} max={300} suffix="%" onChange={(v) => apply("gamma", v)} onCommit={endDrag} />
        <DraggableNum label={zh.dialog.lvWhite} value={vWhite} min={1} max={255} onChange={(v) => apply("white", v)} onCommit={endDrag} />
      </div>

      {/* 三点吸管：PhotoCraft / PS 都靠它做白平衡与黑白场校正，光拖滑块很难对准 */}
      {canPick && (
        <>
          <div className="lv-pickers" role="group" aria-label={zh.dialog.lvPickGray}>
            <button
              type="button"
              className={picking === "black" ? "lv-pick is-on" : "lv-pick"}
              title={zh.dialog.lvPickBlack}
              onClick={() => beginPick("black")}
            >
              ◑ <span>{zh.dialog.lvBlack}</span>
            </button>
            <button
              type="button"
              className={picking === "gray" ? "lv-pick is-on" : "lv-pick"}
              title={zh.dialog.lvPickGray}
              onClick={() => beginPick("gray")}
            >
              ◐ <span>{zh.dialog.lvGray}</span>
            </button>
            <button
              type="button"
              className={picking === "white" ? "lv-pick is-on" : "lv-pick"}
              title={zh.dialog.lvPickWhite}
              onClick={() => beginPick("white")}
            >
              ◒ <span>{zh.dialog.lvWhite}</span>
            </button>
          </div>
          {picking && <p className="lv-pick-hint">{zh.dialog.lvPickHint}</p>}
        </>
      )}

      <canvas
        ref={canvasRef}
        className="lv-hist"
        onPointerDown={onHistDown}
        onPointerMove={onHistMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />

      {hasOutput && (
        <>
          <div className="lv-out-top">
            <DraggableNum label={zh.dialog.lvOutBlack} value={vOutBlack} min={0} max={254} onChange={(v) => apply("outBlack", v)} onCommit={endDrag} />
            <DraggableNum label={zh.dialog.lvOutWhite} value={vOutWhite} min={1} max={255} onChange={(v) => apply("outWhite", v)} onCommit={endDrag} />
          </div>
          <canvas
            ref={outRef}
            className="lv-out"
            onPointerDown={onOutDown}
            onPointerMove={onOutMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        </>
      )}

      {/* PS 色阶对话框右侧那一列：载入 / 存储 / 自动 / 选项 */}
      <div className="lv-actions">
        <button type="button" className="btn-ghost btn-sm" onClick={loadLevels}>
          {zh.dialog.lvLoad}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={saveLevels}>
          {zh.dialog.lvSave}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={runAuto}>
          {zh.dialog.lvAuto}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setOptionsOpen(true)}>
          {zh.dialog.lvOptions}
        </button>
      </div>
      {notice && <p className="lv-notice">{notice}</p>}

      {optionsOpen && (
        <DraggableModal id="levels-options"
          title={zh.dialog.lvOptionsTitle}
          onClose={() => setOptionsOpen(false)}
          width={420}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setOptionsOpen(false)}
              >
                {zh.dialog.cancel}
              </button>
              <button type="button" className="btn-primary btn-sm" onClick={applyOptions}>
                {zh.dialog.confirm}
              </button>
            </>
          }
        >
          <p className="isz-hint">{zh.dialog.lvOptionsHint}</p>
          <label className="field-row">
            <span className="field">
              <span className="field-label">{zh.dialog.lvAlgorithm}</span>
              <span className="field-input">
                <select
                  className="lv-select"
                  value={autoOpt.algorithm}
                  onChange={(e) =>
                    setAutoOpt((v) => ({
                      ...v,
                      algorithm: e.target.value as AutoCorrectionOptions["algorithm"],
                    }))
                  }
                >
                  <option value="luminance">{zh.dialog.lvAlgoLuminance}</option>
                  <option value="perChannel">{zh.dialog.lvAlgoChannels}</option>
                </select>
              </span>
            </span>
          </label>
          <div className="field-row">
            <label className="field">
              <span className="field-label">{zh.dialog.lvClipShadow}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={autoOpt.clipShadow}
                  onChange={(e) =>
                    setAutoOpt((v) => ({ ...v, clipShadow: Number(e.target.value) }))
                  }
                />
                <span className="field-unit">%</span>
              </span>
            </label>
            <label className="field">
              <span className="field-label">{zh.dialog.lvClipHighlight}</span>
              <span className="field-input">
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={autoOpt.clipHighlight}
                  onChange={(e) =>
                    setAutoOpt((v) => ({ ...v, clipHighlight: Number(e.target.value) }))
                  }
                />
                <span className="field-unit">%</span>
              </span>
            </label>
          </div>
          <div className="lv-targets">
            {(
              [
                ["targetShadow", zh.dialog.lvTargetShadow],
                ["targetMid", zh.dialog.lvTargetMid],
                ["targetHighlight", zh.dialog.lvTargetHighlight],
              ] as const
            ).map(([key, label]) => (
              <div className="lv-target" key={key}>
                <span className="field-label">{label}</span>
                <ColorChip
                  hex={autoOpt[key]}
                  label={label}
                  onChange={(hex) => setAutoOpt((v) => ({ ...v, [key]: hex }))}
                />
              </div>
            ))}
          </div>
        </DraggableModal>
      )}
    </div>
  );
}

/* ---------------- 顶部可拖数字 ---------------- */

function DraggableNum({
  label,
  value,
  min,
  max,
  suffix,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onChange: (v: number) => void;
  onCommit: () => void;
}) {
  const [local, setLocal] = useState(value);
  const drag = useRef<{ x: number; v: number } | null>(null);

  // 没在拖时，外部值才是事实来源（撤销回退、切通道、切预设都要跟上）
  useEffect(() => {
    if (!drag.current) setLocal(value);
  }, [value]);

  return (
    <div className="lv-num">
      <span className="lv-num-label">{label}</span>
      <span
        className="lv-num-val"
        title={zh.dialog.lvDragTip}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, v: value };
          (e.target as Element).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dx = e.clientX - drag.current.x;
          const nv = clamp(drag.current.v + dx, min, max);
          setLocal(nv);
          onChange(nv);
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          drag.current = null;
          (e.target as Element).releasePointerCapture?.(e.pointerId);
          onCommit();
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {Math.round(local)}
        {suffix ?? ""}
      </span>
    </div>
  );
}

/* ---------------- 画直方图 + 手柄 ---------------- */

function drawHistogram(
  c: HTMLCanvasElement,
  bins: HistStats | null,
  ib: number,
  iw: number,
  g: number,
  channel: "r" | "g" | "b" | "lum",
) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = c.clientWidth || 240;
  const cssH = c.clientHeight || 110;
  c.width = Math.max(1, Math.round(cssW * dpr));
  c.height = Math.max(1, Math.round(cssH * dpr));
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = cssW;
  const H = cssH;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(128,128,140,0.08)";
  ctx.fillRect(0, 0, W, H);

  if (!bins) {
    ctx.fillStyle = "rgba(140,140,150,0.55)";
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("暂无数据", W / 2, H / 2 + 4);
    return;
  }

  const arr = channel === "lum" ? bins.lum : bins[channel];
  const sorted = Array.from(arr).filter((v) => v > 0).sort((a, b) => a - b);
  const p99 = sorted.length ? sorted[Math.floor(sorted.length * 0.99)] : 1;
  const peak = Math.max(1, Math.min(bins.max, p99 || bins.max));

  // 柱体（灰填充）
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let i = 0; i < 256; i += 1) {
    const x = (i / 255) * W;
    const y = H - Math.min(1, arr[i] / peak) * (H - 4);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = "rgba(140,140,155,0.42)";
  ctx.fill();

  // 通道色描边
  const col = CHANNEL_COLOR[channel];
  ctx.beginPath();
  for (let i = 0; i < 256; i += 1) {
    const x = (i / 255) * W;
    const y = H - Math.min(1, arr[i] / peak) * (H - 4);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.95)`;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // 黑 / 白场参考线
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(30,30,40,0.55)";
  drawVLine(ctx, (Math.max(0, Math.min(255, ib)) / 255) * W, H);
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  drawVLine(ctx, (Math.max(0, Math.min(255, iw)) / 255) * W, H);
  ctx.setLineDash([]);

  // 三手柄：黑（下三角）、白（上三角）、灰（菱形）
  const xb = (Math.max(0, Math.min(255, ib)) / 255) * W;
  const xw = (Math.max(0, Math.min(255, iw)) / 255) * W;
  const xg = (Math.max(0, Math.min(255, gammaMid(ib, iw, g))) / 255) * W;
  drawHandle(ctx, xb, H, "black");
  drawHandle(ctx, xw, H, "white");
  drawHandle(ctx, xg, H, "gamma");
}

function drawVLine(ctx: CanvasRenderingContext2D, x: number, H: number) {
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, H);
  ctx.stroke();
}

function drawHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  H: number,
  kind: "black" | "white" | "gamma",
) {
  const s = 6;
  if (kind === "gamma") {
    ctx.fillStyle = "rgba(111,192,255,1)";
    ctx.strokeStyle = "rgba(20,30,40,0.6)";
    ctx.beginPath();
    ctx.moveTo(x, H - 14 - s);
    ctx.lineTo(x + s, H - 14);
    ctx.lineTo(x, H - 14 + s);
    ctx.lineTo(x - s, H - 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return;
  }
  ctx.fillStyle = kind === "black" ? "rgba(30,30,40,0.95)" : "rgba(255,255,255,0.95)";
  ctx.strokeStyle = "rgba(111,192,255,0.9)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  if (kind === "black") {
    ctx.moveTo(x, H);
    ctx.lineTo(x - s, H - 11);
    ctx.lineTo(x + s, H - 11);
  } else {
    ctx.moveTo(x, H - 11);
    ctx.lineTo(x - s, H);
    ctx.lineTo(x + s, H);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

/* ---------------- 输出色阶小条 ---------------- */

function drawOutput(c: HTMLCanvasElement, ob: number, ow: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = c.clientWidth || 240;
  const cssH = c.clientHeight || 20;
  c.width = Math.max(1, Math.round(cssW * dpr));
  c.height = Math.max(1, Math.round(cssH * dpr));
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = cssW;
  const H = cssH;

  ctx.clearRect(0, 0, W, H);
  // 输出斜坡：从输出黑（左）到输出白（右）的灰阶
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, `rgb(${Math.round((ob / 255) * 255)},${Math.round((ob / 255) * 255)},${Math.round((ob / 255) * 255)})`);
  grad.addColorStop(1, `rgb(${Math.round((ow / 255) * 255)},${Math.round((ow / 255) * 255)},${Math.round((ow / 255) * 255)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H - 2);

  // 两端手柄
  const xb = (Math.max(0, Math.min(255, ob)) / 255) * W;
  const xw = (Math.max(0, Math.min(255, ow)) / 255) * W;
  for (const [x, dark] of [
    [xb, true],
    [xw, false],
  ] as [number, boolean][]) {
    ctx.fillStyle = dark ? "rgba(30,30,40,0.95)" : "rgba(255,255,255,0.95)";
    ctx.strokeStyle = "rgba(111,192,255,0.9)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, H - 2);
    ctx.lineTo(x - 5, H - 11);
    ctx.lineTo(x + 5, H - 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
