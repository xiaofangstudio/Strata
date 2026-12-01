/**
 * 人像精修教程里的「工作层」一键搭好。
 *
 * 不是把教程截图塞进工程：这里落的是真的图层结构 ——
 * 黑白 + 强反差 S 曲线装进可开关的观察组；50% 灰在柔光模式下当 D&B 层；
 * 两条曲线各自带全黑蒙版，白笔刷在蒙版上刷哪里，哪里才提亮/压暗。
 * 之后所有修改都发生在新层/蒙版上，原图像素一根不动。
 */
import type { StrataDoc } from "./document";
import {
  createAdjustLayer,
  createGroupLayer,
  createLayer,
  createMask,
  newAdjustState,
  type AdjustState,
  type StrataLayer,
} from "./layer";

export type RetouchSetupKind =
  | "observationGroup"
  | "neutralGray"
  | "doubleCurve"
  | "fullDodgeBurn";

const S_CURVE = [
  { x: 0, y: 0 },
  { x: 0.25, y: 0.12 },
  { x: 0.5, y: 0.5 },
  { x: 0.75, y: 0.88 },
  { x: 1, y: 1 },
];

const LIFT_CURVE = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0.68 },
  { x: 1, y: 1 },
];

const DARKEN_CURVE = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0.32 },
  { x: 1, y: 1 },
];

function curves(points: readonly { x: number; y: number }[]): AdjustState {
  const state = newAdjustState("curves");
  state.curve = points.map((p) => ({ ...p }));
  return state;
}

/** 全黑蒙版：alpha=0，调整效果完全藏起来，等白笔刷一笔笔画出来。 */
function hiddenMask(layer: StrataLayer, width: number, height: number): StrataLayer {
  return { ...layer, mask: createMask(width, height), maskActive: true };
}

function observationLayers(): StrataLayer[] {
  const group = createGroupLayer("观察组");
  const bw = {
    ...createAdjustLayer("黑白（观察）", newAdjustState("bw")),
    parent: group.id,
  };
  const contrast = {
    ...createAdjustLayer("强反差（观察）", curves(S_CURVE)),
    parent: group.id,
  };
  // 组内子层必须紧挨在组下方，且顺序从下到上 —— 合成器靠这个不变式渲染整组。
  return [bw, contrast, group];
}

function neutralGrayLayer(doc: StrataDoc): StrataLayer {
  const layer = createLayer(doc.width, doc.height, "中性灰（柔光）", "#808080");
  layer.blend = "soft-light";
  return layer;
}

function doubleCurveLayers(doc: StrataDoc): StrataLayer[] {
  return [
    hiddenMask(createAdjustLayer("提亮（曲线）", curves(LIFT_CURVE)), doc.width, doc.height),
    hiddenMask(createAdjustLayer("压暗（曲线）", curves(DARKEN_CURVE)), doc.width, doc.height),
  ];
}

function colorWashLayer(doc: StrataDoc): StrataLayer {
  const layer = createLayer(doc.width, doc.height, "润色（颜色）");
  layer.blend = "color";
  layer.opacity = 25;
  return layer;
}

/**
 * 把选定的精修工作层插到当前栈顶。原图层与选区完全不动，随时能关观察组对照。
 */
export function setupRetouch(doc: StrataDoc, kind: RetouchSetupKind): StrataDoc {
  if (!doc.layers.length) return doc;
  let added: StrataLayer[] = [];
  let activeId: string | undefined;

  if (kind === "observationGroup") {
    added = observationLayers();
    activeId = added[added.length - 1].id;
  } else if (kind === "neutralGray") {
    const layer = neutralGrayLayer(doc);
    added = [layer];
    activeId = layer.id;
  } else if (kind === "doubleCurve") {
    added = doubleCurveLayers(doc);
    activeId = added[0].id;
  } else {
    const gray = neutralGrayLayer(doc);
    const double = doubleCurveLayers(doc);
    const wash = colorWashLayer(doc);
    added = [gray, ...double, wash, ...observationLayers()];
    activeId = gray.id;
  }

  return {
    ...doc,
    layers: [...doc.layers, ...added],
    activeLayerId: activeId ?? doc.activeLayerId,
    dirty: true,
  };
}
