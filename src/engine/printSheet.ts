/**
 * 打印片（Print Sheet）—— 文件 > 打印 的真实出口。
 *
 * 3.0.34 及以前，「打印」只是调 `window.print()`：WebView 会把整个编辑器界面
 * 交给系统打印框，纸上出来的是工具条和面板。这里补齐 PS 的打印链路：
 *
 *   纸张 / 方向 / 缩放（适合介质·自定百分比·按目标 DPI）/ 位置 / 页边距
 *   / 出血 / 裁切标记 / 套准标记 / 印刷说明 → 一张按目标 dpi 渲染的整页位图
 *   → 隐藏 iframe 的 `@page` 打印，或写成一页 PDF（复用 core/pdf.ts）。
 *
 * 版式换算全部按毫米做（与 PS/InDesign 一致），只在最后一步乘 dpi 变像素，
 * 所以 210×297mm @300dpi 恰好是 2480×3508px，不会因为浮点累积跑偏。
 */

/** 纸张（毫米，竖版基准；横版在 layout 里交换宽高）。 */
export interface PaperPreset {
  id: string;
  label: string;
  w: number;
  h: number;
}

export const PAPERS: readonly PaperPreset[] = [
  { id: "a4", label: "A4", w: 210, h: 297 },
  { id: "a3", label: "A3", w: 297, h: 420 },
  { id: "a5", label: "A5", w: 148, h: 210 },
  { id: "b5", label: "B5", w: 176, h: 250 },
  { id: "letter", label: "Letter", w: 215.9, h: 279.4 },
  { id: "legal", label: "Legal", w: 215.9, h: 355.6 },
  { id: "photo10x15", label: "10 × 15 cm", w: 100, h: 150 },
  { id: "photo13x18", label: "13 × 18 cm", w: 130, h: 180 },
  { id: "photo20x30", label: "20 × 30 cm", w: 200, h: 300 },
  { id: "custom", label: "自定", w: 210, h: 297 },
];

export type Orientation = "portrait" | "landscape";
/** 适合介质 / 自定百分比 / 按目标 DPI 重采样 */
export type ScaleMode = "fit" | "custom" | "dpi";

export interface PrintSettings {
  paperId: string;
  /** 自定纸张的毫米尺寸（paperId === "custom" 时生效） */
  customW: number;
  customH: number;
  orientation: Orientation;
  scaleMode: ScaleMode;
  /** custom 模式的百分比 */
  scalePct: number;
  /** dpi 模式的目标打印分辨率 */
  targetDpi: number;
  /** 四周页边距（mm），适合介质按它扣减 */
  marginMm: number;
  /** 出血（mm），只画参考线，不改变图像 */
  bleedMm: number;
  /** 裁切标记 */
  marks: boolean;
  /** 套准标记 */
  registration: boolean;
  /** 页脚印刷说明 */
  caption: boolean;
  /** 渲染页面的 dpi（图像与标记都按它栅格化） */
  renderDpi: number;
}

export const PRINT_RENDER_DPIS: readonly number[] = [150, 300, 600];

export const DEFAULT_PRINT: PrintSettings = {
  paperId: "a4",
  customW: 210,
  customH: 297,
  orientation: "portrait",
  scaleMode: "fit",
  scalePct: 100,
  targetDpi: 300,
  marginMm: 6,
  bleedMm: 3,
  marks: true,
  registration: false,
  caption: true,
  renderDpi: 300,
};

const MM_PER_INCH = 25.4;

/** 纸张的物理尺寸（已按方向交换）。 */
export function paperSize(s: PrintSettings): { w: number; h: number } {
  const preset = PAPERS.find((p) => p.id === s.paperId) ?? PAPERS[0];
  const baseW = s.paperId === "custom" ? s.customW : preset.w;
  const baseH = s.paperId === "custom" ? s.customH : preset.h;
  const w = Math.max(10, Math.min(2000, baseW));
  const h = Math.max(10, Math.min(2000, baseH));
  return s.orientation === "landscape" ? { w: h, h: w } : { w, h };
}

/** 像素 → 毫米（按文档分辨率；未标记 dpi 的图按 72 处理，与 PS 一致）。 */
export function naturalSize(pxW: number, pxH: number, dpi: number | undefined): { w: number; h: number } {
  const d = dpi && dpi > 0 ? dpi : 72;
  return { w: (pxW / d) * MM_PER_INCH, h: (pxH / d) * MM_PER_INCH };
}

export interface PrintLayout {
  /** 纸张毫米尺寸 */
  pageW: number;
  pageH: number;
  /** 落到纸上的图像毫米尺寸 */
  imgW: number;
  imgH: number;
  /** 图像左上角（毫米，纸张坐标系） */
  imgX: number;
  imgY: number;
  /** 相对原始物理尺寸的缩放系数 */
  scale: number;
}

/**
 * 版式计算。图像在纸内居中，`custom` 只在「适合介质」时额外扣页边距 ——
 * 自定百分比与按 DPI 是按原始物理尺寸算的，PS 也是照纸裁切而不缩回去。
 */
export function computeLayout(
  s: PrintSettings,
  naturalWmm: number,
  naturalHmm: number,
  docDpi: number | undefined,
): PrintLayout {
  const page = paperSize(s);
  const nW = Math.max(0.1, naturalWmm);
  const nH = Math.max(0.1, naturalHmm);
  // 标记要占页边，留出 8mm 才不会被打印机裁掉
  const pad = s.marks || s.registration ? Math.max(s.marginMm, 8) : s.marginMm;
  const boxW = Math.max(1, page.w - pad * 2);
  const boxH = Math.max(1, page.h - pad * 2);

  let scale: number;
  if (s.scaleMode === "fit") {
    scale = Math.min(boxW / nW, boxH / nH);
  } else if (s.scaleMode === "dpi") {
    const src = docDpi && docDpi > 0 ? docDpi : 72;
    scale = Math.max(0.01, s.targetDpi / src);
  } else {
    scale = Math.max(0.01, s.scalePct / 100);
  }

  const imgW = nW * scale;
  const imgH = nH * scale;
  return {
    pageW: page.w,
    pageH: page.h,
    imgW,
    imgH,
    imgX: (page.w - imgW) / 2,
    imgY: (page.h - imgH) / 2,
    scale,
  };
}

const mmToPx = (mm: number, dpi: number): number => (mm / MM_PER_INCH) * dpi;

/** 页面像素尺寸（渲染 / PDF 共用）。 */
export function pagePixels(layout: PrintLayout, dpi: number): { w: number; h: number } {
  return {
    w: Math.max(1, Math.round(mmToPx(layout.pageW, dpi))),
    h: Math.max(1, Math.round(mmToPx(layout.pageH, dpi))),
  };
}

export interface RenderOpts {
  layout: PrintLayout;
  source: HTMLCanvasElement;
  dpi: number;
  bleedMm: number;
  marks: boolean;
  registration: boolean;
  captionText?: string;
}

/** 裁切标记：在图像四角外侧画 5mm 长的细线（1/4 点在图像边上）。 */
function drawCropMarks(ctx: CanvasRenderingContext2D, l: PrintLayout, dpi: number, bleed: number): void {
  const gap = mmToPx(2 + Math.max(0, bleed), dpi);
  const len = mmToPx(5, dpi);
  const x0 = mmToPx(l.imgX, dpi);
  const y0 = mmToPx(l.imgY, dpi);
  const x1 = mmToPx(l.imgX + l.imgW, dpi);
  const y1 = mmToPx(l.imgY + l.imgH, dpi);
  ctx.save();
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.lineWidth = Math.max(1, mmToPx(0.15, dpi));
  ctx.beginPath();
  // 左上
  ctx.moveTo(x0 - gap, y0); ctx.lineTo(x0 - gap - len, y0);
  ctx.moveTo(x0, y0 - gap); ctx.lineTo(x0, y0 - gap - len);
  // 右上
  ctx.moveTo(x1 + gap, y0); ctx.lineTo(x1 + gap + len, y0);
  ctx.moveTo(x1, y0 - gap); ctx.lineTo(x1, y0 - gap - len);
  // 左下
  ctx.moveTo(x0 - gap, y1); ctx.lineTo(x0 - gap - len, y1);
  ctx.moveTo(x0, y1 + gap); ctx.lineTo(x0, y1 + gap + len);
  // 右下
  ctx.moveTo(x1 + gap, y1); ctx.lineTo(x1 + gap + len, y1);
  ctx.moveTo(x1, y1 + gap); ctx.lineTo(x1, y1 + gap + len);
  ctx.stroke();
  ctx.restore();
}

/** 套准标记：四边中点外侧的「圆 + 十字」。 */
function drawRegistration(ctx: CanvasRenderingContext2D, l: PrintLayout, dpi: number): void {
  const r = mmToPx(2, dpi);
  const arm = mmToPx(4, dpi);
  const off = mmToPx(8, dpi);
  const cx = [mmToPx(l.imgX, dpi), mmToPx(l.imgX + l.imgW / 2, dpi), mmToPx(l.imgX + l.imgW, dpi)];
  const cy = [mmToPx(l.imgY, dpi), mmToPx(l.imgY + l.imgH / 2, dpi), mmToPx(l.imgY + l.imgH, dpi)];
  const spots: [number, number][] = [
    [cx[1], cy[0] - off],
    [cx[1], cy[2] + off],
    [cx[0] - off, cy[1]],
    [cx[2] + off, cy[1]],
  ];
  ctx.save();
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.lineWidth = Math.max(1, mmToPx(0.12, dpi));
  for (const [x, y] of spots) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - arm, y); ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm); ctx.lineTo(x, y + arm);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 把整页画出来：白纸 → 图像（按纸面尺寸缩放、保持高画质）→ 出血参考线
 * → 裁切/套准标记 → 页脚说明。返回的就是能直接打印/写 PDF 的页面。
 */
export function renderPrintPage(opts: RenderOpts): HTMLCanvasElement {
  const { layout, dpi } = opts;
  const px = pagePixels(layout, dpi);
  const canvas = document.createElement("canvas");
  canvas.width = px.w;
  canvas.height = px.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, px.w, px.h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    opts.source,
    mmToPx(layout.imgX, dpi),
    mmToPx(layout.imgY, dpi),
    mmToPx(layout.imgW, dpi),
    mmToPx(layout.imgH, dpi),
  );

  // 出血参考线：虚线框，落在图像边缘内缩 bleed
  if (opts.bleedMm > 0) {
    const b = mmToPx(opts.bleedMm, dpi);
    ctx.save();
    ctx.strokeStyle = "rgba(220,60,60,0.55)";
    ctx.lineWidth = Math.max(1, mmToPx(0.1, dpi));
    ctx.setLineDash([mmToPx(1.2, dpi), mmToPx(1.2, dpi)]);
    ctx.strokeRect(
      mmToPx(layout.imgX, dpi) + b,
      mmToPx(layout.imgY, dpi) + b,
      Math.max(1, mmToPx(layout.imgW, dpi) - b * 2),
      Math.max(1, mmToPx(layout.imgH, dpi) - b * 2),
    );
    ctx.restore();
  }

  if (opts.marks) drawCropMarks(ctx, layout, dpi, opts.bleedMm);
  if (opts.registration) drawRegistration(ctx, layout, dpi);

  if (opts.captionText) {
    const size = Math.max(9, mmToPx(1.9, dpi) * 0.72);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    ctx.font = `${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textBaseline = "bottom";
    ctx.fillText(opts.captionText, mmToPx(layout.imgX, dpi), px.h - mmToPx(2.5, dpi));
    ctx.restore();
  }
  return canvas;
}

/** 页脚说明文案：文档名 · 纸面尺寸 · 缩放比 · dpi。 */
export function captionFor(name: string, layout: PrintLayout, dpi: number, docDpi: number | undefined): string {
  const pct = Math.round(layout.scale * 100);
  const src = docDpi && docDpi > 0 ? docDpi : 72;
  return `${name} · ${layout.pageW.toFixed(0)}×${layout.pageH.toFixed(0)}mm · ${pct}%（源 ${src}dpi）· 输出 ${dpi}dpi`;
}

/**
 * 「打印一份」：不走参数窗，直接按默认 A4 适合介质打印一张。
 * 与 PS 一致 —— 用户要的是「立刻出一张纸」，不是再确认一遍。
 */
export function printOneCopySheet(source: HTMLCanvasElement, docDpi: number | undefined): { pageW: number; pageH: number } {
  const s: PrintSettings = { ...DEFAULT_PRINT, marks: false, caption: false, bleedMm: 0, marginMm: 6 };
  const natural = naturalSize(source.width, source.height, docDpi);
  const layout = computeLayout(s, natural.w, natural.h, docDpi);
  const page = renderPrintPage({
    layout,
    source,
    dpi: s.renderDpi,
    bleedMm: 0,
    marks: false,
    registration: false,
  });
  printViaIframe(page.toDataURL("image/jpeg", 0.95), layout.pageW, layout.pageH);
  return { pageW: layout.pageW, pageH: layout.pageH };
}

/**
 * 用隐藏 iframe 打印：`@page` 精确等于纸张，纸上只有这张页面图，
 * 不会把编辑器界面带进系统打印框。iframe 打完就移除，不留 DOM。
 */
export function printViaIframe(dataUrl: string, pageWmm: number, pageHmm: number): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0;opacity:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(
    `<!doctype html><html><head><meta charset="utf-8"><style>` +
      `@page{size:${pageWmm.toFixed(2)}mm ${pageHmm.toFixed(2)}mm;margin:0}` +
      `html,body{margin:0;padding:0;background:#fff}` +
      `img{display:block;width:${pageWmm.toFixed(2)}mm;height:${pageHmm.toFixed(2)}mm}` +
      `</style></head><body><img src="${dataUrl}" alt=""></body></html>`,
  );
  doc.close();
  const go = (): void => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(() => frame.remove(), 60_000);
    }
  };
  const img = doc.querySelector("img");
  if (img && !img.complete) {
    img.addEventListener("load", go, { once: true });
    img.addEventListener("error", () => frame.remove(), { once: true });
  } else {
    setTimeout(go, 30);
  }
}
