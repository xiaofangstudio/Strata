/**
 * 笔刷库浮层：顶栏那一排笔刷预设的「展开」。
 *
 * 画世界的做法是「一排笔 + 展开成带分类的笔刷面板，每支笔配一张笔迹小样」，
 * 这里照同一套来：顶上一条分类（26 类，跟着笔刷包走），下面是卡片墙，
 * 每张卡的画面是**用落笔内核真画出来的一道笔迹**，不是文字标签、也不是
 * 手绘的假图标。点一下就把整套参数套上，前景色不动。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BRUSH_CATEGORIES, LIBRARY_BRUSHES, type LibBrush } from "../../core/huasijieBrushLibrary";
import { cachedSample, renderBrushSample } from "../../core/brushSample";
import { BRUSH_DYNAMIC_DEFAULTS } from "./controls";
import type { BrushSettings } from "../../engine/paint";
import { zh } from "../../i18n";
import "./BrushGallery.css";

const CARD_W = 168;
const CARD_H = 46;
/** 虚拟分类：不写进 515 支大库，只记最近用过的，按使用顺序倒排。 */
const RECENT_CAT = "最近";
const RECENT_KEY = "strata.brush.recent";

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** 一支笔的卡片：图片先取缓存，没有就排队渲染（分批 4 张，避免一次卡住）。 */
/** 卡片是否就是"当前这套参数"：只比 patch 里出现的键（未写的键不参与判定）。 */
function matchesBrush(brush: BrushSettings, patch: Partial<BrushSettings>): boolean {
  const keys = Object.keys(patch) as (keyof BrushSettings)[];
  if (keys.length === 0) return false;
  return keys.every((k) => brush[k] === patch[k]);
}

function BrushCard({
  brush: item,
  color,
  active,
  onPick,
}: {
  brush: LibBrush;
  color: string;
  /** 当前正在用的那支 */
  active?: boolean;
  onPick: () => void;
}) {
  const [src, setSrc] = useState<string | null>(() => cachedSample(item.patch, color, CARD_W, CARD_H));

  useEffect(() => {
    const hit = cachedSample(item.patch, color, CARD_W, CARD_H);
    if (hit) {
      setSrc(hit);
      return;
    }
    let alive = true;
    // 分批渲染：同一批最多 4 张，让交互先落地
    const slot = window.setTimeout(() => {
      if (!alive) return;
      setSrc(renderBrushSample(item.patch, color, CARD_W, CARD_H));
    }, 0);
    return () => {
      alive = false;
      window.clearTimeout(slot);
    };
  }, [item, color]);

  return (
    <button
      type="button"
      className={active ? "bgl-card is-on" : "bgl-card"}
      aria-pressed={active ? true : false}
      title={`${item.name} · ${item.cat}`}
      onClick={onPick}
    >
      <span className="bgl-face">
        {src ? <img src={src} alt="" draggable={false} /> : <span className="bgl-wait" />}
      </span>
      <span className="bgl-name">{item.name}</span>
    </button>
  );
}

export default function BrushGallery({
  brush,
  onPatch,
  anchor = null,
  onClose,
  docked = false,
}: {
  brush: BrushSettings;
  onPatch: (patch: Partial<BrushSettings>) => void;
  anchor?: HTMLElement | null;
  onClose?: () => void;
  /** 嵌进右侧面板坞：不浮动、不 portal、不吃 Esc、宽度按容器自适应 */
  docked?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [cat, setCat] = useState(BRUSH_CATEGORIES[0]);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number } | null>(null);
  const [recent, setRecent] = useState<string[]>(readRecent);
  /** 刚点过的那支：参数相似的两支笔才不会一起亮（改过参数自动失效） */
  const [pickedId, setPickedId] = useState<string | null>(null);

  const list = useMemo(() => {
    const kw = q.trim();
    if (kw) {
      return LIBRARY_BRUSHES.filter((b) => b.name.includes(kw) || b.cat.includes(kw));
    }
    if (cat === RECENT_CAT) {
      return recent
        .map((id) => LIBRARY_BRUSHES.find((b) => b.id === id))
        .filter((b): b is LibBrush => Boolean(b));
    }
    return LIBRARY_BRUSHES.filter((b) => b.cat === cat);
  }, [cat, q, recent]);

  useLayoutEffect(() => {
    if (docked) return;
    const place = (): void => {
      const r = anchor?.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(880, Math.max(560, vw - 80));
      const maxH = Math.min(560, vh - 120);
      const left = Math.min(Math.max(12, (r ? r.left : 200) - 120), Math.max(12, vw - width - 12));
      const top = Math.min(Math.max(12, (r ? r.bottom : 72) + 8), Math.max(12, vh - 180));
      setPos({ left, top, width, maxH });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
    };
  }, [anchor, docked]);

  useEffect(() => {
    if (docked) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose?.();
    };
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose?.();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [anchor, onClose, docked]);

  const apply = (b: LibBrush): void => {
    onPatch({ ...BRUSH_DYNAMIC_DEFAULTS, ...b.patch, color: brush.color });
    setPickedId(b.id);
    const next = [b.id, ...recent.filter((id) => id !== b.id)].slice(0, 16);
    setRecent(next);
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* 存不下就只在本次会话里记 */
    }
  };

  // 卡片墙按列宽算行数：168 + 8 间距
  const cols = docked ? 2 : pos ? Math.max(2, Math.floor((pos.width - 24) / (CARD_W + 8))) : 4;

  const body = (
    <div
      ref={ref}
      className={docked ? "bgl is-docked" : "bgl"}
      style={
        docked
          ? undefined
          : pos
            ? { left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxH }
            : { left: 0, top: 0, width: 640, visibility: "hidden" }
      }
      role={docked ? "region" : "dialog"}
      aria-label={zh.options.brushGallery}
    >
      <div className="bgl-head">
        <strong>{zh.options.brushGallery}</strong>
        <span className="bgl-num">{LIBRARY_BRUSHES.length}</span>
        <input
          className="bgl-search"
          value={q}
          spellCheck={false}
          placeholder={zh.options.brushGallerySearch}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              if (q) setQ("");
              else onClose?.();
            }
          }}
        />
        {docked ? null : (
          <button type="button" className="bgl-x" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        )}
      </div>

      {!q && (
        <div className="bgl-cats">
          <button
            key={RECENT_CAT}
            type="button"
            className={cat === RECENT_CAT ? "bgl-cat is-on" : "bgl-cat"}
            onClick={() => setCat(RECENT_CAT)}
          >
            {RECENT_CAT}
            <i>{recent.length}</i>
          </button>
          {BRUSH_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              className={c === cat ? "bgl-cat is-on" : "bgl-cat"}
              onClick={() => setCat(c)}
            >
              {c}
              <i>{LIBRARY_BRUSHES.filter((b) => b.cat === c).length}</i>
            </button>
          ))}
        </div>
      )}

      <div
        className="bgl-grid"
        style={{ gridTemplateColumns: docked ? "repeat(2, minmax(0, 1fr))" : `repeat(${cols}, ${CARD_W}px)` }}
      >
        {list.map((b) => (
          <BrushCard
            key={b.id}
            brush={b}
            color={brush.color}
            active={matchesBrush(brush, b.patch) && (!pickedId || pickedId === b.id)}
            onPick={() => apply(b)}
          />
        ))}
      </div>
      {q && list.length === 0 && <p className="bgl-empty">{zh.options.brushGalleryEmpty}</p>}
      {!q && cat === RECENT_CAT && list.length === 0 && (
        <p className="bgl-empty">还没用过笔刷：挑一支画两笔，它就会排在这里</p>
      )}
    </div>
  );

  return docked ? body : createPortal(body, document.body);
}

/**
 * 顶栏那一排笔刷末尾的「展开」按钮：画一个小笔尖 + 三角，
 * 点开就是完整笔刷库。它只负责开合与定位，参数逻辑都在 BrushGallery 里。
 */
export function BrushGalleryButton({
  brush,
  onPatch,
}: {
  brush: BrushSettings;
  onPatch: (patch: Partial<BrushSettings>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        ref={(el) => {
          if (el && el !== anchor) setAnchor(el);
        }}
        type="button"
        className={open ? "bgl-open is-on" : "bgl-open"}
        aria-expanded={open}
        title={zh.options.brushGalleryHint}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="bgl-open-arrow">▾</span>
        <span className="bgl-open-text">{zh.options.brushGallery}</span>
      </button>
      {open && (
        <BrushGallery
          brush={brush}
          onPatch={onPatch}
          anchor={anchor}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
