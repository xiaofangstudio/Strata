/**
 * 文件 > 自动 > 条件模式更改（Conditional Mode Change）。
 *
 * PS 的语义不是「打开索引颜色对话框」，而是：
 *   1. 勾选一组可接受的源模式；
 *   2. 选一个目标模式；
 *   3. 只有当前文档模式命中源模式、且不等于目标模式时才真转换。
 *
 * 这条命令通常录进动作里批处理不同来源的图，所以「不转换」是正常结果，
 * 必须明确返回原因给 UI，不能悄悄什么都不做。纯函数，方便单测钉死语义。
 */
import type { StrataDoc } from "./document";
import { setColorMode, type ColorModeId, type ColorModeOptions } from "./imageOps";
import { grayscaleDocument } from "./layerOps";

/** PS「如果文档为」列出的八种源模式（顺序与官方对话框一致）。 */
export const CONDITIONAL_MODES: readonly ColorModeId[] = [
  "bitmap",
  "grayscale",
  "duotone",
  "indexed",
  "rgb",
  "cmyk",
  "lab",
  "multichannel",
];

export type ConditionalModeResult =
  /** 命中源模式且不同于目标，已经真转换 */
  | "convert"
  /** 当前模式没被勾选，按 PS 语义跳过 */
  | "unmatched"
  /** 当前模式已经是目标，无需转换 */
  | "same";

/**
 * 判定这次命令会做什么。空源模式集合视为「全部未命中」（PS 的「无」按钮）。
 */
export function conditionalModePlan(
  current: ColorModeId | undefined,
  sources: readonly ColorModeId[],
  target: ColorModeId,
): ConditionalModeResult {
  const mode: ColorModeId = current ?? "rgb";
  if (sources.length === 0 || !sources.includes(mode)) return "unmatched";
  return mode === target ? "same" : "convert";
}

/**
 * 按判定结果执行。不转换时原样返回同一个文档引用（不产生假的历史步骤）。
 *
 * grayscale 不在 setColorMode 的像素分派里，单独走 layerOps 的去色实现，
 * 并把 colorMode 元数据一并写回 —— 否则转换完保存又变回原模式。
 */
export function applyConditionalMode(
  doc: StrataDoc,
  sources: readonly ColorModeId[],
  target: ColorModeId,
  opts: ColorModeOptions = {},
): { doc: StrataDoc; result: ConditionalModeResult } {
  const result = conditionalModePlan(doc.colorMode, sources, target);
  if (result !== "convert") return { doc, result };
  const next = target === "grayscale"
    ? { ...grayscaleDocument(doc), colorMode: "grayscale" as const }
    : setColorMode(doc, target, opts);
  return { doc: next, result };
}

/** 把模式 id 映射到新建文档对话框已有的六语言标签键。 */
export function conditionalModeLabelKey(mode: ColorModeId): string {
  return `newDocMode${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;
}
