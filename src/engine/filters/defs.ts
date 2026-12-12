/**
 * 滤镜注册表（FilterDef）。
 *
 * 每个滤镜 = 一份参数表 + 一个纯像素内核（kernels.ts）。菜单、参数弹窗、
 * 实时预览、落盘应用全部读这份表，新增滤镜只改这里，不碰 UI 代码。
 *
 * 试点三件（高斯模糊 / USM 锐化 / 添加杂色）与第一批模糊、锐化、杂色、
 * 像素化滤镜都注册在此；内核算法 Ported from ArtCraft PhotoCraft
 * (crates/algo/src/{blur,sharpen,noise,pixelate}.rs)，MIT / Apache-2.0。
 */
import {
  addNoise,
  average,
  boxBlur,
  clouds,
  convolve3x3,
  crystallize,
  deInterlace,
  differenceClouds,
  diffuse,
  dustAndScratch,
  emboss,
  extrude,
  facet,
  fibers,
  findEdges,
  fragment,
  gaussianBlur,
  grain,
  halftone,
  highPass,
  maximum,
  median,
  mezzotint,
  minimum,
  motionBlur,
  mosaic,
  ntscColors,
  offset,
  oilPaint,
  patchwork,
  pinch,
  pointillize,
  polarCoordinates,
  radialSpin,
  radialZoom,
  reduceNoise,
  redEyeRemove,
  ripple,
  sharpenKernel,
  shear,
  skinSmooth,
  solarize,
  surfaceBlur,
  tiles,
  traceContour,
  twirl,
  unsharpMask,
  wave,
  watercolor,
  wind,
  zigZag,
  type RgbaBuffer,
} from "./kernels";
import {
  colorHalftone,
  fieldBlur,
  hsbHsl,
  irisBlur,
  lensBlur,
  pathBlur,
  shapeBlur,
  smartBlur,
  spinBlur,
  tiltShift,
} from "./gallery";
import { displaceWithMap, glass, reedGlass } from "./glass";
import { flame, lensFlare, lightingEffects, pictureFrame, tree } from "./renderFx";
import { adaptiveWideAngle, lensCorrection } from "./lens";
import {
  accentedEdges,
  angledStrokes,
  basRelief,
  chalkCharcoal,
  charcoal,
  chrome,
  coloredPencil,
  conteCrayon,
  craquelure,
  crosshatch,
  cutout,
  darkStrokes,
  diffuseGlow,
  dryBrush,
  filmGrain,
  fresco,
  glowingEdges,
  graphicPen,
  inkOutlines,
  mosaicTiles,
  neonGlow,
  notePaper,
  oceanRipple,
  paintDaubs,
  paletteKnife,
  photocopy,
  plaster,
  plasticWrap,
  posterEdges,
  reticulation,
  roughPastels,
  smudgeStick,
  spatter,
  sponge,
  sprayedStrokes,
  stainedGlass,
  stamp,
  sumiE,
  texturizer,
  tornEdges,
  underpainting,
  waterPaper,
} from "./legacyFilters";

/** 一个滤镜参数。与调整层的 AdjustParam 字段语义一致，弹窗直接复用样式。 */
export interface FilterParam {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  /** 显示保留的小数位，默认 0 */
  dec?: number;
  /** 离散选项（径向模糊的「旋转/缩放」等），有此项时弹窗渲染 <select> */
  choices?: readonly { label: string; value: number }[];
  /** 外置纹理 / 置换图 id：弹窗渲染「载入文件」按钮，不渲染滑块 */
  file?: boolean;
}

export type FilterGroup =
  | "blur"
  | "blurGallery"
  | "sharpen"
  | "noise"
  | "pixelate"
  | "distort"
  | "brushStrokes"
  | "stylize"
  | "sketch"
  | "texture"
  | "artistic"
  | "other"
  | "render"
  | "video"
  | "retouch";

export interface FilterDef {
  /** 全局唯一 id，同时是菜单 id（filter.blur.gaussianBlur 等） */
  id: string;
  label: string;
  group: FilterGroup;
  params: FilterParam[];
  apply(src: RgbaBuffer, p: Record<string, number>): RgbaBuffer;
}

/** 按滤镜定义生成一份默认参数。 */
export function filterParams(def: FilterDef): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of def.params) out[p.id] = p.def;
  return out;
}

/** 按菜单 id 找滤镜定义。 */
export function filterDef(id: string): FilterDef | undefined {
  return FILTER_DEFS.find((d) => d.id === id);
}

/* ---------------------------------------------------------------- 模糊 */

const BLUR_DEFS: FilterDef[] = [
  {
    id: "filter.blur.gaussianBlur",
    label: "高斯模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 0.1, max: 250, step: 0.1, def: 4, dec: 1, unit: " 像素" },
    ],
    apply: (b, p) => gaussianBlur(b, p.radius),
  },
  {
    id: "filter.blur.blur",
    label: "模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 100, step: 1, def: 3, unit: " 像素" },
    ],
    apply: (b, p) => boxBlur(b, p.radius),
  },
  {
    id: "filter.blur.boxBlur",
    label: "方框模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 250, step: 1, def: 8, unit: " 像素" },
    ],
    apply: (b, p) => boxBlur(b, p.radius),
  },
  {
    id: "filter.blur.blurMore",
    label: "进一步模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 100, step: 1, def: 6, unit: " 像素" },
    ],
    apply: (b, p) => boxBlur(boxBlur(b, p.radius), p.radius),
  },
  {
    id: "filter.blur.motionBlur",
    label: "动感模糊",
    group: "blur",
    params: [
      { id: "angle", label: "角度", min: -90, max: 90, step: 1, def: 0, unit: "°" },
      { id: "distance", label: "距离", min: 1, max: 999, step: 1, def: 20, unit: " 像素" },
    ],
    apply: (b, p) => motionBlur(b, p.angle, p.distance),
  },
  {
    id: "filter.blur.radialBlur",
    label: "径向模糊",
    group: "blur",
    params: [
      {
        id: "method",
        label: "方法",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "旋转", value: 0 },
          { label: "缩放", value: 1 },
        ],
      },
      { id: "amount", label: "数量", min: 1, max: 100, step: 1, def: 20, unit: "%" },
      { id: "quality", label: "品质（采样步数）", min: 2, max: 32, step: 1, def: 10 },
    ],
    apply: (b, p) =>
      p.method === 1
        ? radialZoom(b, p.amount, p.quality)
        : radialSpin(b, p.amount, p.quality),
  },
  {
    id: "filter.blur.surfaceBlur",
    label: "特殊模糊（表面）",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 100, step: 1, def: 5, unit: " 像素" },
      { id: "threshold", label: "阈值", min: 1, max: 255, step: 1, def: 24, unit: " 色阶" },
    ],
    apply: (b, p) => surfaceBlur(b, p.radius, p.threshold),
  },
];

/* ---------------------------------------------------------------- 锐化 */

const SHARPEN_DEFS: FilterDef[] = [
  {
    id: "filter.sharpen.sharpen",
    label: "锐化",
    group: "sharpen",
    params: [
      { id: "strength", label: "强度", min: 0.1, max: 10, step: 0.1, dec: 1, def: 1, unit: " 倍" },
    ],
    apply: (b, p) => convolve3x3(b, sharpenKernel(p.strength)),
  },
  {
    id: "filter.sharpen.sharpenMore",
    label: "进一步锐化",
    group: "sharpen",
    params: [
      { id: "strength", label: "强度", min: 0.1, max: 10, step: 0.1, dec: 1, def: 2, unit: " 倍" },
    ],
    apply: (b, p) => convolve3x3(b, sharpenKernel(p.strength)),
  },
  {
    id: "filter.sharpen.sharpenEdges",
    label: "锐化边缘",
    group: "sharpen",
    params: [
      { id: "strength", label: "强度", min: 1, max: 10, step: 1, def: 2 },
    ],
    apply: (b, p) => convolve3x3(b, sharpenKernel(p.strength)),
  },
  {
    id: "filter.sharpen.unsharpMask",
    label: "USM 锐化",
    group: "sharpen",
    params: [
      { id: "amount", label: "数量", min: 0, max: 500, step: 1, def: 100, unit: "%" },
      { id: "radius", label: "半径", min: 0.1, max: 100, step: 0.1, def: 2, dec: 1, unit: " 像素" },
      { id: "threshold", label: "阈值", min: 0, max: 255, step: 1, def: 3, unit: " 色阶" },
    ],
    apply: (b, p) => unsharpMask(b, p.radius, p.amount, p.threshold),
  },
  {
    id: "filter.sharpen.smartSharpen",
    label: "智能锐化",
    group: "sharpen",
    params: [
      { id: "amount", label: "数量", min: 0, max: 300, step: 1, def: 100, unit: "%" },
      { id: "radius", label: "半径", min: 0.1, max: 50, step: 0.1, def: 1.5, dec: 1, unit: " 像素" },
      { id: "threshold", label: "减少杂色（阈值）", min: 0, max: 100, step: 1, def: 12, unit: "%" },
    ],
    apply: (b, p) => {
      // 先轻降噪再 USM，即 PS「减少杂色」+ USM 的组合语义
      const denoised = reduceNoise(b, p.threshold * 0.5);
      return unsharpMask(denoised, p.radius, p.amount, 2);
    },
  },
];

/* ---------------------------------------------------------------- 杂色 */

const NOISE_DEFS: FilterDef[] = [
  {
    id: "filter.noise.addNoise",
    label: "添加杂色",
    group: "noise",
    params: [
      { id: "amount", label: "数量", min: 0, max: 100, step: 1, def: 5, unit: "%" },
      {
        id: "monochrome",
        label: "分布",
        min: 0,
        max: 1,
        step: 1,
        def: 1,
        choices: [
          { label: "彩色", value: 0 },
          { label: "单色", value: 1 },
        ],
      },
    ],
    apply: (b, p) => addNoise(b, p.amount, p.monochrome === 1),
  },
  {
    id: "filter.noise.despeckle",
    label: "去斑",
    group: "noise",
    params: [
      { id: "radius", label: "半径", min: 1, max: 6, step: 1, def: 1, unit: " 像素" },
    ],
    apply: (b, p) => median(b, p.radius),
  },
  {
    id: "filter.noise.median",
    label: "中间值",
    group: "noise",
    params: [
      { id: "radius", label: "半径", min: 1, max: 16, step: 1, def: 2, unit: " 像素" },
    ],
    apply: (b, p) => median(b, p.radius),
  },
  {
    id: "filter.noise.dustAndScratches",
    label: "蒙尘与划痕",
    group: "noise",
    params: [
      { id: "radius", label: "半径", min: 1, max: 16, step: 1, def: 2, unit: " 像素" },
      { id: "threshold", label: "阈值", min: 0, max: 128, step: 1, def: 20, unit: " 色阶" },
    ],
    apply: (b, p) => dustAndScratch(b, p.radius, p.threshold),
  },
  {
    id: "filter.noise.reduceNoise",
    label: "减少杂色",
    group: "noise",
    params: [
      { id: "strength", label: "强度", min: 0, max: 100, step: 1, def: 50, unit: "%" },
    ],
    apply: (b, p) => reduceNoise(b, p.strength),
  },
];

/* ---------------------------------------------------------------- 像素化 */

const PIXELATE_DEFS: FilterDef[] = [
  {
    id: "filter.pixelate.mosaic",
    label: "彩块化",
    group: "pixelate",
    params: [
      { id: "size", label: "单元格大小", min: 2, max: 200, step: 1, def: 12, unit: " 像素" },
    ],
    apply: (b, p) => mosaic(b, p.size),
  },
  {
    id: "filter.pixelate.crystallize",
    label: "晶格化",
    group: "pixelate",
    params: [
      { id: "size", label: "单元格大小", min: 2, max: 200, step: 1, def: 16, unit: " 像素" },
    ],
    apply: (b, p) => crystallize(b, p.size),
  },
  {
    id: "filter.pixelate.fragment",
    label: "碎片",
    group: "pixelate",
    params: [
      { id: "offset", label: "偏移", min: 1, max: 20, step: 1, def: 4, unit: " 像素" },
    ],
    apply: (b, p) => fragment(b, p.offset),
  },
  {
    id: "filter.pixelate.mezzotint",
    label: "铜版雕刻",
    group: "pixelate",
    params: [
      { id: "density", label: "密度", min: 1, max: 100, step: 1, def: 25, unit: "%" },
    ],
    apply: (b, p) => mezzotint(b, p.density),
  },
];

/* ---------------------------------------------------------------- 扭曲 */

const DISTORT_DEFS: FilterDef[] = [
  {
    id: "filter.distort.twirl",
    label: "旋转扭曲",
    group: "distort",
    params: [
      { id: "angle", label: "角度", min: -999, max: 999, step: 1, def: 180, unit: "°" },
      { id: "radius", label: "半径", min: 1, max: 100, step: 1, def: 100, unit: "%" },
    ],
    apply: (b, p) => twirl(b, p.angle, p.radius),
  },
  {
    id: "filter.distort.wave",
    label: "波浪",
    group: "distort",
    params: [
      { id: "amplitude", label: "波幅", min: 0, max: 100, step: 1, def: 8, unit: " 像素" },
      { id: "wavelength", label: "波长", min: 2, max: 400, step: 1, def: 60, unit: " 像素" },
    ],
    apply: (b, p) => wave(b, p.amplitude, p.wavelength),
  },
  {
    id: "filter.distort.ripple",
    label: "波纹",
    group: "distort",
    params: [
      { id: "amount", label: "数量", min: 0, max: 200, step: 1, def: 40, unit: "%" },
      { id: "size", label: "波纹间距", min: 2, max: 400, step: 1, def: 48, unit: " 像素" },
    ],
    apply: (b, p) => ripple(b, p.amount, p.size),
  },
  {
    id: "filter.distort.pinch",
    label: "挤压",
    group: "distort",
    params: [
      { id: "amount", label: "数量", min: -100, max: 100, step: 1, def: 50, unit: "%" },
    ],
    apply: (b, p) => pinch(b, p.amount),
  },
  {
    id: "filter.distort.spherize",
    label: "球面化",
    group: "distort",
    params: [
      { id: "amount", label: "数量", min: -100, max: 100, step: 1, def: -50, unit: "%" },
    ],
    apply: (b, p) => pinch(b, p.amount),
  },
];

/* ---------------------------------------------------------------- 风格化 */

const STYLIZE_DEFS: FilterDef[] = [
  {
    id: "filter.stylize.findEdges",
    label: "查找边缘",
    group: "stylize",
    params: [
      { id: "amount", label: "数量", min: 1, max: 300, step: 1, def: 100, unit: "%" },
      {
        id: "invert",
        label: "反相",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "白底黑线", value: 0 },
          { label: "黑底白线", value: 1 },
        ],
      },
    ],
    apply: (b, p) => findEdges(b, p.amount, p.invert),
  },
  {
    id: "filter.stylize.emboss",
    label: "浮雕效果",
    group: "stylize",
    params: [
      { id: "angle", label: "角度", min: -180, max: 180, step: 1, def: 135, unit: "°" },
      { id: "height", label: "高度", min: 1, max: 20, step: 1, def: 3, unit: " 像素" },
      { id: "amount", label: "数量", min: 1, max: 300, step: 1, def: 100, unit: "%" },
    ],
    apply: (b, p) => emboss(b, p.angle, p.height, p.amount),
  },
  {
    id: "filter.stylize.solarize",
    label: "曝光过度",
    group: "stylize",
    params: [
      { id: "threshold", label: "阈值", min: 1, max: 254, step: 1, def: 128, unit: " 色阶" },
    ],
    apply: (b, p) => solarize(b, p.threshold),
  },
  {
    id: "filter.stylize.wind",
    label: "风",
    group: "stylize",
    params: [
      { id: "strength", label: "强度", min: 1, max: 80, step: 1, def: 20, unit: " 像素" },
    ],
    apply: (b, p) => wind(b, p.strength),
  },
  {
    id: "filter.stylize.oilPaint",
    label: "油画",
    group: "stylize",
    params: [
      { id: "radius", label: "笔触半径", min: 1, max: 6, step: 1, def: 3, unit: " 像素" },
    ],
    apply: (b, p) => oilPaint(b, p.radius),
  },
];

/* ---------------------------------------------------------------- 素描 */

const SKETCH_DEFS: FilterDef[] = [
  {
    id: "filter.sketch.halftone",
    label: "半调图案",
    group: "sketch",
    params: [
      { id: "size", label: "单元格大小", min: 2, max: 64, step: 1, def: 8, unit: " 像素" },
    ],
    apply: (b, p) => halftone(b, p.size),
  },
];

/* ---------------------------------------------------------------- 纹理 */

const TEXTURE_DEFS: FilterDef[] = [
  {
    id: "filter.texture.grain",
    label: "颗粒",
    group: "texture",
    params: [
      { id: "amount", label: "强度", min: 1, max: 100, step: 1, def: 12, unit: "%" },
    ],
    apply: (b, p) => grain(b, p.amount),
  },
  {
    id: "filter.texture.patchwork",
    label: "拼缀图",
    group: "texture",
    params: [
      { id: "size", label: "方块大小", min: 2, max: 100, step: 1, def: 12, unit: " 像素" },
    ],
    apply: (b, p) => patchwork(b, p.size),
  },
];

/* ---------------------------------------------------------------- 艺术效果 */

const ARTISTIC_DEFS: FilterDef[] = [
  {
    id: "filter.artistic.watercolor",
    label: "水彩",
    group: "artistic",
    params: [
      { id: "smoothing", label: "画笔细节", min: 1, max: 6, step: 1, def: 2, unit: " 像素" },
    ],
    apply: (b, p) => watercolor(b, p.smoothing),
  },
];

/* ------------------------------------------------------- 第三批：补齐菜单条目 */

const BLUR_EXTRA_DEFS: FilterDef[] = [
  {
    id: "filter.blur.average",
    label: "平均",
    group: "blur",
    params: [
      { id: "mix", label: "强度", min: 0, max: 100, step: 1, def: 100, unit: "%" },
    ],
    apply: (b, p) => average(b, p.mix),
  },
];

const OTHER_DEFS: FilterDef[] = [
  {
    id: "filter.other.highPass",
    label: "高反差保留",
    group: "other",
    params: [
      { id: "radius", label: "半径", min: 0.1, max: 250, step: 0.1, def: 4, dec: 1, unit: " 像素" },
    ],
    apply: (b, p) => highPass(b, p.radius),
  },
  {
    id: "filter.other.maximum",
    label: "最大值",
    group: "other",
    params: [
      { id: "radius", label: "半径", min: 1, max: 10, step: 1, def: 1, unit: " 像素" },
    ],
    apply: (b, p) => maximum(b, p.radius),
  },
  {
    id: "filter.other.minimum",
    label: "最小值",
    group: "other",
    params: [
      { id: "radius", label: "半径", min: 1, max: 10, step: 1, def: 1, unit: " 像素" },
    ],
    apply: (b, p) => minimum(b, p.radius),
  },
  {
    id: "filter.other.offset",
    label: "位移",
    group: "other",
    params: [
      { id: "dx", label: "水平", min: -500, max: 500, step: 1, def: 100, unit: " 像素" },
      { id: "dy", label: "垂直", min: -500, max: 500, step: 1, def: 0, unit: " 像素" },
    ],
    apply: (b, p) => offset(b, p.dx, p.dy),
  },
  {
    id: "filter.other.custom",
    label: "自定",
    group: "other",
    params: [
      { id: "k0", label: "核 1", min: -20, max: 20, step: 1, def: 0 },
      { id: "k1", label: "核 2", min: -20, max: 20, step: 1, def: 0 },
      { id: "k2", label: "核 3", min: -20, max: 20, step: 1, def: 0 },
      { id: "k3", label: "核 4", min: -20, max: 20, step: 1, def: 0 },
      { id: "k4", label: "核 5（中心）", min: -20, max: 20, step: 1, def: 1 },
      { id: "k5", label: "核 6", min: -20, max: 20, step: 1, def: 0 },
      { id: "k6", label: "核 7", min: -20, max: 20, step: 1, def: 0 },
      { id: "k7", label: "核 8", min: -20, max: 20, step: 1, def: 0 },
      { id: "k8", label: "核 9", min: -20, max: 20, step: 1, def: 0 },
      { id: "divisor", label: "缩放", min: -50, max: 50, step: 1, def: 1 },
      { id: "bias", label: "位移量", min: -255, max: 255, step: 1, def: 0 },
    ],
    apply: (b, p) =>
      convolve3x3(
        b,
        [p.k0, p.k1, p.k2, p.k3, p.k4, p.k5, p.k6, p.k7, p.k8],
        p.divisor,
        p.bias,
      ),
  },
];

const PIXELATE_EXTRA_DEFS: FilterDef[] = [
  {
    id: "filter.pixelate.facet",
    label: "多面体",
    group: "pixelate",
    params: [
      { id: "threshold", label: "阈值", min: 1, max: 50, step: 1, def: 10, unit: " 色阶" },
    ],
    apply: (b, p) => facet(b, p.threshold),
  },
  {
    id: "filter.pixelate.pointillize",
    label: "点状化",
    group: "pixelate",
    params: [
      { id: "size", label: "单元格大小", min: 2, max: 100, step: 1, def: 8, unit: " 像素" },
    ],
    apply: (b, p) => pointillize(b, p.size),
  },
];

const DISTORT_EXTRA_DEFS: FilterDef[] = [
  {
    id: "filter.distort.zigZag",
    label: "锯齿",
    group: "distort",
    params: [
      { id: "amount", label: "数量", min: 1, max: 100, step: 1, def: 10, unit: " 像素" },
      { id: "ridges", label: "起伏", min: 1, max: 20, step: 1, def: 5 },
    ],
    apply: (b, p) => zigZag(b, p.amount, p.ridges),
  },
  {
    id: "filter.distort.shear",
    label: "切变",
    group: "distort",
    params: [
      { id: "amount", label: "数量", min: 0, max: 200, step: 1, def: 20, unit: " 像素" },
      { id: "phase", label: "相位", min: -180, max: 180, step: 1, def: 0, unit: "°" },
    ],
    apply: (b, p) => shear(b, p.amount, p.phase),
  },
  {
    id: "filter.distort.polarCoordinates",
    label: "极坐标",
    group: "distort",
    params: [
      {
        id: "mode",
        label: "方式",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "矩形到极坐标", value: 0 },
          { label: "极坐标到矩形", value: 1 },
        ],
      },
    ],
    apply: (b, p) => polarCoordinates(b, p.mode),
  },
];

const STYLIZE_EXTRA_DEFS: FilterDef[] = [
  {
    id: "filter.stylize.diffuse",
    label: "扩散",
    group: "stylize",
    params: [
      { id: "amount", label: "数量", min: 1, max: 20, step: 1, def: 3, unit: " 像素" },
      {
        id: "mode",
        label: "方式",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "正常", value: 0 },
          { label: "变暗", value: 1 },
          { label: "变亮", value: 2 },
        ],
      },
    ],
    apply: (b, p) => diffuse(b, p.amount, p.mode),
  },
  {
    id: "filter.stylize.tiles",
    label: "拼贴",
    group: "stylize",
    params: [
      { id: "size", label: "拼贴大小", min: 2, max: 100, step: 1, def: 12, unit: " 像素" },
      { id: "offset", label: "偏移", min: 0, max: 100, step: 1, def: 6, unit: " 像素" },
    ],
    apply: (b, p) => tiles(b, p.size, p.offset),
  },
  {
    id: "filter.stylize.traceContour",
    label: "等高线",
    group: "stylize",
    params: [
      { id: "level", label: "色阶", min: 0, max: 255, step: 1, def: 128 },
    ],
    apply: (b, p) => traceContour(b, p.level),
  },
  {
    id: "filter.stylize.extrude",
    label: "凸出",
    group: "stylize",
    params: [
      { id: "size", label: "大小", min: 2, max: 100, step: 1, def: 12, unit: " 像素" },
      { id: "depth", label: "深度", min: 1, max: 50, step: 1, def: 8, unit: " 像素" },
    ],
    apply: (b, p) => extrude(b, p.size, p.depth),
  },
];

/* -------------------------------------------------- 镜头校正 / 自适应广角 */

const LENS_DEFS: FilterDef[] = [
  {
    id: "filter.lensCorrection",
    label: "镜头校正",
    group: "distort",
    params: [
      { id: "distortion", label: "桶形/枕形畸变", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "vertical", label: "垂直透视", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "horizontal", label: "水平透视", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "ca", label: "色差校正", min: -20, max: 20, step: 1, def: 0, unit: " 像素" },
      { id: "vignette", label: "晕影", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "midpoint", label: "晕影中点", min: 1, max: 98, step: 1, def: 50, unit: "%" },
      { id: "angle", label: "角度", min: -180, max: 180, step: 0.5, def: 0, unit: "°" },
      { id: "scale", label: "比例", min: 50, max: 200, step: 1, def: 100, unit: "%" },
      { id: "focal", label: "镜头焦距（0=不启用配置文件）", min: 0, max: 200, step: 1, def: 0, unit: "mm" },
      { id: "k2", label: "二阶径向畸变", min: -100, max: 100, step: 1, def: 0 },
      { id: "p1", label: "切向畸变 P1", min: -100, max: 100, step: 1, def: 0 },
      { id: "p2", label: "切向畸变 P2", min: -100, max: 100, step: 1, def: 0 },
    ],
    apply: (b, p) =>
      lensCorrection(
        b,
        p.distortion ?? 0,
        p.vertical ?? 0,
        p.horizontal ?? 0,
        p.ca ?? 0,
        p.vignette ?? 0,
        p.midpoint ?? 50,
        {
          focal: p.focal ?? 0,
          k2: (p.k2 ?? 0) / 1000,
          p1: (p.p1 ?? 0) / 10000,
          p2: (p.p2 ?? 0) / 10000,
          angle: p.angle ?? 0,
          scale: p.scale ?? 100,
        },
      ),
  },
  {
    id: "filter.adaptiveWideAngle",
    label: "自适应广角",
    group: "distort",
    params: [
      { id: "strength", label: "视野强度", min: 1, max: 100, step: 1, def: 45, unit: "%" },
      {
        id: "mode",
        label: "方向",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "鱼眼 → 直线（去畸变）", value: 0 },
          { label: "直线 → 鱼眼（加畸变）", value: 1 },
        ],
      },
    ],
    apply: (b, p) => adaptiveWideAngle(b, p.strength, p.mode),
  },
];

/* ------------------------------------------------ 模糊画廊 / 高级模糊 */

const BLUR_GALLERY_DEFS: FilterDef[] = [
  {
    id: "filter.blurGallery.fieldBlur",
    label: "场景模糊",
    group: "blurGallery",
    params: [
      { id: "amount", label: "模糊", min: 0, max: 100, step: 1, def: 12, unit: " 像素" },
      { id: "start", label: "起始端保留", min: 0, max: 100, step: 1, def: 100, unit: "%" },
      {
        id: "dir",
        label: "渐变方向",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "垂直", value: 0 },
          { label: "水平", value: 1 },
        ],
      },
    ],
    apply: (b, p) => fieldBlur(b, p.amount, p.start, p.dir),
  },
  {
    id: "filter.blurGallery.irisBlur",
    label: "光圈模糊",
    group: "blurGallery",
    params: [
      { id: "radius", label: "模糊", min: 0, max: 100, step: 1, def: 16, unit: " 像素" },
      { id: "cx", label: "圆心 X", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "cy", label: "圆心 Y", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "iris", label: "清晰区", min: 5, max: 100, step: 1, def: 30, unit: "%" },
      { id: "feather", label: "羽化", min: 5, max: 200, step: 1, def: 60, unit: "%" },
    ],
    apply: (b, p) => irisBlur(b, p.radius, p.cx, p.cy, p.iris, p.feather),
  },
  {
    id: "filter.blurGallery.tiltShift",
    label: "移轴摄影",
    group: "blurGallery",
    params: [
      { id: "radius", label: "模糊", min: 0, max: 100, step: 1, def: 18, unit: " 像素" },
      { id: "center", label: "清晰位置", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "keep", label: "清晰带高度", min: 0, max: 100, step: 1, def: 8, unit: "%" },
      { id: "feather", label: "过渡羽化", min: 1, max: 100, step: 1, def: 40, unit: "%" },
    ],
    apply: (b, p) => tiltShift(b, p.radius, p.center, p.keep, p.feather),
  },
  {
    id: "filter.blurGallery.pathBlur",
    label: "路径模糊",
    group: "blurGallery",
    params: [
      { id: "distance", label: "路径长度", min: 0, max: 200, step: 1, def: 40, unit: " 像素" },
      { id: "angle", label: "起始角度", min: -180, max: 180, step: 1, def: 0, unit: "°" },
      { id: "curvature", label: "弯曲", min: -180, max: 180, step: 1, def: 30, unit: "°" },
      { id: "taper", label: "两端渐隐", min: 0, max: 100, step: 1, def: 40, unit: "%" },
      {
        id: "flash",
        label: "闪光同步",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "标准", value: 0 },
          { label: "前帘同步闪光", value: 1 },
          { label: "后帘同步闪光", value: 2 },
        ],
      },
    ],
    apply: (b, p) =>
      pathBlur(
        b,
        p.distance,
        p.angle,
        p.curvature,
        p.taper,
        p.flash === 1 ? "front" : p.flash === 2 ? "rear" : "none",
      ),
  },
  {
    id: "filter.blurGallery.spinBlur",
    label: "旋转模糊",
    group: "blurGallery",
    params: [
      { id: "angle", label: "旋转量", min: 0, max: 360, step: 1, def: 20, unit: "°" },
      { id: "cx", label: "中心 X", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "cy", label: "中心 Y", min: 0, max: 100, step: 1, def: 50, unit: "%" },
    ],
    apply: (b, p) => spinBlur(b, p.angle, p.cx, p.cy),
  },
];

const BLUR_ADVANCED_DEFS: FilterDef[] = [
  {
    id: "filter.blur.lensBlur",
    label: "镜头模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 100, step: 1, def: 18, unit: " 像素" },
      { id: "threshold", label: "高光阈值", min: 0, max: 254, step: 1, def: 200 },
      { id: "boost", label: "散景强度", min: 0, max: 200, step: 1, def: 80, unit: "%" },
    ],
    apply: (b, p) => lensBlur(b, p.radius, p.threshold, p.boost),
  },
  {
    id: "filter.blur.shapeBlur",
    label: "形状模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 40, step: 1, def: 6, unit: " 像素" },
      { id: "iterations", label: "迭代", min: 1, max: 6, step: 1, def: 2 },
      {
        id: "shape",
        label: "形状",
        min: 0,
        max: 3,
        step: 1,
        def: 0,
        choices: [
          { label: "圆形", value: 0 },
          { label: "菱形", value: 1 },
          { label: "方形", value: 2 },
          { label: "六边形", value: 3 },
        ],
      },
    ],
    apply: (b, p) => shapeBlur(b, p.radius, p.iterations, p.shape),
  },
  {
    id: "filter.blur.smartBlur",
    label: "智能模糊",
    group: "blur",
    params: [
      { id: "radius", label: "半径", min: 1, max: 50, step: 1, def: 8, unit: " 像素" },
      { id: "threshold", label: "阈值", min: 1, max: 255, step: 1, def: 30 },
      {
        id: "quality",
        label: "品质",
        min: 0,
        max: 2,
        step: 1,
        def: 1,
        choices: [
          { label: "低", value: 0 },
          { label: "中", value: 1 },
          { label: "高", value: 2 },
        ],
      },
      {
        id: "mode",
        label: "模式",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "正常", value: 0 },
          { label: "平滑过渡", value: 1 },
        ],
      },
    ],
    apply: (b, p) => smartBlur(b, p.radius, p.threshold, p.quality, p.mode),
  },
];

const DISTORT_ADVANCED_DEFS: FilterDef[] = [
  {
    id: "filter.distort.displace",
    label: "置换",
    group: "distort",
    params: [
      { id: "h", label: "水平比例", min: -200, max: 200, step: 1, def: 20, unit: " 像素" },
      { id: "v", label: "垂直比例", min: -200, max: 200, step: 1, def: 20, unit: " 像素" },
      {
        id: "fit",
        label: "置换图适应方式",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "伸展以适合", value: 0 },
          { label: "拼贴", value: 1 },
        ],
      },
      {
        id: "edge",
        label: "未定义区域",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "重复边缘像素", value: 0 },
          { label: "折回", value: 1 },
        ],
      },
      { id: "mapId", label: "置换图", min: 0, max: 9999, step: 1, def: 0, file: true },
      {
        id: "mode",
        label: "程序置换图",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "棋盘格", value: 0 },
          { label: "湍流", value: 1 },
          { label: "径向", value: 2 },
        ],
      },
    ],
    apply: (b, p) => displaceWithMap(b, p.h, p.v, p.mode, p.edge, p.mapId, p.fit),
  },
  {
    id: "filter.distort.glass",
    label: "玻璃",
    group: "distort",
    params: [
      { id: "distortion", label: "扭曲度", min: 0, max: 100, step: 1, def: 50 },
      { id: "smoothness", label: "平滑度", min: 1, max: 20, step: 1, def: 5 },
      {
        id: "texture",
        label: "纹理",
        min: 0,
        max: 4,
        step: 1,
        def: 2,
        choices: [
          { label: "块", value: 0 },
          { label: "画布", value: 1 },
          { label: "毛面", value: 2 },
          { label: "微晶体", value: 3 },
          { label: "载入纹理", value: 4 },
        ],
      },
      { id: "scale", label: "缩放", min: 50, max: 200, step: 1, def: 100, unit: "%" },
      {
        id: "invert",
        label: "反相",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "关闭", value: 0 },
          { label: "反相纹理", value: 1 },
        ],
      },
      { id: "mapId", label: "自定纹理图", min: 0, max: 9999, step: 1, def: 0, file: true },
    ],
    apply: (b, p) =>
      glass(b, p.distortion, p.smoothness, p.texture, p.scale, p.invert, p.mapId),
  },
  {
    id: "filter.distort.reededGlass",
    label: "长虹玻璃",
    group: "distort",
    params: [
      { id: "spacing", label: "条纹间距", min: 4, max: 120, step: 1, def: 18, unit: " 像素" },
      { id: "distortion", label: "折射强度", min: 0, max: 100, step: 1, def: 65 },
      { id: "smoothness", label: "平滑度", min: 1, max: 20, step: 1, def: 4 },
      {
        id: "direction",
        label: "条纹方向",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "竖直条纹", value: 0 },
          { label: "水平条纹", value: 1 },
          { label: "45° 斜纹", value: 2 },
        ],
      },
      { id: "jitter", label: "磨砂颗粒", min: 0, max: 100, step: 1, def: 20 },
    ],
    apply: (b, p) => reedGlass(b, p.spacing, p.distortion, p.smoothness, p.direction, p.jitter),
  },
];

const PIXELATE_ADVANCED_DEFS: FilterDef[] = [
  {
    id: "filter.pixelate.colorHalftone",
    label: "彩色半调",
    group: "pixelate",
    params: [
      { id: "size", label: "网点大小", min: 2, max: 40, step: 1, def: 6, unit: " 像素" },
    ],
    apply: (b, p) => colorHalftone(b, p.size),
  },
];

const OTHER_ADVANCED_DEFS: FilterDef[] = [
  {
    id: "filter.other.hsbHsl",
    label: "HSB/HSL",
    group: "other",
    params: [
      {
        id: "mode",
        label: "色彩模型",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "HSB（色相/饱和度/明度）", value: 0 },
          { label: "HSL（色相/饱和度/亮度）", value: 1 },
        ],
      },
    ],
    apply: (b, p) => hsbHsl(b, p.mode),
  },
];

const RENDER_DEFS: FilterDef[] = [
  {
    id: "filter.render.clouds",
    label: "云彩",
    group: "render",
    params: [
      { id: "scale", label: "缩放", min: 1, max: 20, step: 1, def: 4 },
    ],
    apply: (b, p) => clouds(b, p.scale),
  },
  {
    id: "filter.render.differenceClouds",
    label: "分层云彩",
    group: "render",
    params: [
      { id: "scale", label: "缩放", min: 1, max: 20, step: 1, def: 4 },
    ],
    apply: (b, p) => differenceClouds(b, p.scale),
  },
  {
    id: "filter.render.lensFlare",
    label: "镜头光晕",
    group: "render",
    params: [
      { id: "x", label: "光心 X", min: 0, max: 100, step: 1, def: 30, unit: "%" },
      { id: "y", label: "光心 Y", min: 0, max: 100, step: 1, def: 28, unit: "%" },
      { id: "brightness", label: "亮度", min: 10, max: 300, step: 1, def: 100, unit: "%" },
      {
        id: "type",
        label: "镜头类型",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "50-300 毫米变焦", value: 0 },
          { label: "35 毫米定焦", value: 1 },
          { label: "105 毫米定焦", value: 2 },
        ],
      },
    ],
    apply: (b, p) => lensFlare(b, p.x, p.y, p.brightness, p.type),
  },
  {
    id: "filter.render.tree",
    label: "树",
    group: "render",
    params: [
      { id: "seed", label: "随机种子", min: 1, max: 999, step: 1, def: 42 },
      { id: "spread", label: "枝干张开", min: 5, max: 80, step: 1, def: 28, unit: "°" },
      { id: "depth", label: "分叉层数", min: 2, max: 10, step: 1, def: 7 },
      {
        id: "leaves",
        label: "叶色方案",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "绿叶", value: 0 },
          { label: "樱花", value: 1 },
          { label: "秋叶", value: 2 },
        ],
      },
    ],
    apply: (b, p) => tree(b, p.seed, p.spread, p.depth, p.leaves),
  },
  {
    id: "filter.render.flame",
    label: "火焰",
    group: "render",
    params: [
      { id: "seed", label: "随机种子", min: 1, max: 999, step: 1, def: 7 },
      { id: "turbulence", label: "扰动", min: 0, max: 100, step: 1, def: 45, unit: "%" },
      { id: "brightness", label: "亮度", min: 10, max: 200, step: 1, def: 100, unit: "%" },
      {
        id: "mode",
        label: "类型",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "自然火焰", value: 0 },
          { label: "分形火焰", value: 1 },
        ],
      },
    ],
    apply: (b, p) => flame(b, p.seed, p.turbulence, p.brightness, p.mode),
  },
  {
    id: "filter.render.pictureFrame",
    label: "画框",
    group: "render",
    params: [
      { id: "thickness", label: "边框宽度", min: 1, max: 80, step: 1, def: 12, unit: " 像素" },
      {
        id: "style",
        label: "样式",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "简约", value: 0 },
          { label: "双线", value: 1 },
          { label: "圆角斜面", value: 2 },
        ],
      },
    ],
    apply: (b, p) => pictureFrame(b, p.thickness, p.style),
  },
  {
    id: "filter.render.lightingEffects",
    label: "光照效果",
    group: "render",
    params: [
      { id: "angle", label: "光照角度", min: -180, max: 180, step: 1, def: -45, unit: "°" },
      { id: "elevation", label: "仰角", min: 1, max: 89, step: 1, def: 45, unit: "°" },
      { id: "ambient", label: "环境光", min: 0, max: 100, step: 1, def: 30, unit: "%" },
      { id: "gloss", label: "光泽", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "material", label: "塑料效果", min: 0, max: 100, step: 1, def: 60, unit: "%" },
      { id: "exposure", label: "曝光度", min: 0, max: 200, step: 1, def: 100, unit: "%" },
    ],
    apply: (b, p) => lightingEffects(b, p.angle, p.elevation, p.ambient, p.gloss, p.material, p.exposure),
  },
  {
    id: "filter.render.fibers",
    label: "纤维",
    group: "render",
    params: [
      { id: "strength", label: "强度", min: 1, max: 100, step: 1, def: 30, unit: "%" },
      { id: "variance", label: "差异", min: 0, max: 50, step: 1, def: 10 },
    ],
    apply: (b, p) => fibers(b, p.strength, p.variance),
  },
];

const VIDEO_DEFS: FilterDef[] = [
  {
    id: "filter.video.ntscColors",
    label: "NTSC 颜色",
    group: "video",
    params: [
      { id: "strength", label: "强度", min: 0, max: 100, step: 1, def: 100, unit: "%" },
      { id: "threshold", label: "阈值", min: 0, max: 255, step: 1, def: 200, unit: " 色阶" },
    ],
    apply: (b, p) => ntscColors(b, p.strength, p.threshold),
  },
  {
    id: "filter.video.deInterlace",
    label: "逐行",
    group: "video",
    params: [
      {
        id: "field",
        label: "消除",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "偶数行", value: 0 },
          { label: "奇数行", value: 1 },
        ],
      },
    ],
    apply: (b, p) => deInterlace(b, p.field),
  },
];

/** 全部已注册滤镜（试点 3 件 + 第一批 + 二三批 + 第三批补齐）。 */
/* ═══════════════════════════ 传统滤镜家族：3.0.47 全量补齐 ═══════════════════════════ */

function fp(
  id: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  unit?: string,
  extra?: Partial<FilterParam>,
): FilterParam {
  return { id, label, min, max, step, def, ...(unit ? { unit } : {}), ...extra };
}

const LEGACY_DEFS: FilterDef[] = [
  /* ---------------------------------------------------------- Brush Strokes */
  {
    id: "filter.brushStrokes.accentedEdges",
    label: "强化的边缘",
    group: "brushStrokes",
    params: [
      fp("width", "边缘宽度", 1, 14, 1, 2, " 像素"),
      fp("brightness", "边缘亮度", 0, 100, 1, 50, "%"),
      fp("smoothness", "平滑度", 1, 15, 1, 5),
    ],
    apply: (b, p) => accentedEdges(b, p.width, p.brightness, p.smoothness),
  },
  {
    id: "filter.brushStrokes.angledStrokes",
    label: "成角的线条",
    group: "brushStrokes",
    params: [
      fp("balance", "方向平衡", -100, 100, 1, 50),
      fp("length", "描边长度", 1, 50, 1, 10),
      fp("sharpness", "锐化程度", 0, 20, 1, 3),
    ],
    apply: (b, p) => angledStrokes(b, p.balance, p.length, p.sharpness),
  },
  {
    id: "filter.brushStrokes.crosshatch",
    label: "交叉排线",
    group: "brushStrokes",
    params: [
      fp("length", "描边长度", 1, 50, 1, 9),
      fp("sharpness", "锐化程度", 0, 20, 1, 6),
      fp("strength", "强度", 1, 3, 1, 1),
    ],
    apply: (b, p) => crosshatch(b, p.length, p.sharpness, p.strength),
  },
  {
    id: "filter.brushStrokes.darkStrokes",
    label: "深色线条",
    group: "brushStrokes",
    params: [
      fp("balance", "平衡", -100, 100, 1, 0),
      fp("black", "黑色强度", 0, 100, 1, 50, "%"),
      fp("white", "白色强度", 0, 100, 1, 50, "%"),
    ],
    apply: (b, p) => darkStrokes(b, p.balance, p.black, p.white),
  },
  {
    id: "filter.brushStrokes.inkOutlines",
    label: "油墨概况",
    group: "brushStrokes",
    params: [
      fp("length", "描边长度", 1, 50, 1, 10),
      fp("dark", "深色强度", 0, 100, 1, 50, "%"),
      fp("light", "浅色强度", 0, 100, 1, 50, "%"),
    ],
    apply: (b, p) => inkOutlines(b, p.length, p.dark, p.light),
  },
  {
    id: "filter.brushStrokes.spatter",
    label: "喷溅",
    group: "brushStrokes",
    params: [
      fp("radius", "喷溅半径", 1, 25, 1, 10),
      fp("smoothness", "平滑度", 1, 15, 1, 5),
    ],
    apply: (b, p) => spatter(b, p.radius, p.smoothness),
  },
  {
    id: "filter.brushStrokes.sprayedStrokes",
    label: "喷色描边",
    group: "brushStrokes",
    params: [
      fp("length", "描边长度", 1, 50, 1, 12),
      fp("radius", "喷溅半径", 1, 25, 1, 7),
      fp("direction", "方向", 0, 2, 1, 1, undefined, {
        choices: [
          { label: "右倾斜", value: 0 },
          { label: "水平", value: 1 },
          { label: "左倾斜", value: 2 },
        ],
      }),
    ],
    apply: (b, p) => sprayedStrokes(b, p.length, p.radius, p.direction),
  },
  {
    id: "filter.brushStrokes.sumiE",
    label: "烟灰墨",
    group: "brushStrokes",
    params: [
      fp("width", "描边宽度", 3, 15, 1, 6),
      fp("pressure", "描边压力", 0, 15, 1, 3),
      fp("contrast", "对比度", 0, 100, 1, 50, "%"),
    ],
    apply: (b, p) => sumiE(b, p.width, p.pressure, p.contrast),
  },

  /* ---------------------------------------------------------------- Artistic */
  {
    id: "filter.artistic.coloredPencil",
    label: "彩色铅笔",
    group: "artistic",
    params: [
      fp("width", "铅笔宽度", 1, 24, 1, 6),
      fp("pressure", "描边压力", 0, 100, 1, 50, "%"),
      fp("brightness", "纸张亮度", 0, 50, 1, 25),
    ],
    apply: (b, p) => coloredPencil(b, p.width, p.pressure, p.brightness),
  },
  {
    id: "filter.artistic.cutout",
    label: "剪贴画",
    group: "artistic",
    params: [
      fp("levels", "色阶数", 2, 8, 1, 4),
      fp("simplicity", "边缘简化度", 0, 10, 1, 4),
      fp("fidelity", "边缘逼真度", 0, 10, 1, 5),
    ],
    apply: (b, p) => cutout(b, p.levels, p.simplicity, p.fidelity),
  },
  {
    id: "filter.artistic.dryBrush",
    label: "干画笔",
    group: "artistic",
    params: [
      fp("size", "画笔大小", 1, 50, 1, 10),
      fp("detail", "画笔细节", 0, 10, 1, 5),
      fp("texture", "纹理", 1, 3, 1, 2),
    ],
    apply: (b, p) => dryBrush(b, p.size, p.detail, p.texture),
  },
  {
    id: "filter.artistic.filmGrain",
    label: "胶片颗粒",
    group: "artistic",
    params: [
      fp("grain", "颗粒", 0, 20, 1, 8),
      fp("highlight", "高光区域", 0, 100, 1, 50),
      fp("intensity", "强度", 0, 100, 1, 50, "%"),
    ],
    apply: (b, p) => filmGrain(b, p.grain, p.highlight, p.intensity),
  },
  {
    id: "filter.artistic.fresco",
    label: "壁画",
    group: "artistic",
    params: [
      fp("size", "画笔大小", 1, 50, 1, 10),
      fp("detail", "画笔细节", 0, 10, 1, 5),
      fp("texture", "纹理", 1, 3, 1, 2),
    ],
    apply: (b, p) => fresco(b, p.size, p.detail, p.texture),
  },
  {
    id: "filter.artistic.neonGlow",
    label: "霓虹灯光",
    group: "artistic",
    params: [
      fp("size", "发光大小", 1, 24, 1, 8),
      fp("brightness", "发光亮度", 0, 100, 1, 50, "%"),
      fp("hue", "发光色相", 0, 360, 1, 210, "°"),
    ],
    apply: (b, p) => neonGlow(b, p.size, p.brightness, p.hue),
  },
  {
    id: "filter.artistic.paintDaubs",
    label: "绘画涂抹",
    group: "artistic",
    params: [
      fp("size", "画笔大小", 1, 50, 1, 10),
      fp("type", "画笔类型", 0, 2, 1, 1, undefined, {
        choices: [
          { label: "简单", value: 0 },
          { label: "简易", value: 1 },
          { label: "涂抹", value: 2 },
        ],
      }),
      fp("sharpness", "锐化程度", 0, 40, 1, 10),
    ],
    apply: (b, p) => paintDaubs(b, p.size, p.type, p.sharpness),
  },
  {
    id: "filter.artistic.paletteKnife",
    label: "调色刀",
    group: "artistic",
    params: [
      fp("size", "描边大小", 1, 50, 1, 12),
      fp("detail", "描边细节", 0, 10, 1, 5),
      fp("softness", "软化度", 0, 10, 1, 3),
    ],
    apply: (b, p) => paletteKnife(b, p.size, p.detail, p.softness),
  },
  {
    id: "filter.artistic.plasticWrap",
    label: "塑料包装",
    group: "artistic",
    params: [
      fp("highlight", "高光强度", 0, 20, 1, 10),
      fp("detail", "细节", 0, 15, 1, 5),
      fp("smoothness", "平滑度", 0, 15, 1, 5),
    ],
    apply: (b, p) => plasticWrap(b, p.highlight, p.detail, p.smoothness),
  },
  {
    id: "filter.artistic.posterEdges",
    label: "海报边缘",
    group: "artistic",
    params: [
      fp("thickness", "边缘厚度", 0, 10, 1, 3),
      fp("intensity", "边缘强度", 0, 10, 1, 5),
      fp("posterization", "海报化", 2, 8, 1, 4),
    ],
    apply: (b, p) => posterEdges(b, p.thickness, p.intensity, p.posterization),
  },
  {
    id: "filter.artistic.roughPastels",
    label: "粗糙蜡笔",
    group: "artistic",
    params: [
      fp("length", "描边长度", 0, 50, 1, 10),
      fp("detail", "描边细节", 0, 20, 1, 8),
      fp("texture", "纹理", 1, 4, 1, 1),
      fp("scaling", "缩放", 50, 200, 1, 100, "%"),
      fp("relief", "凸现", 0, 50, 1, 20),
    ],
    apply: (b, p) => roughPastels(b, p.length, p.detail, p.texture, p.scaling, p.relief),
  },
  {
    id: "filter.artistic.smudgeStick",
    label: "涂抹棒",
    group: "artistic",
    params: [
      fp("length", "描边长度", 1, 50, 1, 10),
      fp("highlight", "高光区域", 0, 50, 1, 10),
      fp("intensity", "强度", 0, 10, 1, 5),
    ],
    apply: (b, p) => smudgeStick(b, p.length, p.highlight, p.intensity),
  },
  {
    id: "filter.artistic.sponge",
    label: "海绵",
    group: "artistic",
    params: [
      fp("size", "画笔大小", 0, 25, 1, 10),
      fp("definition", "清晰度", 0, 25, 1, 10),
      fp("smoothness", "平滑度", 0, 15, 1, 5),
    ],
    apply: (b, p) => sponge(b, p.size, p.definition, p.smoothness),
  },
  {
    id: "filter.artistic.underpainting",
    label: "底纹效果",
    group: "artistic",
    params: [
      fp("size", "画笔大小", 1, 50, 1, 12),
      fp("coverage", "纹理覆盖", 0, 100, 1, 60, "%"),
      fp("texture", "纹理", 1, 4, 1, 2),
    ],
    apply: (b, p) => underpainting(b, p.size, p.coverage, p.texture),
  },

  /* ----------------------------------------------------------------- Sketch */
  {
    id: "filter.sketch.basRelief",
    label: "基底凸现",
    group: "sketch",
    params: [
      fp("detail", "细节", 1, 15, 1, 5),
      fp("smoothness", "平滑度", 1, 15, 1, 5),
      fp("light", "光照方向", 0, 360, 1, 135, "°"),
    ],
    apply: (b, p) => basRelief(b, p.detail, p.smoothness, p.light),
  },
  {
    id: "filter.sketch.chalkCharcoal",
    label: "粉笔和炭笔",
    group: "sketch",
    params: [
      fp("charcoal", "炭笔区", 0, 12, 1, 6),
      fp("chalk", "粉笔区", 0, 12, 1, 6),
      fp("pressure", "描边压力", 0, 5, 1, 1),
    ],
    apply: (b, p) => chalkCharcoal(b, p.charcoal, p.chalk, p.pressure),
  },
  {
    id: "filter.sketch.charcoal",
    label: "炭笔",
    group: "sketch",
    params: [
      fp("thickness", "炭笔粗细", 1, 24, 1, 6),
      fp("detail", "细节", 0, 10, 1, 5),
      fp("balance", "明暗平衡", 0, 100, 1, 50),
    ],
    apply: (b, p) => charcoal(b, p.thickness, p.detail, p.balance),
  },
  {
    id: "filter.sketch.chrome",
    label: "铬黄",
    group: "sketch",
    params: [
      fp("detail", "细节", 0, 10, 1, 5),
      fp("smoothness", "平滑度", 0, 10, 1, 5),
    ],
    apply: (b, p) => chrome(b, p.detail, p.smoothness),
  },
  {
    id: "filter.sketch.conteCrayon",
    label: "康泰克蜡笔",
    group: "sketch",
    params: [
      fp("foreground", "前景色阶", 0, 15, 1, 8),
      fp("background", "背景色阶", 0, 15, 1, 8),
      fp("texture", "纹理", 1, 4, 1, 2),
    ],
    apply: (b, p) => conteCrayon(b, p.foreground, p.background, p.texture),
  },
  {
    id: "filter.sketch.graphicPen",
    label: "绘图笔",
    group: "sketch",
    params: [
      fp("length", "描边长度", 1, 50, 1, 15),
      fp("balance", "明暗平衡", 0, 100, 1, 50),
      fp("direction", "描边方向", 0, 4, 1, 2, undefined, {
        choices: [
          { label: "右对角", value: 0 },
          { label: "水平", value: 1 },
          { label: "左对角", value: 2 },
          { label: "垂直", value: 3 },
          { label: "右对角", value: 4 },
        ],
      }),
    ],
    apply: (b, p) => graphicPen(b, p.length, p.balance, p.direction),
  },
  {
    id: "filter.sketch.notePaper",
    label: "便条纸",
    group: "sketch",
    params: [
      fp("balance", "图像平衡", 0, 25, 1, 12),
      fp("graininess", "粒度", 0, 20, 1, 10),
      fp("relief", "凸现", 0, 25, 1, 10),
    ],
    apply: (b, p) => notePaper(b, p.balance, p.graininess, p.relief),
  },
  {
    id: "filter.sketch.photocopy",
    label: "影印",
    group: "sketch",
    params: [
      fp("detail", "细节", 1, 24, 1, 8),
      fp("darkness", "暗度", 0, 50, 1, 20),
    ],
    apply: (b, p) => photocopy(b, p.detail, p.darkness),
  },
  {
    id: "filter.sketch.plaster",
    label: "塑料效果",
    group: "sketch",
    params: [
      fp("balance", "图像平衡", 0, 50, 1, 20),
      fp("smoothness", "平滑度", 0, 20, 1, 10),
      fp("light", "光照方向", 0, 360, 1, 135, "°"),
    ],
    apply: (b, p) => plaster(b, p.balance, p.smoothness, p.light),
  },
  {
    id: "filter.sketch.reticulation",
    label: "网状",
    group: "sketch",
    params: [
      fp("density", "密度", 0, 50, 1, 20),
      fp("foreground", "前景色阶", 0, 50, 1, 20),
      fp("background", "背景色阶", 0, 50, 1, 20),
    ],
    apply: (b, p) => reticulation(b, p.density, p.foreground, p.background),
  },
  {
    id: "filter.sketch.stamp",
    label: "图章",
    group: "sketch",
    params: [
      fp("balance", "明暗平衡", 0, 50, 1, 20),
      fp("smoothness", "平滑度", 0, 50, 1, 10),
    ],
    apply: (b, p) => stamp(b, p.balance, p.smoothness),
  },
  {
    id: "filter.sketch.tornEdges",
    label: "撕边",
    group: "sketch",
    params: [
      fp("balance", "图像平衡", 0, 50, 1, 25),
      fp("smoothness", "平滑度", 0, 20, 1, 10),
      fp("contrast", "对比度", 0, 50, 1, 20),
    ],
    apply: (b, p) => tornEdges(b, p.balance, p.smoothness, p.contrast),
  },
  {
    id: "filter.sketch.waterPaper",
    label: "水彩画纸",
    group: "sketch",
    params: [
      fp("fiber", "纤维长度", 1, 50, 1, 15),
      fp("brightness", "亮度", 0, 100, 1, 60, "%"),
      fp("contrast", "对比度", 0, 100, 1, 50, "%"),
    ],
    apply: (b, p) => waterPaper(b, p.fiber, p.brightness, p.contrast),
  },

  /* ---------------------------------------------------------------- Texture */
  {
    id: "filter.texture.craquelure",
    label: "龟裂缝",
    group: "texture",
    params: [
      fp("spacing", "裂缝间距", 4, 100, 1, 20, " 像素"),
      fp("depth", "裂缝深度", 0, 10, 1, 3),
      fp("brightness", "裂缝亮度", 0, 10, 1, 5),
    ],
    apply: (b, p) => craquelure(b, p.spacing, p.depth, p.brightness),
  },
  {
    id: "filter.texture.mosaicTiles",
    label: "马赛克拼贴",
    group: "texture",
    params: [
      fp("size", "拼贴大小", 2, 100, 1, 12, " 像素"),
      fp("grout", "缝隙宽度", 0, 10, 1, 2, " 像素"),
      fp("lighten", "加亮缝隙", 0, 1, 1, 0, undefined, {
        choices: [
          { label: "关", value: 0 },
          { label: "开", value: 1 },
        ],
      }),
    ],
    apply: (b, p) => mosaicTiles(b, p.size, p.grout, p.lighten > 0.5),
  },
  {
    id: "filter.texture.stainedGlass",
    label: "染色玻璃",
    group: "texture",
    params: [
      fp("cell", "单元格大小", 4, 100, 1, 20, " 像素"),
      fp("border", "边框粗细", 0, 20, 1, 4),
      fp("light", "光照强度", 0, 10, 1, 3),
    ],
    apply: (b, p) => stainedGlass(b, p.cell, p.border, p.light),
  },
  {
    id: "filter.texture.texturizer",
    label: "纹理化",
    group: "texture",
    params: [
      fp("texture", "纹理", 1, 4, 1, 2, undefined, {
        choices: [
          { label: "砖形", value: 1 },
          { label: "麻布", value: 2 },
          { label: "画布", value: 3 },
          { label: "砂岩", value: 4 },
        ],
      }),
      fp("scaling", "缩放", 50, 200, 1, 100, "%"),
      fp("relief", "凸现", 0, 50, 1, 20),
      fp("light", "光照方向", 0, 8, 1, 4),
    ],
    apply: (b, p) => texturizer(b, p.texture, p.scaling, p.relief, p.light),
  },

  /* ---------------------------------------------------- Stylize / Distort */
  {
    id: "filter.stylize.glowingEdges",
    label: "照亮边缘",
    group: "stylize",
    params: [
      fp("width", "边缘宽度", 1, 14, 1, 2),
      fp("brightness", "边缘亮度", 0, 20, 1, 6),
      fp("smoothness", "平滑度", 1, 15, 1, 5),
    ],
    apply: (b, p) => glowingEdges(b, p.width, p.brightness, p.smoothness),
  },
  {
    id: "filter.distort.diffuseGlow",
    label: "扩散亮光",
    group: "distort",
    params: [
      fp("grain", "粒度", 0, 10, 1, 6),
      fp("glow", "发光量", 0, 20, 1, 10),
      fp("clear", "清除数量", 0, 20, 1, 0),
    ],
    apply: (b, p) => diffuseGlow(b, p.grain, p.glow, p.clear),
  },
  {
    id: "filter.distort.oceanRipple",
    label: "海洋波纹",
    group: "distort",
    params: [
      fp("size", "波纹大小", 1, 15, 1, 9),
      fp("magnitude", "波纹幅度", 0, 20, 1, 5),
    ],
    apply: (b, p) => oceanRipple(b, p.size, p.magnitude),
  },
];



const RETOUCH_DEFS: FilterDef[] = [
  {
    id: "filter.retouch.redEye",
    label: "红眼修复",
    group: "retouch",
    params: [
      { id: "strength", label: "强度", min: 0, max: 100, step: 1, def: 72, unit: "%" },
      { id: "threshold", label: "红色阈值", min: 0, max: 100, step: 1, def: 60, unit: "%" },
    ],
    apply: (b, p) => redEyeRemove(b, p.strength, p.threshold),
  },
  {
    id: "filter.retouch.skinSmooth",
    label: "智能磨皮",
    group: "retouch",
    params: [
      { id: "radius", label: "毛孔半径", min: 1, max: 40, step: 1, def: 8, unit: " 像素" },
      { id: "strength", label: "强度", min: 0, max: 100, step: 1, def: 70, unit: "%" },
      { id: "texture", label: "保纹理", min: 0, max: 100, step: 1, def: 30, unit: "%" },
    ],
    apply: (b, p) => skinSmooth(b, p.radius, p.strength, p.texture),
  },
];

export const FILTER_DEFS: readonly FilterDef[] = [
  ...RETOUCH_DEFS,
  ...LEGACY_DEFS,
  ...BLUR_DEFS,
  ...BLUR_EXTRA_DEFS,
  ...BLUR_ADVANCED_DEFS,
  ...BLUR_GALLERY_DEFS,
  ...SHARPEN_DEFS,
  ...NOISE_DEFS,
  ...PIXELATE_DEFS,
  ...PIXELATE_EXTRA_DEFS,
  ...PIXELATE_ADVANCED_DEFS,
  ...DISTORT_DEFS,
  ...DISTORT_EXTRA_DEFS,
  ...DISTORT_ADVANCED_DEFS,
  ...LENS_DEFS,
  ...STYLIZE_DEFS,
  ...STYLIZE_EXTRA_DEFS,
  ...SKETCH_DEFS,
  ...TEXTURE_DEFS,
  ...ARTISTIC_DEFS,
  ...OTHER_DEFS,
  ...OTHER_ADVANCED_DEFS,
  ...RENDER_DEFS,
  ...VIDEO_DEFS,
];
