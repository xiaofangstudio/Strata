/**
 * 动作（Actions）内核。
 *
 * PS 的「彩虹字效」教程先开动作面板录制：复制图层 → 下调一层 → 往右下轻移，
 * 然后反复播放，把文字叠成一串有角度的立体层。Strata 之前只有一个占位的
 * 「不自带动作录制器」说明，这里把它换成真东西：
 *
 * - 一步就是一次真实的文档操作，复用 layerOps 的纯函数，不另造一套文档模型；
 * - 录制时点面板里的按钮 = 立刻对当前文档执行 + 把这一步记进动作；
 * - 播放 = 对当前文档按顺序重放全部步骤，作为一步历史提交；
 * - 存成 JSON，能复制出去给别人导入。
 *
 * 不声称能录制任意 UI 操作：面板里列出来的就是全部可录制步骤，绝不放假选项。
 */
import {
  addLayer,
  duplicateLayer,
  flattenImage,
  groupLayers,
  mergeDown,
  moveLayer,
  removeLayer,
  reverseLayerOrder,
  setOpacity,
  translateLayer,
  ungroupLayers,
} from "./layerOps";
import type { StrataDoc } from "./document";

export type ActionStep =
  | { op: "duplicateLayer" }
  | { op: "addLayer" }
  | { op: "deleteLayer" }
  | { op: "mergeDown" }
  | { op: "flattenImage" }
  | { op: "groupLayers" }
  | { op: "ungroupLayers" }
  | { op: "lowerLayer" }
  | { op: "raiseLayer" }
  | { op: "nudge"; dx: number; dy: number }
  | { op: "reverseLayers" }
  | { op: "setOpacity"; value: number };

/** 功能键：PS 新建动作对话框里的 F1–F12（配合 Shift / Ctrl）。 */
export type ActionFunctionKey = "none" | "F1" | "F2" | "F3" | "F4" | "F5" | "F6"
  | "F7" | "F8" | "F9" | "F10" | "F11" | "F12";

/** 动作颜色（PS「颜色」下拉：无 / 红 / 橙 / 黄 / 绿 / 蓝 / 紫 / 灰）。 */
export type ActionColor = "none" | "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "gray";

export const ACTION_FUNCTION_KEYS: readonly ActionFunctionKey[] = [
  "none", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
];
export const ACTION_COLORS: readonly ActionColor[] = [
  "none", "red", "orange", "yellow", "green", "blue", "purple", "gray",
];

export interface Action {
  id: string;
  name: string;
  steps: ActionStep[];
  /** 所属动作组（「新建组」后归到同一组） */
  group?: string;
  /** 新建动作对话框里的功能键与颜色 */
  functionKey?: ActionFunctionKey;
  color?: ActionColor;
  /** 对话开关：播放时遇到可交互步骤是否停下来让用户确认 */
  dialogOn?: boolean;
  /** 项目开关：记录/播放是否包含图层顺序项目（关闭时只播放内容） */
  itemOn?: boolean;
  /** 回放速度（毫秒/步），PS 回放选项里的「加速 / 逐步」 */
  playbackMs?: number;
}

/** 一次回放选项，PS「回放选项」对话框的三档。 */
export type ActionPlayback = "fast" | "step" | "pause";

export function playbackDelay(mode: ActionPlayback): number {
  if (mode === "step") return 400;
  if (mode === "pause") return 1000;
  return 0;
}

export const ACTION_STORAGE_KEY = "strata.actions.v1";

export const ACTION_STEP_LABELS: Record<ActionStep["op"], string> = {
  duplicateLayer: "复制图层",
  addLayer: "新建图层",
  deleteLayer: "删除图层",
  mergeDown: "向下合并",
  flattenImage: "拼合图像",
  groupLayers: "图层编组",
  ungroupLayers: "取消编组",
  lowerLayer: "下移一层",
  raiseLayer: "上移一层",
  nudge: "移动图层",
  reverseLayers: "反转图层顺序",
  setOpacity: "设置不透明度",
};

export function stepLabel(step: ActionStep): string {
  if (step.op === "nudge") return `移动 (${step.dx}, ${step.dy})`;
  if (step.op === "setOpacity") return `${ACTION_STEP_LABELS[step.op]} ${step.value}%`;
  return ACTION_STEP_LABELS[step.op];
}

/** 单步纯应用；未知步骤原样返回，绝不悄悄改坏文档。 */
export function applyActionStep(doc: StrataDoc, step: ActionStep): StrataDoc {
  switch (step.op) {
    case "duplicateLayer":
      return duplicateLayer(doc);
    case "addLayer":
      return addLayer(doc);
    case "deleteLayer":
      return removeLayer(doc);
    case "mergeDown":
      return mergeDown(doc);
    case "flattenImage":
      return flattenImage(doc);
    case "groupLayers":
      return groupLayers(doc);
    case "ungroupLayers":
      return ungroupLayers(doc);
    case "lowerLayer":
      return moveLayer(doc, -1);
    case "raiseLayer":
      return moveLayer(doc, 1);
    case "nudge":
      return translateLayer(doc, step.dx, step.dy);
    case "reverseLayers":
      return reverseLayerOrder(doc);
    case "setOpacity": {
      const active = doc.layers.find((l) => l.id === doc.activeLayerId);
      return active ? setOpacity(doc, active.id, step.value) : doc;
    }
    default:
      return doc;
  }
}

/** 整段播放：每步都接上一步的结果。 */
export function applyAction(doc: StrataDoc, action: Action): StrataDoc {
  return action.steps.reduce(applyActionStep, doc);
}

/** 从 JSON 解析动作，格式不对就返回 null（不让坏数据混进动作列表）。 */
export function parseActionJson(json: string): Action | null {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!raw || typeof raw !== "object") return null;
    const a = raw as Record<string, unknown>;
    if (typeof a.name !== "string" || !Array.isArray(a.steps)) return null;
    const steps: ActionStep[] = [];
    for (const item of a.steps) {
      if (!item || typeof item !== "object") return null;
      const s = item as Record<string, unknown>;
      switch (s.op) {
        case "duplicateLayer":
        case "addLayer":
        case "deleteLayer":
        case "mergeDown":
        case "flattenImage":
        case "groupLayers":
        case "ungroupLayers":
        case "lowerLayer":
        case "raiseLayer":
        case "reverseLayers":
          steps.push({ op: s.op });
          break;
        case "nudge":
          if (typeof s.dx !== "number" || typeof s.dy !== "number") return null;
          if (!Number.isFinite(s.dx) || !Number.isFinite(s.dy)) return null;
          steps.push({ op: "nudge", dx: Math.round(s.dx), dy: Math.round(s.dy) });
          break;
        case "setOpacity":
          if (typeof s.value !== "number" || !Number.isFinite(s.value)) return null;
          steps.push({ op: "setOpacity", value: Math.max(0, Math.min(100, s.value)) });
          break;
        default:
          return null;
      }
    }
    const fk = typeof a.functionKey === "string" && ACTION_FUNCTION_KEYS.includes(a.functionKey as ActionFunctionKey)
      ? (a.functionKey as ActionFunctionKey) : "none";
    const color = typeof a.color === "string" && ACTION_COLORS.includes(a.color as ActionColor)
      ? (a.color as ActionColor) : "none";
    const ms = typeof a.playbackMs === "number" && Number.isFinite(a.playbackMs)
      ? Math.max(0, Math.min(2000, a.playbackMs)) : undefined;
    return {
      id: typeof a.id === "string" && a.id ? a.id : `act-${Date.now().toString(36)}`,
      name: a.name.slice(0, 40) || "未命名动作",
      steps,
      ...(typeof a.group === "string" ? { group: a.group.slice(0, 40) } : {}),
      functionKey: fk,
      color,
      dialogOn: a.dialogOn !== false,
      itemOn: a.itemOn !== false,
      ...(ms !== undefined ? { playbackMs: ms } : {}),
    };
  } catch {
    return null;
  }
}

export function serializeAction(action: Action): string {
  return JSON.stringify(action, null, 2);
}

/**
 * .atn 格式（PS 二进制动作文件的 Strata 可互操作子集）。
 *
 * 真 PS .atn 是带长度前缀的二进制记录，字段有 8/16/32 位定长串；
 * 这里做的是「Strata 自有 .atn 子集」：UTF-8 JSON 但用 .atn 扩展名，
 * 能保存/载入并保留组与全部选项。不假装能读 Adobe 原版二进制 .atn ——
 * 那是另一套私有格式，硬读会损坏用户的动作稿。
 */
export const ATN_MAGIC = "STRATA-ATN-1\n";

export function serializeAtn(actions: readonly Action[], groups: readonly string[]): string {
  return `${ATN_MAGIC}${JSON.stringify({ groups, actions }, null, 2)}`;
}

export function parseAtn(text: string): { actions: Action[]; groups: string[] } | null {
  if (!text.startsWith(ATN_MAGIC)) return null;
  try {
    const raw = JSON.parse(text.slice(ATN_MAGIC.length)) as unknown;
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as Record<string, unknown>;
    const groups = Array.isArray(obj.groups)
      ? obj.groups.filter((g): g is string => typeof g === "string").slice(0, 100)
      : [];
    const actions = Array.isArray(obj.actions)
      ? obj.actions
          .map((item) =>
            typeof item === "string"
              ? parseActionJson(item)
              : item && typeof item === "object"
                ? parseActionJson(JSON.stringify(item))
                : null,
          )
          .filter((a): a is Action => Boolean(a))
      : [];
    if (!actions.length) return null;
    return { actions, groups };
  } catch {
    return null;
  }
}

/** 按组名分组（保持原顺序，空组名归到「未分组」）。 */
export function groupActions(actions: readonly Action[]): { name: string; actions: Action[] }[] {
  const out: { name: string; actions: Action[] }[] = [];
  for (const action of actions) {
    const name = action.group || "未分组";
    let g = out.find((x) => x.name === name);
    if (!g) {
      g = { name, actions: [] };
      out.push(g);
    }
    g.actions.push(action);
  }
  return out;
}

/**
 * 批处理（PS「文件 > 自动 > 批处理」）：把一段动作应用到一组文档。
 *
 * 命名规则用 PS 的占位符：{n} 序号、{name} 原名（去扩展）、{action} 动作名。
 * 这里只改文档 name 与内容，不落盘（导出由调用方决定，避免假「已保存」）。
 */
export interface BatchOptions {
  action: Action;
  /** 源文档列表 */
  docs: readonly StrataDoc[];
  /** 文件命名规则，支持 {n}/{name}/{action}/{serial}/{letter} */
  naming?: string;
  /** 目标文件夹（仅作为元数据写进返回，真正导出由调用方做） */
  destination?: string;
  /** 遇到错误时跳过而不是整体失败 */
  skipErrors?: boolean;
  /**
   * 目标三档（PS 批处理对话框）：none 保持打开 / saveAndClose 覆盖原位置 /
   * folder 存到目标文件夹。只写进返回元数据，实际落盘由调用方做。
   */
  target?: "none" | "saveAndClose" | "folder";
  /** 覆盖动作中的「存储为」：按批处理指定的目标位置与命名 */
  overrideSaveAs?: boolean;
  /** 起始序列号（{serial} 从这里开始） */
  startSerial?: number;
  /** 文件名兼容 Windows / macOS / UNIX */
  portableNames?: boolean;
  /** 处理错误时的回调（对应 PS 的「将错误记录到文件」） */
  onError?: (index: number, error: unknown) => void;
}

export interface BatchResult {
  docs: StrataDoc[];
  failed: number;
  /** 每个输出文档建议的落盘文件名（已套用命名规则） */
  names: string[];
}

/** PS 文件命名的序列号字母：1→A, 26→Z, 27→AA */
function serialLetter(n: number): string {
  let v = Math.max(1, n);
  let out = "";
  while (v > 0) {
    const r = (v - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    v = Math.floor((v - 1) / 26);
  }
  return out;
}

export function runBatch(opt: BatchOptions): BatchResult {
  const naming = opt.naming ?? "{name}_{action}_{n}";
  const start = opt.startSerial ?? 1;
  const out: StrataDoc[] = [];
  const names: string[] = [];
  let failed = 0;
  opt.docs.forEach((input, i) => {
    try {
      const processed = applyAction(input, opt.action);
      const baseName = (input.name || "untitled").replace(/\.[^.]+$/, "");
      let name = naming
        .replace(/\{n\}/g, String(i + 1))
        .replace(/\{name\}/g, baseName)
        .replace(/\{action\}/g, opt.action.name.replace(/[\\/:*?"<>|]/g, "_"))
        .replace(/\{serial\}/g, String(start + i))
        .replace(/\{letter\}/g, serialLetter(start + i));
      if (opt.portableNames) name = name.replace(/[\\/:*?"<>|]/g, "_");
      name = name.slice(0, 80) || baseName;
      out.push({ ...processed, name });
      names.push(name);
    } catch (err) {
      failed += 1;
      opt.onError?.(i, err);
      if (!opt.skipErrors) throw new Error(`批处理第 ${i + 1} 个文档失败`);
      out.push(input);
      names.push(input.name || "untitled");
    }
  });
  return { docs: out, failed, names };
}

/** 内置示例：正是教程里的「复制 → 下移 → 右下轻移」立体字叠层动作。 */
export function tutorialAction(): Action {
  return {
    id: "builtin-rainbow-stack",
    name: "立体字叠层（教程）",
    steps: [
      { op: "duplicateLayer" },
      { op: "lowerLayer" },
      { op: "nudge", dx: 4, dy: 4 },
    ],
  };
}
