/**
 * 混合器画笔。
 *
 * PS 的「立体金属字效」教程用 Alt 在材质球上吸一口颜料，再把湿润/载入/混合/
 * 干燥四项拉到 100%，直接用画笔写出字。这不是换个颜色的普通画笔：笔尖要把
 * 画布上的颜料和前景色按参数真实混合，再按载入量沉积。
 *
 * 实现沿用现有 Stroke 的笔尖动力学（压感 / 间距 / 平滑 / 纹理 / 对称都还在），
 * 由 MixerStroke 负责「每一点沉积什么颜色」。颜色场只在笔画包围盒里逐像素算，
 * 不让全图重扫拖慢落笔。
 */
import { pickColor, Stroke, type BrushSettings } from "./paint";
import { createSurface, mustCtx } from "./surface";

export interface MixerSettings {
  /** 湿润 0–100：越高越容易把画布上的颜料吸进笔里 */
  wetness: number;
  /** 载入 0–100：笔里有多少颜料可沉积，直接决定落笔浓度 */
  load: number;
  /** 混合 0–100：100 完全用吸入的颜料，0 完全用前景色 */
  mix: number;
  /** 干燥 0–100：越高笔越干，沉积越断续 */
  dry: number;
}

export const DEFAULT_MIXER: MixerSettings = {
  wetness: 100,
  load: 100,
  mix: 100,
  dry: 0,
};

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): Rgb {
  const h = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(h)) return { r: 0, g: 0, b: 0 };
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = Number.parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/**
 * 单个像素的颜料混合（纯函数）。
 *
 * wetness 决定画布颜料占比，mix 决定吸入颜料与前景色的比例，
 * load 决定沉积浓度，dry 把浓度按位置抖动削掉一部分形成干笔断口。
 */
export function mixerMix(
  fg: Rgb,
  sampled: Rgb,
  s: MixerSettings,
  grain = 0.5,
): { r: number; g: number; b: number; a: number } {
  const wet = clamp01(s.wetness / 100);
  const load = clamp01(s.load / 100);
  const mix = clamp01(s.mix / 100);
  const dry = clamp01(s.dry / 100);
  const pigment = mix * wet;
  const keep = (v: keyof Rgb, u: number) => Math.round(fg[v] * (1 - pigment) + u * pigment);
  // 干笔：按确定性颗粒阈值挖空，grain 由像素坐标 hashed 得到，同一笔位置稳定。
  const broken = dry > 0 && grain < dry * 0.55;
  const a = broken ? 0 : load * (1 - dry * 0.45);
  return {
    r: keep("r", sampled.r),
    g: keep("g", sampled.g),
    b: keep("b", sampled.b),
    a,
  };
}

/** 稳定伪随机颗粒（0–1），只依赖像素坐标，避免每帧闪烁。 */
export function mixerGrain(x: number, y: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

interface Pt {
  x: number;
  y: number;
}

export class MixerStroke {
  private readonly inner: Stroke;
  private readonly source: HTMLCanvasElement;
  private readonly settings: MixerSettings;
  private readonly fg: Rgb;
  private readonly loaded: Rgb | null;
  private readonly pts: Pt[] = [];

  constructor(
    width: number,
    height: number,
    brush: BrushSettings,
    settings: MixerSettings,
    source: HTMLCanvasElement,
    loadedHex: string | null,
    fgHex: string,
    mask: HTMLCanvasElement | null,
  ) {
    // 笔尖形状交给 Stroke；颜色由本类逐像素决定，所以内核颜色写死白色。
    this.inner = new Stroke(width, height, { ...brush, color: "#ffffff" }, false, mask);
    this.source = source;
    this.settings = settings;
    this.fg = hexToRgb(fgHex);
    this.loaded = loadedHex ? hexToRgb(loadedHex) : null;
  }

  setPen(sample: Parameters<Stroke["setPen"]>[0]): void {
    this.inner.setPen(sample);
  }

  get touched(): boolean {
    return this.pts.length > 0;
  }

  begin(x: number, y: number, pressure = 0.5, time?: number): void {
    this.pts.push({ x, y });
    this.inner.begin(x, y, pressure, time);
  }

  extend(x: number, y: number, pressure = 0.5, time?: number): void {
    this.pts.push({ x, y });
    this.inner.extend(x, y, pressure, time);
  }

  finish(): void {
    // 让 Stroke 补末尾笔尖并把纹理只裁一次；颜色场仍由本类生成。
    this.inner.finish(createSurface(this.source.width, this.source.height));
  }

  /** Alt 吸色是否成功（吸取点越界返回 null，交给调用方提示）。 */
  static sample(source: HTMLCanvasElement, x: number, y: number): string | null {
    return pickColor(source, x, y);
  }

  /** 笔迹颜色场：吸入颜料与前景色的真实混合结果，按 Stroke 形状裁切。 */
  get buffer(): HTMLCanvasElement {
    const w = this.source.width;
    const h = this.source.height;
    const out = createSurface(w, h);
    if (this.pts.length === 0) return out;

    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    for (const p of this.pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    const pad = 4;
    const bx = Math.max(0, Math.floor(x0 - pad));
    const by = Math.max(0, Math.floor(y0 - pad));
    const bw = Math.min(w - bx, Math.ceil(x1 - bx) + pad + 1);
    const bh = Math.min(h - by, Math.ceil(y1 - by) + pad + 1);
    if (bw <= 0 || bh <= 0) return out;

    const ctx = mustCtx(out);
    const img = ctx.createImageData(bw, bh);
    const src = mustCtx(this.source).getImageData(bx, by, bw, bh).data;
    for (let y = 0; y < bh; y += 1) {
      for (let x = 0; x < bw; x += 1) {
        const p = (y * bw + x) * 4;
        const sampled: Rgb = {
          r: src[p],
          g: src[p + 1],
          b: src[p + 2],
        };
        // 没吸过材质时从笔下像素现场取样；吸过则以吸入颜料为准，
        // 再按湿润度混一点当前像素，模拟笔上颜料被画布稀释。
        const base = this.loaded ?? sampled;
        const wet = this.settings.wetness / 100;
        const u: Rgb = {
          r: Math.round(base.r * (1 - wet * 0.35) + sampled.r * wet * 0.35),
          g: Math.round(base.g * (1 - wet * 0.35) + sampled.g * wet * 0.35),
          b: Math.round(base.b * (1 - wet * 0.35) + sampled.b * wet * 0.35),
        };
        const m = mixerMix(this.fg, u, this.settings, mixerGrain(bx + x, by + y));
        if (m.a <= 0 || src[p + 3] === 0 && !this.loaded) continue;
        img.data[p] = m.r;
        img.data[p + 1] = m.g;
        img.data[p + 2] = m.b;
        img.data[p + 3] = Math.round(m.a * 255);
      }
    }
    const field = createSurface(bw, bh);
    mustCtx(field).putImageData(img, 0, 0);
    // 先画颜色场，再用 Stroke 的真实笔尖当 alpha 蒙版，形状/压感都不丢。
    ctx.drawImage(field, bx, by);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(this.inner.buffer, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    return out;
  }
}
