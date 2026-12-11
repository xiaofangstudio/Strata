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
/** 虚拟分类：用户自己存下来的笔（调好的手感不想每次重调）。 */
const MINE_CAT = "我的";
const MINE_KEY = "strata.brush.mine";

interface MyBrush {
  id: string;
  name: string;
  patch: Partial<BrushSettings>;
}

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function readMine(): MyBrush[] {
  try {
    const raw = window.localStorage.getItem(MINE_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (v): v is MyBrush =>
        Boolean(v) &&
        typeof (v as MyBrush).id === "string" &&
        typeof (v as MyBrush).name === "string" &&
        typeof (v as MyBrush).patch === "object",
    );
  } catch {
    return [];
  }
}

function writeMine(list: MyBrush[]): void {
  try {
    window.localStorage.setItem(MINE_KEY, JSON.stringify(list));
  } catch {
    /* 存不下就只在本次会话里记 */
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
  onMenu,
}: {
  brush: LibBrush;
  color: string;
  /** 当前正在用的那支 */
  active?: boolean;
  onPick: () => void;
  /** 右键：在光标处开小菜单（重命名 / 复制 / 导出 / 删除） */
  onMenu?: (e: React.MouseEvent) => void;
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
      title={`${item.name} · ${item.cat}（右键更多）`}
      onClick={onPick}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault();
              onMenu(e);
            }
          : undefined
      }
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
  /** 自己存的笔：调好的手感不必每次重调 */
  const [mine, setMine] = useState<MyBrush[]>(readMine);
  /** 刚点过的那支：参数相似的两支笔才不会一起亮（改过参数自动失效） */
  const [pickedId, setPickedId] = useState<string | null>(null);
  /** 右键菜单：光标位置 + 目标笔；null = 关闭 */
  const [menu, setMenu] = useState<{ x: number; y: number; b: LibBrush } | null>(null);
  /** 「我的」排序：正在拖的那支 / 光标停在谁身上 */
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  /** 只有「我的」且没在搜索时才允许排序——搜索结果是一份过滤后的视图，拖它没意义。 */
  const reorderable = !q && cat === MINE_CAT;

  /** 右键菜单里的「我的」那支笔排第几（-1 = 不是自己的笔）：用来决定上移/下移能不能点 */
  const menuMineIdx = menu && menu.b.cat === MINE_CAT ? mine.findIndex((m) => m.id === menu.b.id) : -1;

  /** 把 fromId 挪到 toId 原来的位置，顺序写回 localStorage。 */
  function moveMine(fromId: string, toId: string) {
    if (fromId === toId) return;
    setMine((prev) => {
      const from = prev.findIndex((m) => m.id === fromId);
      const to = prev.findIndex((m) => m.id === toId);
      if (from < 0 || to < 0) return prev;
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      writeMine(next);
      return next;
    });
  }

  // 菜单开着时点别处 / 按 Esc 就收起（捕获阶段，先于卡片自己的 click）
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      const t = e.target as Element | null;
      if (t?.closest?.(".bgl-menu")) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenu(null);
      }
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  /** 「我的」按 LibBrush 的形状交出去，卡片渲染与内置笔共用一条路径 */
  const mineList = useMemo<LibBrush[]>(
    () => mine.map((m) => ({ id: m.id, name: m.name, cat: MINE_CAT, patch: m.patch })),
    [mine],
  );

  const list = useMemo(() => {
    const kw = q.trim();
    if (kw) {
      const pool = [...LIBRARY_BRUSHES, ...mineList];
      return pool.filter((b) => b.name.includes(kw) || b.cat.includes(kw));
    }
    if (cat === MINE_CAT) return mineList;
    if (cat === RECENT_CAT) {
      return recent
        .map((id) => LIBRARY_BRUSHES.find((b) => b.id === id))
        .filter((b): b is LibBrush => Boolean(b));
    }
    return LIBRARY_BRUSHES.filter((b) => b.cat === cat);
  }, [cat, q, recent, mineList]);

  useLayoutEffect(() => {
    if (docked) return;
    const place = (): void => {
      const r = anchor?.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // 窗口窄的时候也不能窄到把卡片挤成一条：460 是两列卡片的底线
      const width = Math.min(880, Math.max(460, vw - 80));
      const maxH = Math.min(560, Math.max(220, vh - 96));
      const left = Math.min(Math.max(12, (r ? r.left : 200) - 120), Math.max(12, vw - width - 12));
      /*
       * 顶部位置必须回头夹一次：如果锚点在窗口下方（选项条贴底），
       * 只按 r.bottom 排会让整块面板伸出窗口外 —— 用户看到的就是
       * 「最后一行卡片被窗口下沿切掉」。改成先按锚点，再保证
       * top + 面板高 ≤ 视口高 - 12，装不下就整体上移。
       */
      const wantedTop = (r ? r.bottom : 72) + 8;
      const top = Math.min(Math.max(12, wantedTop), Math.max(12, vh - maxH - 12));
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

  /**
   * 把当前这套笔刷参数存进「我的」。
   *
   * 存的是整份参数（形状 / 散布 / 动态 / 纹理…），只把颜色剔掉 ——
   * 颜色跟着前景色走，存进笔刷里下次套用会把前景色改掉，那不是用户要的。
   */
  const saveCurrent = (): void => {
    const snap: Partial<BrushSettings> = { ...brush };
    delete snap.color;
    const item: MyBrush = {
      id: `mine-${Date.now().toString(36)}`,
      name: `我的笔刷 ${mine.length + 1}`,
      patch: snap,
    };
    const next = [item, ...mine].slice(0, 60);
    setMine(next);
    writeMine(next);
    setQ("");
    setCat(MINE_CAT);
    setPickedId(item.id);
  };

  const removeMine = (id: string): void => {
    const hit = mine.find((m) => m.id === id);
    if (!hit) return;
    if (!window.confirm(`删除「${hit.name}」？`)) return;
    const next = mine.filter((m) => m.id !== id);
    setMine(next);
    writeMine(next);
    if (pickedId === id) setPickedId(null);
  };

  /** 「我的」改名：只改显示名，参数不动 */
  const renameMine = (id: string): void => {
    const hit = mine.find((m) => m.id === id);
    if (!hit) return;
    const name = window.prompt("笔刷名称", hit.name)?.trim();
    if (!name || name === hit.name) return;
    const next = mine.map((m) => (m.id === id ? { ...m, name } : m));
    setMine(next);
    writeMine(next);
  };

  /** 复制一支笔到「我的」：内置笔也能复制成自己的，再慢慢调 */
  const duplicateToMine = (b: LibBrush): void => {
    const snap: Partial<BrushSettings> = { ...b.patch };
    delete snap.color;
    const item: MyBrush = {
      id: `mine-${Date.now().toString(36)}`,
      name: `${b.name} 副本`,
      patch: snap,
    };
    const next = [item, ...mine].slice(0, 60);
    setMine(next);
    writeMine(next);
    setQ("");
    setCat(MINE_CAT);
    setPickedId(item.id);
  };

  /** 导出成 .strbrush：一份 JSON，别人拖进来 / 以后做导入都用它 */
  const exportBrush = (b: LibBrush): void => {
    const patch: Partial<BrushSettings> = { ...b.patch };
    delete patch.color;
    const payload = JSON.stringify(
      { format: "strata-brush", version: 1, name: b.name, patch },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${b.name.replace(/[\\/:*?"<>|]/g, "_")}.strbrush`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  /** 一次拖进来好几支笔：全部读进来再一次性落库，免得顺序和上限被反复裁剪 */
  const importBrushMany = async (files: File[]): Promise<void> => {
    const good: MyBrush[] = [];
    let bad = 0;
    for (const file of files) {
      try {
        const raw = JSON.parse(await file.text()) as {
          format?: string;
          name?: string;
          patch?: Partial<BrushSettings>;
        };
        if (raw.format !== "strata-brush" || !raw.patch || typeof raw.patch !== "object") {
          bad += 1;
          continue;
        }
        const patch: Partial<BrushSettings> = { ...raw.patch };
        delete patch.color;
        good.push({
          id: `mine-${Date.now().toString(36)}-${good.length}`,
          name: raw.name?.trim() || file.name.replace(/\.strbrush$/i, ""),
          patch,
        });
      } catch {
        bad += 1;
      }
    }
    if (good.length === 0) {
      window.alert(files.length > 1 ? "这些文件都不是 Strata 笔刷（缺 format/patch 或不是 JSON）" : "笔刷文件读不出来：不是合法 JSON");
      return;
    }
    const next = [...good, ...mine].slice(0, 60);
    setMine(next);
    writeMine(next);
    setQ("");
    setCat(MINE_CAT);
    setPickedId(good[0].id);
    if (bad > 0) window.alert(`导入了 ${good.length} 支，另有 ${bad} 个文件不是合法笔刷，已跳过`);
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
      onDragOver={(e) => {
        // 只接笔刷文件：别的拖进来不抢（窗口层面还有"拖图开文件"的入口）
        if ([...(e.dataTransfer?.items ?? [])].some((i) => i.kind === "file")) e.preventDefault();
      }}
      onDrop={(e) => {
        // 拖进来的可能是好几支笔，也可能是别的东西：挑出像笔刷的，一起导
        const all = Array.from(e.dataTransfer?.files ?? []);
        const files = all.filter((f) => /\.(strbrush|json)$/i.test(f.name));
        if (files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        void importBrushMany(files);
      }}
    >
      <div className="bgl-head">
        <strong>{zh.options.brushGallery}</strong>
        <span className="bgl-num">{LIBRARY_BRUSHES.length + mine.length}</span>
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
        <button
          type="button"
          className="bgl-save"
          title="把当前笔刷的全部参数（不含颜色）存进「我的」"
          onClick={saveCurrent}
        >
          ＋ 存当前笔刷
        </button>
        <label className="bgl-save bgl-import" title="导入 .strbrush 笔刷文件（可多选，也能一次拖进来好几支）">
          导入
          <input
            type="file"
            accept=".strbrush,.json,application/json"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void importBrushMany(files);
            }}
          />
        </label>
        {docked ? null : (
          <button type="button" className="bgl-x" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        )}
      </div>

        {!q && (
          <div
            className="bgl-cats"
            /* 分类条一屏放不下：滚轮往里推就横向滚，不用去够那条细滚动条 */
            onWheel={(e) => {
              const el = e.currentTarget;
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
                el.scrollLeft += e.deltaY;
              }
            }}
          >
            <button
              key={RECENT_CAT}
              type="button"
              className={cat === RECENT_CAT ? "bgl-cat is-on" : "bgl-cat"}
              onClick={() => setCat(RECENT_CAT)}
            >
              {RECENT_CAT}
              <i>{recent.length}</i>
            </button>
            <button
              key={MINE_CAT}
              type="button"
              className={cat === MINE_CAT ? "bgl-cat is-on" : "bgl-cat"}
              onClick={() => setCat(MINE_CAT)}
              title="自己存下来的笔：右键卡片可删"
            >
              {MINE_CAT}
              <i>{mine.length}</i>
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
          /*
           * 「我的」分类里卡片可以按住拖动排序：常画的那几支排前面，
           * 不用每次翻半天。顺序直接写进 localStorage，重启还在。
           */
          <div
            key={b.id}
            className={
              "bgl-slot" +
              (dragId === b.id ? " is-dragging" : "") +
              (dragId && dragId !== b.id && overId === b.id ? " is-over" : "")
            }
            draggable={reorderable}
            title={reorderable ? "按住拖动，可调整这支笔的位置" : undefined}
            onDragStart={
              reorderable
                ? (e) => {
                    e.stopPropagation();
                    setDragId(b.id);
                    e.dataTransfer.effectAllowed = "move";
                    try {
                      e.dataTransfer.setData("text/plain", b.id);
                    } catch {
                      /* 某些环境不给写，靠 dragId 也够 */
                    }
                  }
                : undefined
            }
            onDragOver={
              reorderable
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (overId !== b.id) setOverId(b.id);
                  }
                : undefined
            }
            onDragLeave={
              reorderable
                ? () => setOverId((cur) => (cur === b.id ? null : cur))
                : undefined
            }
            onDrop={
              reorderable
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    // 优先用 dataTransfer 里带的 id：React 状态下 dragId 未必已经刷新
                    let from = dragId;
                    try {
                      from = e.dataTransfer.getData("text/plain") || from;
                    } catch {
                      /* 读不到就退回 state */
                    }
                    if (from) moveMine(from, b.id);
                    setDragId(null);
                    setOverId(null);
                  }
                : undefined
            }
            onDragEnd={
              reorderable
                ? () => {
                    setDragId(null);
                    setOverId(null);
                  }
                : undefined
            }
          >
            <BrushCard
              brush={b}
              color={brush.color}
              active={matchesBrush(brush, b.patch) && (!pickedId || pickedId === b.id)}
              onPick={() => apply(b)}
              onMenu={(e) => {
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                // 贴边时往回收，别让菜单出屏
                setMenu({
                  x: Math.min(e.clientX, vw - 190),
                  y: Math.min(e.clientY, vh - 190),
                  b,
                });
              }}
            />
          </div>
        ))}
      </div>
      {menu && (
        <div className="bgl-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button type="button" role="menuitem" onClick={() => { apply(menu.b); setMenu(null); }}>
            套用这支笔
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { duplicateToMine(menu.b); setMenu(null); }}
          >
            复制一份到「我的」
          </button>
          {menu.b.cat === MINE_CAT && (
            <button type="button" role="menuitem" onClick={() => { renameMine(menu.b.id); setMenu(null); }}>
              重命名…
            </button>
          )}
          {/* 不想拖的时候也能挪：上移一位 / 下移一位 */}
          {menuMineIdx > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { moveMine(menu.b.id, mine[menuMineIdx - 1].id); setMenu(null); }}
            >
              上移一位
            </button>
          )}
          {menuMineIdx >= 0 && menuMineIdx < mine.length - 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { moveMine(menu.b.id, mine[menuMineIdx + 1].id); setMenu(null); }}
            >
              下移一位
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => { exportBrush(menu.b); setMenu(null); }}>
            导出 .strbrush
          </button>
          {menu.b.cat === MINE_CAT && (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => { setMenu(null); removeMine(menu.b.id); }}
            >
              删除这支笔
            </button>
          )}
        </div>
      )}
      {q && list.length === 0 && <p className="bgl-empty">{zh.options.brushGalleryEmpty}</p>}
      {!q && cat === RECENT_CAT && list.length === 0 && (
        <p className="bgl-empty">还没用过笔刷：挑一支画两笔，它就会排在这里</p>
      )}
      {!q && cat === MINE_CAT && list.length === 0 && (
        <p className="bgl-empty">还没有自己的笔：调好手感后点右上角「存当前笔刷」，下次一点就用</p>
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
