import type { BrushSettings } from "../paint";

/**
 * 工具预设（PS 的 Tool Presets）：一个「工具 + 参数」的命名组合。
 * 与笔刷预设分开：笔刷预设只换笔，工具预设连工具一起换（比如
 * 「粉笔擦」= 橡皮 + 低硬度大间距，「硬边描线」= 画笔 + 100 硬度 0 间距）。
 */

export interface ToolPreset {
  id: string;
  label: string;
  tool: string;
  /** 画笔类工具才有；非画笔工具存 null，应用时不动笔刷 */
  brush: BrushSettings | null;
  at: number;
}

const KEY = "strata.tool.presets";
const MAX = 30;

let cached: ToolPreset[] | null = null;

function read(): ToolPreset[] {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as ToolPreset[]) : [];
    cached = Array.isArray(arr) ? arr.filter((p) => p && p.id && p.tool) : [];
  } catch {
    cached = [];
  }
  return cached;
}

function write(list: ToolPreset[]) {
  cached = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 只留内存 */
  }
  window.dispatchEvent(new CustomEvent("strata:tool-presets", { detail: list.length }));
}

export function listToolPresets(): ToolPreset[] {
  return read().slice().sort((a, b) => b.at - a.at);
}

export function saveToolPreset(
  label: string,
  tool: string,
  brush: BrushSettings | null,
): ToolPreset | null {
  const name = label.trim();
  if (!name) return null;
  const list = read().slice();
  const preset: ToolPreset = {
    id: `tp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label: name,
    tool,
    brush: brush ? { ...brush } : null,
    at: Date.now(),
  };
  const idx = list.findIndex((p) => p.label === name);
  if (idx >= 0) list[idx] = preset;
  else list.unshift(preset);
  write(list.slice(0, MAX));
  return preset;
}

export function removeToolPreset(id: string): void {
  write(read().filter((p) => p.id !== id));
}
