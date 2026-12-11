/**
 * 图片包（Picture Package）—— 文件 > 自动 > 图片包。
 *
 * PS 的这个功能是「同一张图在一页纸上排 N 份」：证件照、贴纸、名片拼版都用它。
 * 这里不引第三方排版库，就按纸张毫米尺寸切格子：
 *
 *   纸张（复用 printSheet 的 PAPERS）→ 行×列 → 每格等分（扣页边距与格间距）
 *   → 每格内按比例装下整幅图（contain，不裁切）→ 可选格线/裁切标记
 *
 * 输出复用打印链路：一张整页位图 → 隐藏 iframe 打印 / 写一页 PDF。
 */
import { PAPERS, paperSize, type Orientation, type PrintSettings } from "./printSheet";

export interface PackagePreset {
  id: string;
  label: string;
  rows: number;
  cols: number;
}

/** 与 PS 图片包预设同一套数量（1 / 2 / 4 / 6 / 9）。 */
export const PACKAGE_PRESETS: readonly PackagePreset[] = [
  { id: "p1", label: "1 张（整页）", rows: 1, cols: 1 },
  { id: "p2", label: "2 张（上下）", rows: 2, cols: 1 },
  { id: "p2h", label: "2 张（左右）", rows: 1, cols: 2 },
  { id: "p4", label: "4 张（2×2）", rows: 2, cols: 2 },
  { id: "p6", label: "6 张（2×3）", rows: 2, cols: 3 },
  { id: "p9", label: "9 张（3×3）", rows: 3, cols: 3 },
  { id: "custom", label: "自定", rows: 2, cols: 2 },
];

export interface PackageSettings {
  presetId: string;
  rows: number;
  cols: number;
  paperId: string;
  customW: number;
  customH: number;
  orientation: Orientation;
  /** 页边距（mm） */
  marginMm: number;
  /** 格子间距（mm） */
  gapMm: number;
  /** 每格内留白（mm）；0 表示图贴满格子 */
  insetMm: number;
  /** 细裁切线 */
  cutLines: boolean;
  /** 页脚说明 */
  caption: boolean;
  dpi: number;
}

export const DEFAULT_PACKAGE: PackageSettings = {
  presetId: "p4",
  rows: 2,
  cols: 2,
  paperId: "a4",
  customW: 210,
  customH: 297,
  orientation: "portrait",
  marginMm: 8,
  gapMm: 4,
  insetMm: 2,
  cutLines: true,
  caption: false,
  dpi: 300,
};

const MM_PER_INCH = 25.4;
const mmToPx = (mm: number, dpi: number): number => (mm / MM_PER_INCH) * dpi;

export interface PackageCell {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackageGrid {
  pageW: number;
  pageH: number;
  cellW: number;
  cellH: number;
  cells: PackageCell[];
}

/** 纸张 → 行×列 → 格子矩形（毫米）。行优先，与 PS 一致。 */
export function computePackageGrid(s: PackageSettings): PackageGrid {
  const paper: PrintSettings = {
    paperId: s.paperId,
    customW: s.customW,
    customH: s.customH,
    orientation: s.orientation,
    scaleMode: "fit",
    scalePct: 100,
    targetDpi: s.dpi,
    marginMm: s.marginMm,
    bleedMm: 0,
    marks: false,
    registration: false,
    caption: s.caption,
    renderDpi: s.dpi,
  };
  const page = paperSize(paper);
  const rows = Math.max(1, Math.min(12, Math.round(s.rows)));
  const cols = Math.max(1, Math.min(12, Math.round(s.cols)));
  const m = Math.max(0, s.marginMm);
  const gap = Math.max(0, s.gapMm);
  const cellW = (page.w - m * 2 - gap * (cols - 1)) / cols;
  const cellH = (page.h - m * 2 - gap * (rows - 1)) / rows;
  const cells: PackageCell[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      cells.push({
        x: m + c * (cellW + gap),
        y: m + r * (cellH + gap),
        w: cellW,
        h: cellH,
      });
    }
  }
  return { pageW: page.w, pageH: page.h, cellW, cellH, cells };
}

/** 纸张 + 格子 → 整页位图（白底、每格 contain、可选裁切线）。 */
export function renderPackagePage(source: HTMLCanvasElement, s: PackageSettings): HTMLCanvasElement {
  const grid = computePackageGrid(s);
  const dpi = s.dpi;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(mmToPx(grid.pageW, dpi)));
  canvas.height = Math.max(1, Math.round(mmToPx(grid.pageH, dpi)));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const inset = Math.max(0, s.insetMm);
  const ratio = source.width / Math.max(1, source.height);

  for (const cell of grid.cells) {
    const bx = cell.x + inset;
    const by = cell.y + inset;
    const bw = Math.max(0.5, cell.w - inset * 2);
    const bh = Math.max(0.5, cell.h - inset * 2);
    // contain：按格子的比例决定图的实际占位
    let w = bw;
    let h = bw / ratio;
    if (h > bh) {
      h = bh;
      w = bh * ratio;
    }
    const x = bx + (bw - w) / 2;
    const y = by + (bh - h) / 2;
    ctx.drawImage(source, mmToPx(x, dpi), mmToPx(y, dpi), mmToPx(w, dpi), mmToPx(h, dpi));

    if (s.cutLines) {
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = Math.max(1, mmToPx(0.12, dpi));
      ctx.setLineDash([mmToPx(1.1, dpi), mmToPx(1.1, dpi)]);
      ctx.strokeRect(mmToPx(cell.x, dpi), mmToPx(cell.y, dpi), mmToPx(cell.w, dpi), mmToPx(cell.h, dpi));
      ctx.restore();
    }
  }

  if (s.caption) {
    const size = Math.max(9, mmToPx(1.9, dpi) * 0.72);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.font = `${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textBaseline = "bottom";
    const preset = PACKAGE_PRESETS.find((p) => p.id === s.presetId);
    const label = preset?.id === "custom" ? `${s.rows}×${s.cols}` : preset?.label ?? "";
    ctx.fillText(
      `图片包 · ${label} · ${grid.pageW.toFixed(0)}×${grid.pageH.toFixed(0)}mm · ${dpi}dpi`,
      mmToPx(s.marginMm, dpi),
      canvas.height - mmToPx(2.5, dpi),
    );
    ctx.restore();
  }
  return canvas;
}

/** 纸张下拉用：与打印窗同一份预设。 */
export const PACKAGE_PAPERS = PAPERS;
