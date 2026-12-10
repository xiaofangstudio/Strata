/**
 * 图层合成。
 *
 * 从下到上逐层绘制：图层样式（下） → 混合模式 → 不透明度 → 图层蒙版 →
 * 图层样式（上）。剪贴层只在下层轮廓内显示。
 * 调整图层不画自己的像素，而是把「它下方已经合成出来的结果」整体过一遍
 * 滤镜再写回，这就是非破坏调整的全部实现。
 *
 * 合成结果落在调用方给的画布上，也就是画布视图与导出共用同一段代码 ——
 * 屏幕上看到的和导出的必然一致。
 */
import { adjustFilter, blendOp, type BlendId, type StrataLayer } from "../core/layer";
import type { StrataDoc } from "../core/document";
import { mustCtx } from "./surface";
import { windowBounds } from "../core/gradeWindow";
import { pruneFilters } from "./filters";
import { clipBaseOf, maskedSurface, paintStyledLayer } from "./styles";
import { needsPixelPass, applyPixelAdjust } from "./adjustPixels";

export { maskedSurface };

/* ---------------------------------------------------------------- 暂存画布 */

/**
 * 调整图层专用的一张全局复用暂存画布。
 *
 * 一次只需要服务一帧，固定一张就够，避免每帧 new 一张 24MP 的画布。
 * 蒙版与图层样式的暂存画布由 styles.ts 统一管理。
 */
let adjustBuf: HTMLCanvasElement | null = null;
/** 调整层「乘蒙版」用的第二张暂存画布（只在有蒙版时才用）。 */
let adjustMaskBuf: HTMLCanvasElement | null = null;

function adjustBuffer(w: number, h: number): HTMLCanvasElement {
  let c = adjustBuf;
  if (!c) {
    c = document.createElement("canvas");
    adjustBuf = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return resetBuffer(c);
}

function maskBuffer(w: number, h: number): HTMLCanvasElement {
  let c = adjustMaskBuf;
  if (!c) {
    c = document.createElement("canvas");
    adjustMaskBuf = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return resetBuffer(c);
}

/**
 * 图层组的缓冲画布池：按嵌套深度取用。
 *
 * 一个组渲染时先把自己的子层画进本深度的缓冲，再整块画到上一层 ——
 * 所以「渲染某深度」与「使用上一层缓冲」永远不重叠，一深度一张就够，
 * 组再多也不会重复分配；不嵌套时池里只会有 1 张。
 */
const groupBufs: HTMLCanvasElement[] = [];

/** 挖空用的层级起始快照池（按深度复用；浅挖空=本层快照，深挖空=全局栈底快照）。 */
const knockoutBufs: HTMLCanvasElement[] = [];
let globalBaseBuf: HTMLCanvasElement | null = null;

function knockoutBuffer(depth: number, w: number, h: number): HTMLCanvasElement {
  let c = knockoutBufs[depth];
  if (!c) {
    c = document.createElement("canvas");
    knockoutBufs[depth] = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

function groupBuffer(depth: number, w: number, h: number): HTMLCanvasElement {
  let c = groupBufs[depth];
  if (!c) {
    c = document.createElement("canvas");
    groupBufs[depth] = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return resetBuffer(c);
}

/** 复位一张复用画布：状态全部归零并清空，复用前必调。 */
function resetBuffer(c: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = mustCtx(c);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, c.width, c.height);
  return c;
}


/* ---------------------------------------------------------------- 单层绘制 */

/**
 * 把一层画到目标画布上，按该层的混合模式、不透明度、蒙版与样式。
 *
 * 只对自带像素的层有意义：调整层要看「下方合成结果」，组要看自己的子层，
 * 二者都不是一层能单独画出来的，所以直接跳过。
 */
export function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
): void {
  if (layer.kind === "adjust" || layer.kind === "group") return;
  paintStyledLayer(ctx, layer);
}

/** 把一整层的效果（含蒙版、样式与不透明度）落到目标画布上（合并 / 拼合用）。 */
export function paintSurface(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
  /** 非空时表示这一层是剪贴层，只在该轮廓内显示 */
  clipShape?: HTMLCanvasElement | null,
): void {
  paintStyledLayer(ctx, layer, clipShape);
}

/* ---------------------------------------------------------------- 调整图层 */

/**
 * 把当前合成结果整体过一遍调整图层的滤镜。
 *
 * 不透明度不是「滤镜强度」而是「效果与原图的混合比」，因此低于 100% 时
 * 先把原样按比例叠回来，这样滑杆从 0 到 100 是一条平滑的过渡。
 */
function applyAdjust(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
  w: number,
  h: number,
): void {
  if (!layer.visible || layer.opacity <= 0 || !layer.adjust) return;

  const buf = adjustBuffer(w, h);
  const bc = mustCtx(buf);
  bc.drawImage(ctx.canvas, 0, 0);

  /**
   * 只处理「范围包围盒」里的像素。
   *
   * 局部调色的蒙版只在范围四周非零（羽化也含在 bounds 里），所以盒外一个像素都不用碰。
   * 大图上圈一小块时，这一条把「整幅读回 + 回写」变成「小块读回 + 回写」——
   * 拖动滑杆跟不跟手就体现在这儿。
   */
  const box = (() => {
    // 没有范围 / 没有生效的蒙版时，整幅都要处理（否则会留下一个硬边的方框）
    if (!layer.window || !layer.mask || layer.maskActive === false) return { x: 0, y: 0, w, h };
    /**
     * 线性例外：它的蒙版是**半个画面全为 1**（线的一侧整片都调），
     * 而 windowBounds 只是"线段 ± 羽化"那么一块 —— 按它裁的话，
     * 渐变会被切成一条横带，两侧的调色被吞掉。所以线性一律处理整幅。
     */
    if (layer.window.kind === "line") return { x: 0, y: 0, w, h };
    const b = windowBounds(layer.window);
    const x = Math.max(0, Math.floor(b.x));
    const y = Math.max(0, Math.floor(b.y));
    const x2 = Math.min(w, Math.ceil(b.x + b.w));
    const y2 = Math.min(h, Math.ceil(b.y + b.h));
    if (x2 <= x || y2 <= y) return { x: 0, y: 0, w: 0, h: 0 };
    return { x, y, w: x2 - x, h: y2 - y };
  })();
  if (box.w === 0 || box.h === 0) return;

  // 像素级调整：无法用 SVG 滤镜表达的一类，走 ImageData 内核
  if (needsPixelPass(layer.adjust)) {
    const img =
      box.w === w && box.h === h && box.x === 0 && box.y === 0
        ? bc.getImageData(0, 0, w, h)
        : bc.getImageData(box.x, box.y, box.w, box.h);
    applyPixelAdjust(layer.adjust, img);
    bc.putImageData(img, box.x, box.y);
  } else {
    const filter = adjustFilter(layer.adjust, layer.id);
    if (!filter) return;
    bc.filter = filter;
    bc.globalCompositeOperation = "copy";
    bc.drawImage(buf, 0, 0);
    bc.filter = "none";
    bc.globalCompositeOperation = "source-over";
  }

  /**
   * 蒙版：调色层也吃蒙版 —— 这就是「局部调色」（达芬奇的 Power Window）。
   *
   * 做法是把调整结果先乘上蒙版 alpha（destination-in），只有蒙版覆盖的地方
   * 才保留调整后的像素；再按图层不透明度整体叠回去。羽化过的蒙版边缘是
   * 渐变 alpha，于是过渡是平滑的，不会出现硬边。
   */
  let src = buf;
  const mask = layer.mask;
  if (mask && layer.maskActive !== false) {
    const mb = maskBuffer(w, h);
    const mc = mustCtx(mb);
    mc.setTransform(1, 0, 0, 1, 0, 0);
    mc.globalCompositeOperation = "source-over";
    mc.clearRect(0, 0, w, h);
    // 盒外的蒙版恒为 0，所以只算盒内；外面留空 = 不覆盖下面（下面本来就是原样）
    mc.save();
    mc.beginPath();
    mc.rect(box.x, box.y, box.w, box.h);
    mc.clip();
    mc.drawImage(buf, 0, 0);
    mc.globalCompositeOperation = "destination-in";
    mc.drawImage(mask, 0, 0);
    mc.restore();
    mc.globalCompositeOperation = "source-over";
    src = mb;
  }

  ctx.save();
  ctx.globalCompositeOperation = blendOp(layer.blend);
  ctx.filter = "none";
  /**
   * 不透明度 = 「效果强度」：按 alpha 叠，等于在调整结果与原始画面之间插值。
   * 老写法是把同一张调整结果画两遍（一遍 1.0、一遍 1-opacity），
   * 同色叠同色等于没叠，滑杆其实不生效。
   */
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

/* ---------------------------------------------------------------- 整档合成 */

/**
 * 绘制过程中的临时替换：把栈里第 index 层换成 layer。
 *
 * 未抬笔的笔画、拖动中的位移、正在涂的蒙版都靠它即时回显 ——
 * 好处是回显走的是与最终结果完全相同的合成路径，不会出现「一抬笔就变样」。
 */
export interface LayerOverride {
  index: number;
  layer: StrataLayer;
  /**
   * 落笔中的「墨迹增量」。有它时显示层不必整档重合成：
   * 静止画面照旧画一遍，再按脏矩形把这层笔迹叠上去。
   */
  ink?: InkOverlay | null;
}

export interface InkOverlay {
  /** 全分辨率笔迹缓冲（透明底，颜色与流量都已烘进去） */
  surface: HTMLCanvasElement;
  /** 橡皮：叠的时候用 destination-out */
  erase: boolean;
  /** 笔刷不透明度 0–100 */
  opacity: number;
  /** 本帧新增笔迹的脏矩形（文档坐标，右/下开区间）；零面积表示「这一笔还没松手，只是没新笔尖」 */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * 合成整份文档。
 *
 * 目标画布会被整体覆盖（含清空），因此不必事先擦除。
 */
export function composeDoc(
  doc: StrataDoc,
  target: HTMLCanvasElement,
  override?: LayerOverride | null,
): HTMLCanvasElement {
  if (target.width !== doc.width) target.width = doc.width;
  if (target.height !== doc.height) target.height = doc.height;
  const ctx = mustCtx(target);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, target.width, target.height);

  // 先把「临时替换」并进一份等长副本：组内子层正在描的笔画也要能即时回显，
  // 而子层在扁平数组里同样是按 id 定位的，所以副本一份就够。
  const list = override
    ? doc.layers.map((l, i) => (override.index === i ? override.layer : l))
    : doc.layers;

  // 深挖空要穿透到全局栈底：快照最底层的像素（背景层），不是空白透明。
  // PS 深挖空 = 挖到背景图层；没有背景层时才落到透明。
  // 只有真的存在「深挖空」图层才做这份全幅快照 —— 否则一张 24MP 的图每帧白抄一遍。
  const needsDeep = list.some((l) => l.knockoutMode === "deep" && l.visible && l.opacity > 0);
  if (needsDeep) {
    if (!globalBaseBuf) globalBaseBuf = document.createElement("canvas");
    if (globalBaseBuf.width !== target.width) globalBaseBuf.width = target.width;
    if (globalBaseBuf.height !== target.height) globalBaseBuf.height = target.height;
    const gbc = mustCtx(globalBaseBuf);
    gbc.clearRect(0, 0, target.width, target.height);
    const bottom = list[0];
    if (bottom && bottom.kind === "pixel" && bottom.visible) {
      gbc.globalAlpha = Math.max(0, Math.min(1, bottom.opacity / 100));
      gbc.drawImage(bottom.surface, 0, 0);
      gbc.globalAlpha = 1;
    }
  } else {
    globalBaseBuf = null;
  }

  paintStack(ctx, list, target.width, target.height, null, 0);

  // 顺手把已经删掉的图层留下的 SVG 滤镜清掉 —— 图层一多，这里不回收就会越堆越多
  pruneFilters(liveLayerIds(doc, override));
  return target;
}

/**
 * 把「同一层级」的图层从下到上依次画到 ctx 上。
 *
 * 绘制顺序就是数组顺序，而组内子层在数组里紧挨着排在组的下面：轮到某个组时
 * 才把它的整棵子树渲进缓冲，再当作「组的像素」画一次 —— 因此组内子层既不必
 * 在这里单独出现，次序也不会乱。parent = null 表示顶层。
 */
/**
 * 挖空：在本层形状区域把“夹在挖空目标与本层之间”的已合成内容挖掉，露出底层。
 * 浅挖空 = 挖到本层级起始状态（组底 / 栈底）；深挖空 = 挖到全局栈底。
 * 必须在画本层之前调用：先把底层快照用本层形状裁出来，清掉本形状区的中间层，
 * 贴回底层，随后本层再用自己的混合模式 / 不透明度叠上去。
 */
function applyKnockout(
  ctx: CanvasRenderingContext2D,
  layer: StrataLayer,
  localBase: HTMLCanvasElement | null,
  w: number,
  h: number,
): void {
  const mode = layer.knockoutMode ?? "none";
  if (mode === "none" || !layer.visible || layer.opacity <= 0) return;
  const bottomSrc = mode === "deep" ? globalBaseBuf : localBase;
  if (!bottomSrc) return;
  // 本层不透明形状 = 挖空窗口
  const shape = clipBaseOf(layer, w, h);
  const tmp = knockoutBuffer(99, w, h);
  const tc = mustCtx(tmp);
  tc.clearRect(0, 0, w, h);
  tc.drawImage(bottomSrc, 0, 0);
  tc.globalCompositeOperation = "destination-in";
  tc.drawImage(shape, 0, 0);
  tc.globalCompositeOperation = "source-over";
  // 清掉形状区（中间层消失），再把底层内容贴回该区
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(shape, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(tmp, 0, 0);
  ctx.restore();
}

function paintStack(
  ctx: CanvasRenderingContext2D,
  layers: StrataLayer[],
  width: number,
  height: number,
  parent: string | null,
  depth: number,
): void {
  /**
   * 本层级真正要用到的两样「重家伙」：挖空快照、剪贴基底。
   *
   * 两者都是整幅画布的拷贝。过去无条件是每层一次 baseShape、每层一份 localBase ——
   * 一张只有背景层的 1920×1080 空白文档，一帧也要搬运三整幅像素，
   * 手感上就是「什么都没画却很钝」。这里先扫一遍本层，只有存在相应图层才付这份钱。
   */
  const level = layers.filter((l) => (l.parent ?? null) === parent);
  const needsKnock = level.some(
    (l) => (l.knockoutMode ?? "none") !== "none" && l.visible && l.opacity > 0,
  );
  const needsClip = level.some((l) => l.clip);

  // 层级起始快照：供浅挖空穿透用
  const localBase = needsKnock ? knockoutBuffer(depth, width, height) : null;
  if (localBase) {
    const lc = mustCtx(localBase);
    lc.clearRect(0, 0, width, height);
    lc.drawImage(ctx.canvas, 0, 0);
  }
  // 剪贴基底：最近一个「非剪贴」层的轮廓 + 混合模式（供剪贴层继承）
  let base: HTMLCanvasElement | null = null;
  let baseBlend: BlendId = "normal";

  for (const l of layers) {
    // 只画本层级的：别的层级由各自的父级递归带走
    if ((l.parent ?? null) !== parent) continue;

    // 调整层不画自己，而是把「下方已合成结果」整体过一遍滤镜
    if (l.kind === "adjust") {
      applyAdjust(ctx, l, width, height);
      base = null;
      continue;
    }

    if (l.kind === "group") {
      // 空组什么都不贡献（也不该拿 1×1 占位面去画）
      if (!layers.some((k) => k.parent === l.id)) continue;
      const buf = groupBuffer(depth, width, height);
      paintStack(mustCtx(buf), layers, width, height, l.id, depth + 1);
      // 浅拷贝换掉 surface，组的混合 / 不透明度 / 蒙版 / 样式就此零成本生效
      const eff: StrataLayer = { ...l, surface: buf };
      const clip = l.clip ? base : null;
      applyKnockout(ctx, eff, localBase, width, height);
      const drawn: StrataLayer =
        l.clip && l.blendClipped !== false && baseBlend !== l.blend
          ? { ...eff, blend: baseBlend }
          : eff;
      paintStyledLayer(ctx, drawn, clip);
      if (!l.clip && needsClip) {
        base = clipBaseOf(eff, width, height);
        baseBlend = l.blend;
      }
      continue;
    }

    const clip = l.clip ? base : null;
    applyKnockout(ctx, l, localBase, width, height);
    // 「将剪切图层混合成组」缺省开：剪贴层用基底的混合模式，保留剪贴组的整体外观
    const drawn: StrataLayer =
      l.clip && l.blendClipped !== false && baseBlend !== l.blend
        ? { ...l, blend: baseBlend }
        : l;
    paintStyledLayer(ctx, drawn, clip);
    if (!l.clip && needsClip) {
      base = clipBaseOf(l, width, height);
      baseBlend = l.blend;
    }
  }
}

/** 当前还活着的图层 id（含临时替换进来的那一层）。 */
function liveLayerIds(doc: StrataDoc, override?: LayerOverride | null): Set<string> {
  const ids = new Set<string>();
  doc.layers.forEach((layer, i) => {
    ids.add(override && override.index === i ? override.layer.id : layer.id);
  });
  return ids;
}

/**
 * 「复制合并」用：把文档合成成一张新画布，与目标解耦。
 */
export function flattenDoc(doc: StrataDoc): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = doc.width;
  out.height = doc.height;
  return composeDoc(doc, out);
}
