/**
 * .strata 工程文件。
 *
 * 一次编辑会话的全部状态（图层栈 / 混合模式 / 不透明度 / 蒙版 / 调整图层）
 * 都必须能存能开。采用「JSON 清单 + 内嵌 PNG」的单文件方案：清单描述结构，
 * 每个像素层与蒙版各自编码成 PNG 再 base64 进文件。
 *
 * 单文件、零外部依赖、双击即开；magic 与 version 已经预留，后续换成二进制
 * 容器（Rust 侧压缩 + 分块）时旧文件仍可识别。
 */
import {
  cloneStyle,
  createAdjustLayer,
  createGroupLayer,
  createLayer,
  type AdjustState,
  type BlendId,
  type BlendIfState,
  newBlendIf,
  type LayerKind,
  type LayerStyle,
  type StrataLayer,
} from "../core/layer";
import { nextDocId, type StrataDoc } from "../core/document";
import { isSelectionEmpty } from "../core/selection";
import { normalizeChannelMask } from "../core/channelMask";
import { normalizeVectorMask } from "../core/vectorMask";
import type { AlphaChannel } from "../core/channels";
import { nextAlphaChannelId } from "../core/channelOps";
import { decodeImage } from "./image";
import { createSurface, mustCtx } from "./surface";
import { normalizeDocPaths } from "./paths";

/** 工程文件扩展名（小写，不含点）。 */
export const STRATA_EXTENSION = "strata";

const MAGIC = "STRATA-PROJECT";
/** 6 = 矢量蒙版 / 位深 / RAW（路径点列与结构字段）；5 = Alpha 通道；4 = 图层组；3 = 文档选区；2 = 剪贴蒙版与图层样式。读取一律按字段存在与否判断，老工程照常打开。 */
const VERSION = 6;

/** 落盘时的一个图层。像素与蒙版走 base64 PNG，结构走明文。 */
interface FileLayer {
  name: string;
  visible: boolean;
  opacity: number;
  blend: BlendId;
  locked: boolean;
  /** 锁定透明像素（真时才写，老工程缺省为关） */
  alphaLock?: boolean;
  kind: LayerKind;
  adjust?: AdjustState;
  maskActive: boolean;
  /** 矢量蒙版（路径点列 JSON）；未创建时省略 */
  vectorMask?: unknown;
  /** 剪贴蒙版；未开启时省略 */
  clip?: boolean;
  /** 图层样式；为空时省略 */
  styles?: LayerStyle[];
  /** Blend If 双半三角；没开时省略 */
  blendIf?: BlendIfState;
  /** 透明形状图层关闭时落 false；缺省（开）省略 */
  transparencyShape?: boolean;
  /** 图层蒙版隐藏效果关闭时落 false；缺省（开）省略 */
  layerMaskHidesEffects?: boolean;
  /** 将内部效果混合成组，开启时落 true */
  blendInterior?: boolean;
  /** 将剪切图层混合成组，关闭时落 false；缺省（开）省略 */
  blendClipped?: boolean;
  /** 挖空 none/shallow/deep，非 none 时落盘 */
  knockoutMode?: "none" | "shallow" | "deep";
  /** 混合选项里勾选的 RGB 通道；三通道全开时省略 */
  channelMask?: string;
  /**
   * 所属图层组在 layers 数组里的**下标**（顶层省略）。
   *
   * 数据库里父子关系是层 id，而 id 每次打开都会重新生成，落盘的必须是稳定
   * 的东西 —— 下标正好，且与 active 用同一套坐标。
   */
  parent?: number;
  /** 像素层的 base64 PNG（不含 data: 前缀）；调整层与组没有 */
  surface?: string;
  /** 蒙版的 base64 PNG；未创建蒙版时没有 */
  mask?: string;
  /** 智能对象原始像素的 data URL；普通图层省略 */
  smart?: string;
  /** 智能对象原始嵌入文件（PSD lnk2 字节的 data URL，v6 起）；普通图层省略 */
  smartRaw?: string;
  /** 智能对象实例 id：同 id 的多个图层编辑源内容时一起同步 */
  smartInstanceId?: string;
  /**
   * 调色范围几何（v6 起）：椭圆/矩形/多边形的参数 + 羽化半径。
   * 蒙版本身也存了，几何只是为了让"手柄还能拖"这件事跨存档保留；
   * 老工程没有这个字段，打开后照样按蒙版渲染，只是不能拖手柄。
   */
  window?: unknown;
}

/** 落盘的整个工程。 */
interface ProjectFile {
  magic: string;
  version: number;
  name: string;
  width: number;
  height: number;
  dpi?: number;
  /** 通道位深标记（v6 起）：16/32bit 标记如实携带（32 目前仍为标记，无原生管线）；旧工程无此字段按 8 */
  bitsPerChannel?: 8 | 16 | 32;
  /** RAW 源与线性显影参数（v6 起）；旧工程没有时按普通图处理 */
  rawDevelop?: import("../core/rawDevelopParams").RawDevelopState;
  /** 选中图层下标 */
  active: number;
  layers: FileLayer[];
  /** 文档选区的 base64 PNG（v3 起）；无选区时省略 */
  selection?: string;
  /** Alpha 通道（v5 起）：名字 + base64 PNG 遮罩；没有时省略 */
  alphaChannels?: { name: string; mask: string }[];
  /** 真矢量工作路径（文字 > 创建工作路径，v6 起）；旧工程无此字段 */
  workPathVector?: unknown;
  /** 已存储的路径列表（路径面板，v7 起）：纯点列 JSON，与分辨率无关 */
  paths?: unknown;
  /** 文档颜色模式：图像 > 模式 / 条件模式更改 的结果必须随工程保存 */
  colorMode?: StrataDoc["colorMode"];
}

/**
 * 校验并清洗存盘的范围几何。
 *
 * 工程文件是可以被手改的，这里只接受认识的结构；任何不对劲就当没有范围
 * （退回"全画面调色"），而不是让一个半截对象把渲染搞崩。
 */
function sanitizeWindow(raw: unknown): StrataLayer["window"] {
  if (!raw || typeof raw !== "object") return undefined;
  const w = raw as Record<string, unknown>;
  const feather = Math.max(0, Math.min(400, Number(w.feather) || 0));
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const rot = Number.isFinite(Number(w.rot)) ? Number(w.rot) : undefined;
  const inv = w.invert === true ? { invert: true } : {};
  if (w.kind === "ellipse") {
    const rx = num(w.rx);
    const ry = num(w.ry);
    if (rx <= 0 || ry <= 0) return undefined;
    return { kind: "ellipse", cx: num(w.cx), cy: num(w.cy), rx, ry, feather, rot, ...inv };
  }
  if (w.kind === "rect") {
    // 旧工程里的「矩形」读成四边形（四个角），行为一致
    const x = num(w.x);
    const y = num(w.y);
    const width = num(w.w);
    const height = num(w.h);
    if (width <= 0 || height <= 0) return undefined;
    return {
      kind: "quad",
      points: [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height },
      ],
      feather,
      ...inv,
    };
  }
  if (w.kind === "quad" && Array.isArray(w.points)) {
    const points = w.points
      .filter((p) => p && typeof p === "object")
      .map((p) => ({ x: num((p as Record<string, unknown>).x), y: num((p as Record<string, unknown>).y) }));
    if (points.length !== 4) return undefined;
    const edges = Array.isArray(w.edges)
      ? (w.edges as unknown[]).slice(0, 4).map((v) => Math.max(0, Math.min(400, Number(v) || 0)))
      : undefined;
    return { kind: "quad", points, feather, edges, ...inv };
  }
  if (w.kind === "line") {
    return {
      kind: "line",
      x1: num(w.x1),
      y1: num(w.y1),
      x2: num(w.x2),
      y2: num(w.y2),
      feather,
      ...inv,
    };
  }
  if (w.kind === "poly" && Array.isArray(w.points)) {
    const points = w.points
      .filter((p) => p && typeof p === "object")
      .map((p) => ({ x: num((p as Record<string, unknown>).x), y: num((p as Record<string, unknown>).y) }));
    if (points.length < 3) return undefined;
    return { kind: "poly", points, feather, ...inv };
  }
  return undefined;
}

/** 画布 → base64 PNG（剥掉 data URL 前缀）。 */
function canvasToB64(canvas: HTMLCanvasElement): string {
  const url = canvas.toDataURL("image/png");
  const comma = url.indexOf(",");
  return comma >= 0 ? url.slice(comma + 1) : "";
}

/** base64 → 字节。分块解码，避免一次性展开超长参数列表。 */
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** base64 PNG → 文档尺寸的画布。尺寸以工程清单为准，防止旧文件尺寸漂移。 */
async function b64ToCanvas(
  b64: string,
  width: number,
  height: number,
): Promise<HTMLCanvasElement> {
  const canvas = createSurface(width, height);
  const bitmap = await decodeImage(b64ToBytes(b64), "image/png");
  mustCtx(canvas).drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

/** 路径是否为 Strata 工程文件。 */
export function isStrataPath(path: string): boolean {
  return path.toLowerCase().endsWith(`.${STRATA_EXTENSION}`);
}

/** Blend If：坏数据一律退到默认关闭，不让存档把画布搞成全透明。 */
function sanitizeBlendIf(raw: unknown): BlendIfState {
  const d = newBlendIf();
  if (!raw || typeof raw !== "object") return d;
  const b = raw as Record<string, unknown>;
  const num = (v: unknown, fallback: number, lo: number, hi: number) =>
    Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : fallback;
  return {
    enabled: b.enabled === true,
    thisBlack: num(b.thisBlack, d.thisBlack, 0, 255),
    thisWhite: num(b.thisWhite, d.thisWhite, 0, 255),
    underBlack: num(b.underBlack, d.underBlack, 0, 255),
    underWhite: num(b.underWhite, d.underWhite, 0, 255),
    feather: num(b.feather, d.feather, 0, 255),
  };
}

/** 把整份文档序列化成 .strata 字节。 */
export async function encodeProject(doc: StrataDoc): Promise<Uint8Array> {
  const layers: FileLayer[] = [];
  doc.layers.forEach((l, i) => {
    const fl: FileLayer = {
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend,
      locked: l.locked,
      kind: l.kind,
      maskActive: l.maskActive,
    };
    if (l.adjust) fl.adjust = l.adjust;
    if (l.alphaLock) fl.alphaLock = true;
    if (l.clip) fl.clip = true;
    if (l.styles && l.styles.length) fl.styles = l.styles;
    if (l.blendIf?.enabled) fl.blendIf = { ...l.blendIf };
    if (l.transparencyShape === false) fl.transparencyShape = false;
    if (l.layerMaskHidesEffects === false) fl.layerMaskHidesEffects = false;
    if (l.blendInterior) fl.blendInterior = true;
    if (l.blendClipped === false) fl.blendClipped = false;
    if (l.knockoutMode && l.knockoutMode !== "none") fl.knockoutMode = l.knockoutMode;
    const cm = normalizeChannelMask(l.channelMask);
    if (cm) fl.channelMask = cm;
    // 组也想记下自己属于哪个上层组：存下标，读回时再换成新 id
    if (l.parent) {
      const pi = doc.layers.findIndex((x) => x.id === l.parent);
      if (pi >= 0 && pi !== i) fl.parent = pi;
    }
    // 调整图层与组都不占像素，不写 surface，省下整幅空白（或 1×1 占位）PNG
    if (l.kind === "pixel") fl.surface = canvasToB64(l.surface);
    if (l.mask) fl.mask = canvasToB64(l.mask);
    if (l.vectorMask) fl.vectorMask = l.vectorMask;
    if (l.window) fl.window = l.window;
    if (l.smart) fl.smart = l.smart;
    if (l.smartRaw) fl.smartRaw = l.smartRaw;
    if (l.smartInstanceId) fl.smartInstanceId = l.smartInstanceId;
    layers.push(fl);
  });
  const active = Math.max(
    0,
    doc.layers.findIndex((l) => l.id === doc.activeLayerId),
  );
  const file: ProjectFile = {
    magic: MAGIC,
    version: VERSION,
    name: doc.name,
    width: doc.width,
    height: doc.height,
    dpi: doc.dpi,
    bitsPerChannel: doc.bitsPerChannel === 16 ? 16 : doc.bitsPerChannel === 32 ? 32 : undefined,
    rawDevelop: doc.rawDevelop,
    active,
    layers,
  };
  if (doc.colorMode) file.colorMode = doc.colorMode;
  // 空选区不必落盘（占一张整幅 PNG）；有选区才写
  if (doc.selection && !isSelectionEmpty(doc.selection)) {
    file.selection = canvasToB64(doc.selection);
  }
  // 真矢量工作路径：存路径点列 JSON，不存位图（分辨率无关）
  if (doc.workPathVector) file.workPathVector = doc.workPathVector;
  // 已存储的路径：同样只存点列，旧工程没有就整个字段省略
  if (doc.paths && doc.paths.length > 0) {
    file.paths = doc.paths.map((p) => ({ id: p.id, name: p.name, path: p.path }));
  }
  // Alpha 通道跟着工程走：每条一张 PNG，旧版本没有这个字段也能正常打开
  if (doc.alphaChannels && doc.alphaChannels.length > 0) {
    file.alphaChannels = doc.alphaChannels.map((c) => ({
      name: c.name,
      mask: canvasToB64(c.mask),
    }));
  }
  return new TextEncoder().encode(JSON.stringify(file));
}

/** 把 .strata 字节还原成文档。结构不合法时抛出可展示的错误。 */
export async function decodeProject(bytes: Uint8Array): Promise<StrataDoc> {
  let file: ProjectFile;
  try {
    file = JSON.parse(new TextDecoder().decode(bytes)) as ProjectFile;
  } catch {
    throw new Error("工程文件已损坏，无法读取");
  }
  if (!file || file.magic !== MAGIC) {
    throw new Error("这不是 Strata 工程文件");
  }
  if (file.version > VERSION) {
    throw new Error("该工程由更高版本的 Strata 保存，请升级后再打开");
  }
  if (!Array.isArray(file.layers) || file.layers.length === 0) {
    throw new Error("工程里没有任何图层");
  }

  const { width, height } = file;
  const layers: StrataLayer[] = [];
  /** 文件下标 → 新建图层的 id（第二趟接父指针要用） */
  const ids: string[] = [];
  for (const fl of file.layers) {
    const mask = fl.mask ? await b64ToCanvas(fl.mask, width, height) : null;
    const common = {
      visible: fl.visible,
      opacity: fl.opacity,
      blend: fl.blend,
      locked: fl.locked,
      alphaLock: fl.alphaLock === true,
      mask,
      maskActive: fl.maskActive,
      vectorMask: normalizeVectorMask(fl.vectorMask) ?? undefined,
      clip: !!fl.clip,
      styles: fl.styles ? fl.styles.map(cloneStyle) : [],
      blendIf: sanitizeBlendIf(fl.blendIf),
      transparencyShape: fl.transparencyShape === false ? false : true,
      layerMaskHidesEffects: fl.layerMaskHidesEffects === false ? false : true,
      blendInterior: fl.blendInterior === true,
      blendClipped: fl.blendClipped === false ? false : true,
      knockoutMode: fl.knockoutMode ?? "none",
      channelMask: normalizeChannelMask(fl.channelMask),
      smart: fl.smart,
      smartRaw: fl.smartRaw,
      smartInstanceId: fl.smartInstanceId,
      window: sanitizeWindow(fl.window),
    };
    if (fl.kind === "adjust" && fl.adjust) {
      layers.push({ ...createAdjustLayer(fl.name, fl.adjust), ...common });
    } else if (fl.kind === "group") {
      // 组这层壳不带像素，照原样重建；子层各自成层，稍后按 parent 认领
      layers.push({ ...createGroupLayer(fl.name), ...common });
    } else {
      const base = createLayer(width, height, fl.name);
      if (fl.surface) {
        const bitmap = await decodeImage(b64ToBytes(fl.surface), "image/png");
        mustCtx(base.surface).drawImage(bitmap, 0, 0);
        bitmap.close();
      }
      layers.push({ ...base, ...common });
    }
    ids.push(layers[layers.length - 1].id);
  }

  // 第二趟接父指针：组在数组里排在它子层的「上面」，正向建层时父组还没出现，
  // 所以得等全部建完再统一连。下标指向的必须是组，否则一律当顶层处理。
  file.layers.forEach((fl, i) => {
    const pi = fl.parent;
    if (typeof pi !== "number" || pi < 0 || pi >= ids.length || pi === i) return;
    if (layers[pi].kind === "group") layers[i].parent = ids[pi];
  });

  const active = layers[Math.min(Math.max(0, file.active), layers.length - 1)];
  const selection = file.selection
    ? await b64ToCanvas(file.selection, width, height)
    : null;
  // v5 起的 Alpha 通道；旧工程没有该字段时按空数组处理
  const alphaChannels: AlphaChannel[] = [];
  if (Array.isArray(file.alphaChannels)) {
    for (const fc of file.alphaChannels) {
      if (!fc || typeof fc.name !== "string" || typeof fc.mask !== "string") continue;
      const mask = await b64ToCanvas(fc.mask, width, height);
      alphaChannels.push({ id: nextAlphaChannelId(), name: fc.name, mask });
    }
  }
  return {
    id: nextDocId(),
    name: file.name,
    width,
    height,
    layers,
    activeLayerId: active.id,
    selection,
    alphaChannels,
    workPathVector: normalizeVectorMask(file.workPathVector) ?? undefined,
    paths: normalizeDocPaths(file.paths),
    dpi: file.dpi,
    bitsPerChannel: file.bitsPerChannel ?? 8,
    rawDevelop: file.rawDevelop,
    colorMode: file.colorMode,
    dirty: false,
  };
}
