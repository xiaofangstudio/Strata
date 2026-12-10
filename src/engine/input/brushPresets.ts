import type { BrushSettings } from "../paint";

/**
 * 「我的笔刷预设」。
 *
 * 内置的 515 支是素材库，这里是用户自己调出来的一支 —— 存的是整份
 * BrushSettings（含笔尖/纹理/抖动/压感/平滑全部参数），点一下整套回灌。
 * 只存本地，不往工程文件里塞。
 */

export interface BrushPreset {
  id: string;
  name: string;
  /** 保存时的完整参数（体积很小，纯对象） */
  settings: BrushSettings;
  /** 保存时间戳，用于排序 */
  at: number;
}

const KEY = "strata.brush.presets";
const MAX = 40;

let cached: BrushPreset[] | null = null;

function read(): BrushPreset[] {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as BrushPreset[]) : [];
    cached = Array.isArray(arr) ? arr.filter((p) => p && p.id && p.settings) : [];
  } catch {
    cached = [];
  }
  return cached;
}

function write(list: BrushPreset[]) {
  cached = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 存不下就只用内存 */
  }
  window.dispatchEvent(new CustomEvent("strata:brush-presets", { detail: list.length }));
}

export function listBrushPresets(): BrushPreset[] {
  return read().slice().sort((a, b) => b.at - a.at);
}

export function saveBrushPreset(name: string, settings: BrushSettings): BrushPreset {
  const list = read().slice();
  const preset: BrushPreset = {
    id: `bp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || "未命名预设",
    settings: { ...settings },
    at: Date.now(),
  };
  // 同名直接覆盖，避免一屏全是「笔刷 1」
  const idx = list.findIndex((p) => p.name === preset.name);
  if (idx >= 0) list[idx] = preset;
  else list.unshift(preset);
  write(list.slice(0, MAX));
  return preset;
}

export function removeBrushPreset(id: string): void {
  write(read().filter((p) => p.id !== id));
}

export function brushPresetCount(): number {
  return read().length;
}

/** 导出成一段可复制的 JSON（换机器 / 跨平台搬预设用） */
export function exportBrushPresets(): string {
  return JSON.stringify({ app: "strata", kind: "brush-presets", v: 1, items: listBrushPresets() });
}

/**
 * 从 JSON 导入：同名覆盖、新的并入，返回真正导进来的条数。
 * 格式不认识就返回 -1，界面据此提示「这不是 Strata 的预设文件」。
 */
export function importBrushPresets(json: string): number {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return -1;
  }
  const obj = parsed as { kind?: string; items?: BrushPreset[] };
  const items = Array.isArray(obj?.items)
    ? obj.items
    : Array.isArray(parsed)
      ? (parsed as BrushPreset[])
      : null;
  if (!items) return -1;
  const list = read().slice();
  let added = 0;
  for (const it of items) {
    if (!it || !it.id || !it.settings) continue;
    const name = (it.name || "导入预设").trim();
    if (!name) continue;
    const at = list.findIndex((p) => p.name === name);
    const preset: BrushPreset = { id: it.id, name, settings: it.settings, at: it.at || Date.now() };
    if (at >= 0) list[at] = preset;
    else {
      list.unshift(preset);
      added++;
    }
  }
  write(list.slice(0, MAX));
  return added;
}
