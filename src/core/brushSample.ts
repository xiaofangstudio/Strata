/* 笔刷样本图：拿真正的落笔内核（Stroke）在一张小画布上画一道，导出成图片。
 *
 * 为什么不用名字：515 支笔里有大量参数占位、只差几个数值的同名笔，光看文字
 * 根本分不出「压感硬圆」和「压感硬圆·2」到底差在哪。画世界自己的笔刷列表也
 * 是每支笔配一张笔迹小样 —— 这里照这个做法，而且用的是同一个内核，
 * 预览里什么样、画到画布上就什么样。
 */
import { DEFAULT_BRUSH, Stroke, type BrushSettings } from "../engine/paint";
import { BRUSH_DYNAMIC_DEFAULTS } from "../ui/components/controls";

const cache = new Map<string, string>();

/** 预览尺寸固定，键里带上尺寸与颜色，换深色界面不会拿到旧图。 */
function keyOf(settings: BrushSettings, w: number, h: number): string {
  const keys: (keyof BrushSettings)[] = [
    "size",
    "tip",
    "texture",
    "textureScale",
    "textureDepth",
    "textureInvert",
    "hardness",
    "opacity",
    "flow",
    "spacing",
    "jitter",
    "roundness",
    "angle",
    "sizeJitter",
    "sizeMin",
    "angleJitter",
    "roundnessJitter",
    "roundnessMin",
    "scatterCount",
    "scatterCountJitter",
    "scatterBothAxes",
    "opacityJitter",
    "opacityMin",
    "flowJitter",
    "flowMin",
    "hueJitter",
    "saturationJitter",
    "brightnessJitter",
    "fadeSteps",
    "color",
  ];
  return `${w}x${h}|${keys.map((k) => String(settings[k] ?? "")).join(",")}`;
}

/**
 * 把一支笔在大尺寸画布上的参数，折算成小样里合适的粗细。
 * 直接按原尺寸画：2px 的铅笔看不见、400px 的大刷子糊满整张。开方压缩后
 * 细笔和粗笔的差别还在，但都落在 2–34px 的可读区间。
 */
export function previewSize(size: number, boxH: number): number {
  const cap = Math.max(3, boxH * 0.74);
  return Math.min(cap, Math.max(1.6, Math.pow(Math.max(1, size), 0.55) * 2.6));
}

/** 预览用的整套参数：库里的 patch 只写了它关心的字段，其余一律回到默认值。 */
export function previewSettings(patch: Partial<BrushSettings>, color: string, boxH: number): BrushSettings {
  const base: BrushSettings = {
    ...DEFAULT_BRUSH,
    ...BRUSH_DYNAMIC_DEFAULTS,
    ...patch,
    color,
    // 小样只有 150px 长，平滑/牵丝/末梢吸附会让它糊成一团，统一关掉
    smoothing: 0,
    pulledString: false,
    catchUp: false,
    catchUpOnEnd: false,
    // 收笔渐隐按笔尖数计（有些笔是 180 步），在 150px 的小样里会整段消失，
    // 只留两头 —— 小样里交给压感收笔表现，不叠这个动态
    fadeSteps: 0,
  };
  // 小样是给人认笔用的：流量 4% 的笔在白底上等于空白卡片，
  // 只把「看得见」的下限抬起来，笔本身的软硬、纹理、形状照原样画。
  base.flow = Math.max(base.flow, 14);
  base.opacity = Math.max(base.opacity, 50);
  return { ...base, size: previewSize(base.size, boxH) };
}

/**
 * 画一道 S 形笔迹并返回 PNG dataURL。同步执行（单笔 5–20ms），
 * 调用方负责分批调度，避免一次 515 支把主线程钉住。
 */
export function renderBrushSample(
  patch: Partial<BrushSettings>,
  color: string,
  w: number,
  h: number,
  dpr = 2,
): string {
  const cw = Math.round(w * dpr);
  const ch = Math.round(h * dpr);
  const settings = previewSettings(patch, color, ch);
  return renderOnce(settings, cw, ch);
}

function renderOnce(settings: BrushSettings, cw: number, ch: number): string {
  const key = keyOf(settings, cw, ch);
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const pad = Math.max(2, settings.size * 0.7);
  const x0 = pad;
  const x1 = cw - pad;
  const yMid = ch / 2;
  const drift = Math.min(ch * 0.13, ch / 2 - pad - 1);
  const st = new Stroke(cw, ch, settings, false, null);

  const N = 34;
  let t = 0;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const x = x0 + (x1 - x0) * u;
    // 一个来回的弧：起笔抬头、中段落下，收笔回到中线
    const y = yMid - Math.sin(u * Math.PI * 2) * drift;
    // 压感：中间重、两头轻（与真人起笔收笔一致）
    const press = 0.18 + 0.82 * Math.sin(Math.min(1, Math.max(0, u)) * Math.PI);
    if (i === 0) st.begin(x, y, press, t);
    else st.extend(x, y, press, t);
    t += 4;
  }
  st.finish(canvas, null);
  const url = canvas.toDataURL("image/png");
  cache.set(key, url);
  return url;
}

/** 只取缓存，不渲染：首屏先占位，后台慢慢填。 */
export function cachedSample(
  patch: Partial<BrushSettings>,
  color: string,
  w: number,
  h: number,
  dpr = 2,
): string | null {
  const settings = previewSettings(patch, color, Math.round(h * dpr));
  return cache.get(keyOf(settings, Math.round(w * dpr), Math.round(h * dpr))) ?? null;
}

export function clearSampleCache(): void {
  cache.clear();
}
