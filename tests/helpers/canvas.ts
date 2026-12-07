/**
 * 极简 DOM / Canvas 测试替身（test double）。
 *
 * 本项目刻意不引入 jsdom / happy-dom —— 为了守住「测试不依赖真实浏览器 API」
 * 的边界。但 `src/core/layerOps.ts` 这类模块虽是「旧文档 → 新文档」的纯函数，
 * 构造图层时仍会调用 `document.createElement("canvas")`；而 `src/core/layer.ts`
 * 与 `src/engine/filters.ts` 的 SVG 滤镜注册会碰 `createElementNS` /
 * `getElementById` / `document.body`。
 *
 * 因此这里提供一份**确定性的最小替身**：只记录调用与结构，不做任何真实光栅化
 * 与 SVG 解析。用它写的断言只验证**控制流与几何**（是否返回新引用、图层顺序、
 * 锚点偏移量、尺寸夹取、是否注册了滤镜），不验证任何像素结果 —— 像素正确性
 * 属于 Rust 合成内核与 e2e 的活。
 */

/** 记录一次 drawImage 调用的实参。 */
export type DrawCall = unknown[];

/* ------------------------------------------------------------------ Canvas */

/** 最小 2D 上下文替身。 */
export class StubContext2D {
  readonly canvas: StubCanvas;
  readonly drawImageCalls: DrawCall[] = [];
  readonly calls: string[] = [];
  /** 记录每次 arc 的圆心与半径 —— 矢量笔尖（亚像素小圆）的落点。 */
  readonly arcCalls: { x: number; y: number; r: number }[] = [];

  fillStyle = "";
  strokeStyle = "";
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  filter = "none";
  imageSmoothingEnabled = false;
  imageSmoothingQuality = "low";
  lineWidth = 1;
  lineCap = "butt";
  lineJoin = "miter";
  miterLimit = 10;
  /** 当前虚线样式；形状描边选项（实线/虚线/点线）会写这里。 */
  readonly lineDash: number[] = [];
  setLineDash(dash: number[]): void {
    this.lineDash.length = 0;
    this.lineDash.push(...dash);
    this.track("setLineDash");
  }
  getLineDash(): number[] {
    return [...this.lineDash];
  }

  constructor(canvas: StubCanvas) {
    this.canvas = canvas;
  }

  private track(name: string) {
    this.calls.push(name);
  }

  setTransform(): void {
    this.track("setTransform");
  }
  /** 记录矩阵乘变换的实参 —— 供校验「单应矩阵 → canvas 矩阵」的参数顺序。 */
  readonly transformCalls: number[][] = [];
  transform(m11: number, m12: number, m21: number, m22: number, dx: number, dy: number): void {
    this.track("transform");
    this.transformCalls.push([m11, m12, m21, m22, dx, dy]);
  }
  save(): void {
    this.track("save");
  }
  restore(): void {
    this.track("restore");
  }
  translate(): void {
    this.track("translate");
  }
  rotate(): void {
    this.track("rotate");
  }
  scale(): void {
    this.track("scale");
  }
  clip(): void {
    this.track("clip");
  }
  rect(): void {
    this.track("rect");
  }
  clearRect(): void {
    this.track("clearRect");
  }
  fillRect(): void {
    this.track("fillRect");
  }
  beginPath(): void {
    this.track("beginPath");
  }
  closePath(): void {
    this.track("closePath");
  }
  moveTo(): void {
    this.track("moveTo");
  }
  lineTo(): void {
    this.track("lineTo");
  }
  ellipse(): void {
    this.track("ellipse");
  }
  /** 记录圆心与半径；画笔的矢量小笔尖走这条路径。 */
  arc(x: number, y: number, r: number): void {
    this.track("arc");
    this.arcCalls.push({ x, y, r });
  }
  /** 笔尖贴图 / 渐变都要它；替身只回一个能吞 addColorStop 的空壳。 */
  createRadialGradient(): { addColorStop: () => void } {
    this.track("createRadialGradient");
    return { addColorStop: () => {} };
  }
  /** 记录渐变起止点与色标，供图层样式渐变叠加的真值测试断言。 */
  readonly linearGradients: {
    x0: number; y0: number; x1: number; y1: number;
    stops: { at: number; css: string }[];
  }[] = [];
  createLinearGradient(x0 = 0, y0 = 0, x1 = 0, y1 = 0): { addColorStop: (at: number, css: string) => void } {
    this.track("createLinearGradient");
    const rec = { x0, y0, x1, y1, stops: [] as { at: number; css: string }[] };
    this.linearGradients.push(rec);
    return { addColorStop: (at, css) => { rec.stops.push({ at, css }); } };
  }
  /** 纹理平铺：替身只回一个非空壳，`applyTextureMask` 便会走到 fillRect。 */
  createPattern(): object {
    this.track("createPattern");
    return {};
  }
  createImageData(width: number, height: number): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  } {
    this.track("createImageData");
    return { data: new Uint8ClampedArray(width * height * 4), width, height };
  }
  fill(): void {
    this.track("fill");
  }
  stroke(): void {
    this.track("stroke");
  }
  drawImage(...args: unknown[]): void {
    this.drawImageCalls.push(args);
    // 可选的保守像素搬运：仅在「3 参整幅贴回、双方都有 pixelData」时模拟
    // source-over / destination-in 两种合成 —— 覆盖 fillSelection / 蒙版裁切
    // 这类真像素测试管线；缩放（9 参）与其它合成模式仍只记录不模拟。
    const src = args[0] as StubCanvas | undefined;
    if (!(src instanceof StubCanvas) || !src.__ctx?.pixelData || !this.pixelData) return;
    if (args.length > 3) return;
    const dx = Number(args[1]) || 0;
    const dy = Number(args[2]) || 0;
    const op = this.globalCompositeOperation;
    if (op !== "source-over" && op !== "destination-in") return;
    const alpha = Math.max(0, Math.min(1, this.globalAlpha));
    const sw = src.width;
    const sh = src.height;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const s = src.__ctx.pixelData;
    const d = this.pixelData;
    for (let j = 0; j < sh; j += 1) {
      const ty = dy + j;
      if (ty < 0 || ty >= h) continue;
      for (let i = 0; i < sw; i += 1) {
        const tx = dx + i;
        if (tx < 0 || tx >= w) continue;
        const si = (j * sw + i) * 4;
        const di = (ty * w + tx) * 4;
        const sa = (s[si + 3] / 255) * alpha;
        if (op === "destination-in") {
          // 按源的 alpha 直接缩目标 alpha（真实 Canvas2D 语义）
          d[di + 3] = Math.round(d[di + 3] * ((s[si + 3] / 255) * alpha));
          continue;
        }
        if (sa <= 0) continue;
        if (sa >= 1) {
          d[di] = s[si];
          d[di + 1] = s[si + 1];
          d[di + 2] = s[si + 2];
          d[di + 3] = s[si + 3];
        } else {
          const da = d[di + 3] / 255;
          const oa = sa + da * (1 - sa);
          for (let c = 0; c < 3; c += 1) {
            d[di + c] = Math.round(
              (s[si + c] * sa + d[di + c] * da * (1 - sa)) / (oa || 1),
            );
          }
          d[di + 3] = Math.round(oa * 255);
        }
      }
    }
  }
  /**
   * 可选的真实像素缓冲。默认 null —— 保持「替身不模拟光栅化」的项目惯例。
   * 只有在需要验证逐像素算法（如历史记录画笔按覆盖率混色）的测试里才注入。
   */
  pixelData: Uint8ClampedArray | null = null;

  /**
   * 按真实 Canvas2D 语义裁切 (sx,sy,sw,sh)。
   * 旧替身无论传什么坐标都从 (0,0) 读，导致「按取样点读 1×1 像素」这类逻辑测不出来。
   */
  getImageData(sx = 0, sy = 0, sw = this.canvas.width, sh = this.canvas.height): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  } {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const w = Math.max(0, Math.floor(sw));
    const h = Math.max(0, Math.floor(sh));
    const out = new Uint8ClampedArray(w * h * 4);
    if (!this.pixelData || w === 0 || h === 0) return { data: out, width: w, height: h };
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    for (let y = 0; y < h; y += 1) {
      const ty = y0 + y;
      if (ty < 0 || ty >= ch) continue;
      for (let x = 0; x < w; x += 1) {
        const tx = x0 + x;
        if (tx < 0 || tx >= cw) continue;
        const from = (ty * cw + tx) * 4;
        const to = (y * w + x) * 4;
        out[to] = this.pixelData[from];
        out[to + 1] = this.pixelData[from + 1];
        out[to + 2] = this.pixelData[from + 2];
        out[to + 3] = this.pixelData[from + 3];
      }
    }
    return { data: out, width: w, height: h };
  }
  putImageData(
    img?: { data: Uint8ClampedArray; width?: number; height?: number },
    dx = 0,
    dy = 0,
  ): void {
    this.track("putImageData");
    if (!this.pixelData || !img?.data) return;
    const { width, height } = this.canvas;
    // 与真实 Canvas2D 同口径：把 img 按 (dx,dy) 落进画布，越界裁掉。
    const sw = img.width ?? Math.floor(img.data.length / 4 / Math.max(1, img.height ?? height));
    const sh = img.height ?? Math.floor(img.data.length / 4 / Math.max(1, sw));
    for (let y = 0; y < sh; y += 1) {
      const ty = dy + y;
      if (ty < 0 || ty >= height) continue;
      for (let x = 0; x < sw; x += 1) {
        const tx = dx + x;
        if (tx < 0 || tx >= width) continue;
        const from = (y * sw + x) * 4;
        const to = (ty * width + tx) * 4;
        this.pixelData[to] = img.data[from];
        this.pixelData[to + 1] = img.data[from + 1];
        this.pixelData[to + 2] = img.data[from + 2];
        this.pixelData[to + 3] = img.data[from + 3];
      }
    }
  }
}

/**
 * 是否给新画布的 2D 上下文自动分配真实像素缓冲。
 * 默认 false，维持「替身不模拟光栅化」的惯例；需要逐像素算法的测试临时打开，
 * 这样 cloneSurface 生成的画布也能承接 putImageData 的结果。
 */
let stubPixelMode = false;
export function setStubPixelMode(on: boolean): void {
  stubPixelMode = on;
}

/** 最小画布替身。 */
export class StubCanvas {
  width: number;
  height: number;
  __ctx: StubContext2D | null = null;

  constructor(width = 1, height = 1) {
    this.width = width;
    this.height = height;
  }

  getContext(kind: string): StubContext2D | null {
    if (kind !== "2d") return null;
    if (!this.__ctx) {
      this.__ctx = new StubContext2D(this);
      if (stubPixelMode) {
        this.__ctx.pixelData = new Uint8ClampedArray(this.width * this.height * 4);
      }
    }
    return this.__ctx;
  }

  /** 最近一次绘制记录（测试断言锚点偏移用）。 */
  get drawImageCalls(): DrawCall[] {
    return this.__ctx?.drawImageCalls ?? [];
  }

  /** 记录到的矢量笔尖（arc）落点，用于验证笔迹是否连续。 */
  get arcCalls(): { x: number; y: number; r: number }[] {
    return this.__ctx?.arcCalls ?? [];
  }
}

/** 取出某张替身画布上记录的 drawImage 调用（缺省返回空数组）。 */
export function drawCalls(canvas: unknown): DrawCall[] {
  return (canvas as StubCanvas | null)?.drawImageCalls ?? [];
}

/* ------------------------------------------------------- 最小 SVG DOM 替身 */

/**
 * 最小元素替身 —— 只实现 `filters.ts` 注册流程真正用到的成员：
 * setAttribute / getAttribute / id / style.cssText / innerHTML /
 * appendChild / remove / children / isConnected。
 */
export class StubElement {
  readonly namespaceURI: string | null;
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: StubElement[] = [];
  readonly style: { cssText: string } = { cssText: "" };
  innerHTML = "";
  parent: StubElement | null = null;
  isConnected = false;

  constructor(tagName: string, namespaceURI: string | null = null) {
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
  }

  get id(): string {
    return this.attributes.get("id") ?? "";
  }
  set id(value: string) {
    this.attributes.set("id", value);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: StubElement): StubElement {
    child.parent = this;
    child.isConnected = true;
    this.children.push(child);
    return child;
  }

  remove(): void {
    const p = this.parent;
    if (p) {
      const i = p.children.indexOf(this);
      if (i >= 0) p.children.splice(i, 1);
    }
    this.parent = null;
    this.isConnected = false;
  }

  /** 整棵子树的 tag 名（含自身），排查结构用。 */
  tree(): string[] {
    return [this.tagName, ...this.children.flatMap((c) => c.tree())];
  }
}

export interface DomStub {
  /** 安装替身后新建的所有画布，便于排查。 */
  readonly created: StubCanvas[];
  /** 替身里的 <body>，SVG 根节点会挂在它下面。 */
  readonly body: StubElement;
  /** 按 tag 名查找已创建的元素（递归自上而下）。 */
  findAll(tagName: string): StubElement[];
  /** 已注册的 SVG <filter> 元素（断言标记内容 / 数量用）。 */
  filters(): StubElement[];
  /** 卸载替身，恢复安装前的全局状态。 */
  restore(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * 把 `globalThis.document` 换成最小替身（同时支持 canvas 与 SVG 注册）；
 * 返回句柄以便测试结束恢复。
 */
export function installDomStub(): DomStub {
  const created: StubCanvas[] = [];
  const elements: StubElement[] = [];
  const previous = (globalThis as Record<string, unknown>).document;

  const body = new StubElement("body", null);
  body.isConnected = true;

  const makeCanvas = (): StubCanvas => {
    const c = new StubCanvas(1, 1);
    created.push(c);
    return c;
  };

  const collect = (el: StubElement, tagName: string, out: StubElement[]): void => {
    if (el.tagName.toLowerCase() === tagName) out.push(el);
    for (const child of el.children) collect(child, tagName, out);
  };

  const findByTag = (tagName: string): StubElement[] => {
    const out: StubElement[] = [];
    collect(body, tagName.toLowerCase(), out);
    return out;
  };

  const findById = (id: string): StubElement | null => {
    const stack: StubElement[] = [body];
    while (stack.length) {
      const el = stack.pop() as StubElement;
      if (el.id === id) return el;
      stack.push(...el.children);
    }
    return null;
  };

  const doc = {
    body,
    createElement(tag: string): StubCanvas {
      if (tag !== "canvas") {
        throw new Error(`DOM 替身不支持 createElement("${tag}")`);
      }
      return makeCanvas();
    },
    createElementNS(ns: string, tag: string): StubElement {
      const el = new StubElement(tag, ns);
      elements.push(el);
      return el;
    },
    getElementById(id: string): StubElement | null {
      return findById(id);
    },
  };

  (globalThis as Record<string, unknown>).document = doc;

  // Node 环境没有 ImageData；智能滤镜栈等像素管线要 `new ImageData(...)`。
  // 提供与真实构造器同形的替身（两种构造形态都支持），putImageData 里只读
  // data/width/height，因此与真实实例完全兼容。
  const prevImageData = (globalThis as Record<string, unknown>).ImageData;
  if (prevImageData === undefined) {
    class StubImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(a: number | Uint8ClampedArray, b?: number, c?: number) {
        if (a instanceof Uint8ClampedArray) {
          const w = b ?? 1;
          const h = c ?? Math.max(1, a.length / 4 / Math.max(1, w));
          this.data = a;
          this.width = w;
          this.height = h;
        } else {
          this.width = a;
          this.height = b ?? 1;
          this.data = new Uint8ClampedArray(this.width * this.height * 4);
        }
      }
    }
    (globalThis as Record<string, unknown>).ImageData = StubImageData;
  }

  return {
    created,
    body,
    findAll: findByTag,
    filters(): StubElement[] {
      return findByTag("filter").filter((el) => el.namespaceURI === SVG_NS);
    },
    restore(): void {
      (globalThis as Record<string, unknown>).document = previous;
      if (prevImageData === undefined) delete (globalThis as Record<string, unknown>).ImageData;
    },
  };
}

/** 兼容旧名：只关心中途建出的画布时可直接用这个别名。 */
export const installCanvasStub = installDomStub;
