/**
 * 裁剪比例的小仓库（PS 的「比例」预设）。
 *
 * 为什么不放进编辑壳的 state：
 *   · 拖手柄时每次都要读比例，放 state 会让 1.6 万行的壳参与重渲染；
 *   · 选项条与编辑壳是两个隔了好几层的东西，走 props 要穿透一大串接口，
 *     这里就一个数字，用最小的订阅仓库最省事。
 *
 * 约定：value = 宽 / 高；null 表示「自由」。
 */
export interface CropRatioPreset {
  id: string;
  label: string;
  /** 宽 / 高；null = 自由 */
  value: number | null;
}

export const CROP_RATIOS: CropRatioPreset[] = [
  { id: "free", label: "自由", value: null },
  { id: "orig", label: "原始比例", value: 0 }, // 0 是占位，取用时替换成文档宽高比
  { id: "1:1", label: "1 : 1（方形）", value: 1 },
  { id: "3:2", label: "3 : 2（横）", value: 3 / 2 },
  { id: "2:3", label: "2 : 3（竖）", value: 2 / 3 },
  { id: "4:3", label: "4 : 3（横）", value: 4 / 3 },
  { id: "3:4", label: "3 : 4（竖）", value: 3 / 4 },
  { id: "5:4", label: "5 : 4（横）", value: 5 / 4 },
  { id: "4:5", label: "4 : 5（竖）", value: 4 / 5 },
  { id: "16:9", label: "16 : 9（宽屏）", value: 16 / 9 },
  { id: "9:16", label: "9 : 16（竖屏）", value: 9 / 16 },
  { id: "2.39:1", label: "2.39 : 1（宽银幕）", value: 2.39 },
];

let currentId = "free";
/** 当前锁定比例的数值；null = 自由（只有按住 Shift 才临时锁） */
let currentValue: number | null = null;
/** 文档宽高比，给「原始比例」用 */
let docAspect = 1;
const subs = new Set<() => void>();

function emit(): void {
  for (const fn of subs) fn();
}

export function subscribeCropRatio(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function getCropRatio(): number | null {
  return currentValue;
}

export function getCropRatioId(): string {
  return currentId;
}

/** 编辑壳在打开新文档时调一次，让「原始比例」跟着画布走 */
export function setCropRatioDocAspect(aspect: number): void {
  if (!Number.isFinite(aspect) || aspect <= 0) return;
  docAspect = aspect;
  if (currentId === "orig") {
    currentValue = docAspect;
    emit();
  }
}

export function setCropRatioId(id: string): void {
  const preset = CROP_RATIOS.find((r) => r.id === id);
  if (!preset) return;
  currentId = preset.id;
  currentValue = preset.value === 0 ? docAspect : preset.value;
  emit();
}

/** 数字版：给以后「自定义 w:h」用；传 null 回自由 */
export function setCropRatioValue(value: number | null): void {
  currentId = value == null ? "free" : "custom";
  currentValue = value;
  emit();
}
