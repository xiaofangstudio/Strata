/**
 * 导出编码：PNG / JPEG / WebP / TIFF 16bit。
 *
 * 之前只写了 PNG（无损、体积大）。这里补上两种有损格式 —— 但有个坑必须处理：
 * **JPEG 没有 alpha 通道**，直接把带透明的画布交给它，透明区会变成黑色。
 * 所以 JPEG 一律先铺一层白底再编码（与 PS 的「拼合后存 JPG」一致）。
 *
 * tiff16 是「写 16bit 真通路」：16bit 源打开的文档（doc.depth = 16）
 * 默认选它，位深不在导出环节悄悄掉回 8。编码与解码同在 engine/tiff.ts，可互验。
 */
import { encodePng } from "./image";
import { encodeTiff16 } from "./tiff";

export type ExportFormat = "png" | "jpeg" | "webp" | "tiff16" | "psd";

export interface ExportFormatSpec {
  id: ExportFormat;
  label: string;
  ext: string;
  mime: string;
  /** 有损格式才需要质量参数 */
  lossy: boolean;
  /** 面板上的一句说明 */
  note: string;
}

export const EXPORT_FORMATS: readonly ExportFormatSpec[] = [
  { id: "png", label: "PNG", ext: "png", mime: "image/png", lossy: false, note: "无损 · 保留透明" },
  { id: "jpeg", label: "JPEG", ext: "jpg", mime: "image/jpeg", lossy: true, note: "有损 · 体积小 · 白底" },
  { id: "webp", label: "WebP", ext: "webp", mime: "image/webp", lossy: true, note: "有损 · 体积更小 · 保留透明" },
  { id: "tiff16", label: "TIFF 16bit", ext: "tif", mime: "image/tiff", lossy: false, note: "无损 · 16bit/通道 · 保留透明" },
  { id: "psd", label: "PSD", ext: "psd", mime: "image/vnd.adobe.photoshop", lossy: false, note: "Photoshop 格式 · 保留透明 · 供 PS 打开继续用" },
];

export function formatSpec(id: ExportFormat): ExportFormatSpec {
  return EXPORT_FORMATS.find((f) => f.id === id) ?? EXPORT_FORMATS[0];
}

/** 把透明区铺成白底（JPEG 用）。不透明像素逐位不变。 */
function flattenOnWhite(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext("2d");
  if (!ctx) return src;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  return out;
}

/**
 * 把画布编成字节。
 *
 * @param quality 1–100，只对有损格式有效
 */
export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  quality = 92,
): Promise<Uint8Array> {
  if (format === "png") return encodePng(canvas);
  if (format === "tiff16") return encodeTiff16(canvas);
  if (format === "psd") return encodePsd(canvas);

  const src = format === "jpeg" ? flattenOnWhite(canvas) : canvas;
  const q = Math.min(100, Math.max(1, quality)) / 100;
  const blob = await new Promise<Blob | null>((resolve) => {
    src.toBlob(resolve, formatSpec(format).mime, q);
  });
  if (!blob) throw new Error("浏览器没能生成图像数据");
  return new Uint8Array(await blob.arrayBuffer());
}

/** 建议文件名：把原扩展名换掉，没有就补上。 */
export function suggestFileName(name: string, format: ExportFormat): string {
  const base = name.replace(/\.(png|jpe?g|webp|gif|bmp|tiff?|psd|strata)$/i, "");
  return `${base}.${formatSpec(format).ext}`;
}

/* --------------------------------------------------------------- PSD 导出 */

/** PackBits（RLE）编码一段扫描线：PSD 图像数据的标准压缩。 */
export function packBits(line: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    // 找一段重复（至少 3 字节才值得 RLE）
    let run = 1;
    while (i + run < n && run < 128 && line[i + run] === line[i]) run += 1;
    if (run >= 3) {
      out.push(257 - run); // (1 - run) & 0xff
      out.push(line[i]);
      i += run;
      continue;
    }
    // 找一段非重复字面量（最多 128 字节）
    let lit = 1;
    while (i + lit < n && lit < 128 && (i + lit + 2 >= n || line[i + lit] !== line[i + lit + 1] || line[i + lit] !== line[i + lit + 2])) {
      if (i + lit + 2 < n && line[i + lit] === line[i + lit + 1] && line[i + lit] === line[i + lit + 2]) break;
      lit += 1;
    }
    out.push(lit - 1); // 字面量头（0..127）
    for (let k = 0; k < lit; k += 1) out.push(line[i + k]);
    i += lit;
  }
  return new Uint8Array(out);
}

/**
 * 扁平 8bit RGB(+A) PSD：header + color mode + resources + 空图层节 + RLE 像素。
 * Photoshop 可直接打开继续编辑 —— 教程里「保存为 PSD 当置换图」这类互通就靠它。
 */
function encodePsd(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画布没有 2d 上下文");
  const { width: w, height: h } = canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];

  // 1) File header：签名 8BPS / 版本 1 / 保留 0 / 通道 4(RGBA) / 高 / 宽 / 深度 8 / RGB 模式(3)
  const header = new Uint8Array([
    0x38, 0x42, 0x50, 0x53, // "8BPS"
    0, 1, // version
    0, 0, 0, 0, 0, 0, // reserved
    0, 4, // channels
    ...u32(h),
    ...u32(w),
    0, 8, // depth
    0, 3, // color mode: RGB
  ]);

  // 2) Color mode data（RGB 模式为空）3) Image resources（空）
  const colorMode = new Uint8Array(4);
  const resources = new Uint8Array(4);

  // 4) Layer & mask info：写 0（扁平图，没有图层节）
  const layerMask = new Uint8Array(4);

  // 5) Image data：RLE —— 每通道每行 PackBits，行字节表放最前
  const channels = 4;
  const rowCounts = new Uint8Array(channels * h * 2);
  const planeRows: Uint8Array[] = [];
  const view = new DataView(rowCounts.buffer);
  let offset = 0;
  for (let c = 0; c < channels; c += 1) {
    for (let y = 0; y < h; y += 1) {
      const row = new Uint8Array(w);
      const base = y * w * 4;
      for (let x = 0; x < w; x += 1) {
        row[x] = d[base + x * 4 + c];
      }
      const packed = packBits(row);
      planeRows.push(packed);
      view.setUint16(offset, packed.length, false);
      offset += 2;
    }
  }
  const totalLen = planeRows.reduce((s, r) => s + r.length, 0);
  const imageData = new Uint8Array(2 + 2 + rowCounts.length + totalLen);
  const iv = new DataView(imageData.buffer);
  iv.setUint16(0, 1, false); // compression: RLE
  imageData.set(rowCounts, 2);
  let p = 2 + rowCounts.length;
  for (const r of planeRows) {
    imageData.set(r, p);
    p += r.length;
  }

  const sections = [header, colorMode, resources, layerMask, imageData];
  const total = sections.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(total);
  let q = 0;
  for (const b of sections) {
    out.set(b, q);
    q += b.length;
  }
  return out;
}
