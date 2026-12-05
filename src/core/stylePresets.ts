/**
 * 图层样式库与「设置为默认值」的存读（纯函数，不碰 DOM / localStorage）。
 *
 * 对齐 PS 图层样式对话框底部的三个按钮：
 *  - 新建样式…：把当前图层的整串样式存成命名预设，之后一键套到别的图层；
 *  - 设置为默认值 / 复位为默认值：按「效果类型」存默认参数，新加同类效果
 *    就用这套参数起步。
 *
 * 数据来自 localStorage，可能被旧版本 / 手改写脏，所以统一走白名单净化：
 * 只认 STYLE_DEFS 里存在的效果 id，字段缺失回退到出厂默认，坏条目整条丢弃。
 */
import {
  STYLE_DEFS,
  cloneStyle,
  newLayerStyle,
  type LayerStyle,
  type StyleId,
} from "./layer";

const PRESET_KEY = "strata.stylePresets.v1";
const DEFAULT_KEY = "strata.styleDefaults.v1";

export interface StylePreset {
  name: string;
  styles: LayerStyle[];
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageOr(storage: StorageLike | null | undefined): StorageLike | null {
  if (storage) return storage;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

function readJson(storage: StorageLike | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 把任意输入规整成一条合法样式（未知效果 / 字段缺失回退出厂默认）。 */
function sanitizeStyle(input: unknown): LayerStyle | null {
  if (!input || typeof input !== "object") return null;
  const src = input as Record<string, unknown>;
  const id = typeof src.id === "string" && STYLE_DEFS.some((d) => d.id === src.id)
    ? (src.id as StyleId)
    : null;
  if (!id) return null;
  const base = newLayerStyle(id);
  const merged: LayerStyle = { ...base, ...(src as Partial<LayerStyle>) };
  merged.id = id;
  merged.enabled = typeof src.enabled === "boolean" ? src.enabled : base.enabled;
  if (Array.isArray(src.gradientStops)) {
    merged.gradientStops = (src.gradientStops as Array<Record<string, unknown>>)
      .filter((st) => st && typeof st.at === "number" && typeof st.color === "string")
      .map((st) => ({
        at: Math.max(0, Math.min(1, typeof st.at === "number" ? st.at : 0)),
        color: String(st.color),
        alpha: Math.max(0, Math.min(100, typeof st.alpha === "number" ? st.alpha : 100)),
      }));
  }
  return cloneStyle(merged);
}

function sanitizeStyles(input: unknown): LayerStyle[] {
  if (!Array.isArray(input)) return [];
  return input
    .map(sanitizeStyle)
    .filter((s): s is LayerStyle => s !== null);
}

/** 读样式预设库；任何异常都返回空表，绝不抛。 */
export function loadStylePresets(storage?: StorageLike | null): StylePreset[] {
  const data = readJson(storageOr(storage), PRESET_KEY);
  if (!Array.isArray(data)) return [];
  const out: StylePreset[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const src = item as Record<string, unknown>;
    const name = typeof src.name === "string" ? src.name.trim() : "";
    const styles = sanitizeStyles(src.styles);
    if (!name || styles.length === 0) continue;
    out.push({ name, styles });
  }
  return out;
}

/** 存一条样式预设；同名覆盖。返回是否成功（隐私模式可能抛）。 */
export function saveStylePreset(
  name: string,
  styles: readonly LayerStyle[],
  storage?: StorageLike | null,
): boolean {
  const clean = name.trim();
  if (!clean) return false;
  const list = sanitizeStyles(styles);
  if (list.length === 0) return false;
  const all = loadStylePresets(storage).filter((p) => p.name !== clean);
  all.push({ name: clean, styles: list });
  return writeJson(storageOr(storage), PRESET_KEY, all);
}

/** 删除一条预设；返回是否真的删了。 */
export function deleteStylePreset(name: string, storage?: StorageLike | null): boolean {
  const all = loadStylePresets(storage);
  const next = all.filter((p) => p.name !== name);
  if (next.length === all.length) return false;
  return writeJson(storageOr(storage), PRESET_KEY, next);
}

/** 按效果类型读用户默认参数；没有就用出厂默认。 */
export function styleDefaultOf(id: StyleId, storage?: StorageLike | null): LayerStyle {
  const data = readJson(storageOr(storage), DEFAULT_KEY);
  if (data && typeof data === "object") {
    const found = sanitizeStyle((data as Record<string, unknown>)[id]);
    if (found && found.id === id) return found;
  }
  return newLayerStyle(id);
}

/** 把某条样式实例设为该效果的默认值。 */
export function saveStyleDefault(style: LayerStyle, storage?: StorageLike | null): boolean {
  const clean = sanitizeStyle(style);
  if (!clean) return false;
  const data = readJson(storageOr(storage), DEFAULT_KEY);
  const table: Record<string, unknown> =
    data && typeof data === "object" ? { ...(data as Record<string, unknown>) } : {};
  table[clean.id] = clean;
  return writeJson(storageOr(storage), DEFAULT_KEY, table);
}

/** 清掉某效果的用户默认值，回到出厂默认。 */
export function clearStyleDefault(id: StyleId, storage?: StorageLike | null): boolean {
  const data = readJson(storageOr(storage), DEFAULT_KEY);
  if (!(data && typeof data === "object")) return false;
  const table = { ...(data as Record<string, unknown>) };
  if (!(id in table)) return false;
  delete table[id];
  return writeJson(storageOr(storage), DEFAULT_KEY, table);
}

/* ---------------------------------------------------------- 自定等高线预设 */

const CONTOUR_KEY = "strata.contourPresets.v1";

export interface ContourPresetItem {
  name: string;
  pts: { x: number; y: number }[];
}

function sanitizePts(input: unknown): { x: number; y: number }[] | null {
  if (!Array.isArray(input) || input.length < 2) return null;
  const pts = input
    .filter((p) => p && typeof p === "object")
    .map((p) => {
      const src = p as Record<string, unknown>;
      const x = typeof src.x === "number" && Number.isFinite(src.x) ? Math.max(0, Math.min(1, src.x)) : null;
      const y = typeof src.y === "number" && Number.isFinite(src.y) ? Math.max(0, Math.min(1, src.y)) : null;
      return x === null || y === null ? null : { x, y };
    })
    .filter((p): p is { x: number; y: number } => p !== null)
    .sort((a, b) => a.x - b.x);
  return pts.length >= 2 ? pts : null;
}

/** 读自定等高线预设。 */
export function loadContourPresets(storage?: StorageLike | null): ContourPresetItem[] {
  const data = readJson(storageOr(storage), CONTOUR_KEY);
  if (!Array.isArray(data)) return [];
  const out: ContourPresetItem[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const src = item as Record<string, unknown>;
    const name = typeof src.name === "string" ? src.name.trim() : "";
    const pts = sanitizePts(src.pts);
    if (name && pts) out.push({ name, pts });
  }
  return out;
}

/** 存一条自定等高线预设；同名覆盖。 */
export function saveContourPreset(
  name: string,
  pts: readonly { x: number; y: number }[],
  storage?: StorageLike | null,
): boolean {
  const clean = name.trim();
  const safe = sanitizePts(pts);
  if (!clean || !safe) return false;
  const all = loadContourPresets(storage).filter((p) => p.name !== clean);
  all.push({ name: clean, pts: safe });
  return writeJson(storageOr(storage), CONTOUR_KEY, all);
}

/** 删除一条自定等高线预设。 */
export function deleteContourPreset(name: string, storage?: StorageLike | null): boolean {
  const all = loadContourPresets(storage);
  const next = all.filter((p) => p.name !== name);
  if (next.length === all.length) return false;
  return writeJson(storageOr(storage), CONTOUR_KEY, next);
}
