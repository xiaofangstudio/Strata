/**
 * 文字与形状渲染（Mark 4）。
 *
 * 插画排版绕不开「真的把字画出来」：中文、字重、字距、阴影、虚线框。
 * 自己写字形栅格化不现实，这里用 @napi-rs/canvas（预编译原生绑定，MIT）——
 * 它直接调用系统字体（微软雅黑 / 黑体 / 思源黑都在），画完把像素读回 RGBA，
 * 交给 doc.mjs 的图层栈管理。
 *
 * 所有函数都返回 { width, height, data }，与 imageOps 的图格式一致。
 */
import { existsSync } from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";

/** 中文字体回退链：优先思源/雅黑，再退黑体，最后 sans-serif。 */
const ZH_STACK = '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Noto Sans CJK SC","Microsoft YaHei","SimHei",sans-serif';
const EN_STACK = '"Inter","Segoe UI",Arial,sans-serif';

// 无头 Linux 服务器（CI / 部署机）上 fontdb 扫描可能漏掉 .ttc 集合，
// 这里把常见 CJK 字体显式注册进 GlobalFonts，路径不存在则跳过。
for (const [p, alias] of [
  ["/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf", "Droid Sans Fallback"],
  ["/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "Noto Sans CJK SC"],
  ["/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", "WenQuanYi Micro Hei"],
]) {
  try {
    if (existsSync(p)) GlobalFonts.registerFromPath(p, alias);
  } catch { /* 注册失败则退回系统扫描 */ }
}

/** 是否装了中文字体（决定默认字体栈）。 */
let zhProbe = null;
function hasChineseFont() {
  if (zhProbe !== null) return zhProbe;
  try {
    // Linux（fonts-noto-cjk 包）的家族名是「Noto Sans CJK SC」，与 Google 版
    // 「Noto Sans SC」不是同一个名字，探测必须两种都认，否则误判无中文字体。
    // 各平台中文字体家族名都不同：Windows 雅黑/宋体、Linux Noto CJK、
    // macOS 苹方/冬青，探测必须全认，否则误判无中文字体。
    zhProbe = GlobalFonts.families.some((f) =>
      /Noto Sans (CJK )?SC|Microsoft YaHei|SimHei|SimSun|Droid Sans Fallback|WenQuanYi|PingFang|Hiragino|Heiti/i.test(f.family),
    );
  } catch {
    zhProbe = false;
  }
  return zhProbe;
}

/** 从 canvas 读回 RGBA（带 alpha）。 */
function readCanvas(canvas) {
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data: img.data };
}

/** 十六进制色 → rgba() 字符串，支持 #rgb / #rrggbb / #rrggbbaa。 */
export function toCssColor(color, alpha = 1) {
  if (Array.isArray(color)) {
    return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] ?? alpha * 255})`;
  }
  const s = String(color ?? "#ffffff").trim();
  if (s.startsWith("#")) {
    let hex = s.slice(1);
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    const r = parseInt(hex.slice(0, 2), 16) || 0;
    const g = parseInt(hex.slice(2, 4), 16) || 0;
    const b = parseInt(hex.slice(4, 6), 16) || 0;
    const a = hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return `rgba(${r}, ${g}, ${b}, ${a * alpha})`;
  }
  return s;
}

/**
 * 渲染一行/多行文字，返回紧贴文字的透明底图层。
 *
 * 参数对齐排版习惯：size 字号、weight 字重、letterSpacing 字距（像素）、
 * lineHeight 行高倍数、align 对齐、shadow 阴影（{color, blur, x, y}）。
 */
export function renderText({
  text = "",
  size = 64,
  weight = 700,
  color = "#ffffff",
  font = null,
  letterSpacing = 0,
  lineHeight = 1.25,
  align = "left",
  padding = 8,
  shadow = null,
  stroke = null,
  strokeWidth = 0,
  italic = false,
}) {
  const lines = String(text).split("\n");
  const fontFamily = font || (hasChineseFont() ? ZH_STACK : EN_STACK);
  // 先用一个够大的画布量文字
  const probe = createCanvas(16, 16);
  const pctx = probe.getContext("2d");
  const fontSpec = `${italic ? "italic " : ""}${weight} ${size}px ${fontFamily}`;
  pctx.font = fontSpec;

  let maxW = 0;
  for (const line of lines) {
    const m = pctx.measureText(line);
    const w = m.width + Math.max(0, line.length - 1) * letterSpacing;
    if (w > maxW) maxW = w;
  }
  const lh = Math.round(size * lineHeight);
  const pad = padding + (shadow ? Math.ceil(shadow.blur ?? 0) + Math.abs(shadow.x ?? 0) : 0);
  const w = Math.max(1, Math.ceil(maxW) + pad * 2);
  const h = Math.max(1, Math.ceil(lh * lines.length) + pad * 2);

  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.font = fontSpec;
  ctx.textBaseline = "top";
  ctx.textAlign = align === "center" ? "center" : align === "right" ? "right" : "left";

  const x0 = align === "center" ? w / 2 : align === "right" ? w - pad : pad;
  if (shadow) {
    ctx.shadowColor = toCssColor(shadow.color ?? "#000000", shadow.alpha ?? 0.6);
    ctx.shadowBlur = shadow.blur ?? 12;
    ctx.shadowOffsetX = shadow.x ?? 0;
    ctx.shadowOffsetY = shadow.y ?? 6;
  }

  lines.forEach((line, i) => {
    const y = pad + i * lh;
    if (letterSpacing === 0) {
      if (stroke && strokeWidth > 0) {
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = toCssColor(stroke);
        ctx.strokeText(line, x0, y);
      }
      ctx.fillStyle = toCssColor(color);
      ctx.fillText(line, x0, y);
      return;
    }
    // 有字距时逐字画（canvas 没有原生 letter-spacing）
    const chars = Array.from(line);
    const total =
      chars.reduce((s, ch) => s + ctx.measureText(ch).width, 0) +
      Math.max(0, chars.length - 1) * letterSpacing;
    let cx = align === "center" ? (w - total) / 2 : align === "right" ? w - pad - total : pad;
    for (const ch of chars) {
      if (stroke && strokeWidth > 0) {
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = toCssColor(stroke);
        ctx.strokeText(ch, cx, y);
      }
      ctx.fillStyle = toCssColor(color);
      ctx.fillText(ch, cx, y);
      cx += ctx.measureText(ch).width + letterSpacing;
    }
  });

  return readCanvas(canvas);
}

/**
 * 渲染虚线框 / 实线框 / 圆角框。
 *
 * dash=[on, off] 就是「猫周围那圈虚线」。也可以画椭圆框。
 */
export function renderRect({
  width = 400,
  height = 300,
  stroke = "#ffffff",
  strokeWidth = 4,
  dash = null,
  radius = 0,
  fill = null,
  inset = 0,
}) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const sw = Math.max(0.5, strokeWidth);
  const half = sw / 2 + inset;
  ctx.lineWidth = sw;
  ctx.strokeStyle = toCssColor(stroke);
  if (dash && dash.length) ctx.setLineDash(dash);
  if (fill) {
    ctx.fillStyle = toCssColor(fill);
    roundRect(ctx, half, half, w - half * 2, h - half * 2, Math.max(0, radius));
    ctx.fill();
  }
  if (strokeWidth > 0) {
    roundRect(ctx, half, half, w - half * 2, h - half * 2, Math.max(0, radius));
    ctx.stroke();
  }
  return readCanvas(canvas);
}

/** 椭圆（描边 / 填充），用来做光环、椭圆虚线框。 */
export function renderEllipse({
  width = 300,
  height = 300,
  stroke = "#ffffff",
  strokeWidth = 4,
  dash = null,
  fill = null,
}) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const half = Math.max(0.5, strokeWidth) / 2;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w / 2 - half, h / 2 - half, 0, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = toCssColor(fill);
    ctx.fill();
  }
  if (strokeWidth > 0) {
    ctx.lineWidth = Math.max(0.5, strokeWidth);
    ctx.strokeStyle = toCssColor(stroke);
    if (dash && dash.length) ctx.setLineDash(dash);
    ctx.stroke();
  }
  return readCanvas(canvas);
}

/** 线性渐变块（做色卡、渐变遮罩背景）。 */
export function renderGradient({ width, height, stops, angle = 90 }) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const rad = (angle * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const len = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
  const g = ctx.createLinearGradient(
    cx - (Math.cos(rad) * len) / 2,
    cy - (Math.sin(rad) * len) / 2,
    cx + (Math.cos(rad) * len) / 2,
    cy + (Math.sin(rad) * len) / 2,
  );
  for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.at)), toCssColor(s.color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  return readCanvas(canvas);
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  if (rr === 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* ==================================================== 相册套件（Mark 5） */

/** hex/数组色 → [r,g,b]。 */
function toRgb(color) {
  if (Array.isArray(color)) return [color[0], color[1], color[2]];
  const s = String(color ?? "#ffffff").replace("#", "");
  const hex = s.length === 3 ? s.split("").map((c) => c + c).join("") : s.slice(0, 6);
  return [
    parseInt(hex.slice(0, 2), 16) || 0,
    parseInt(hex.slice(2, 4), 16) || 0,
    parseInt(hex.slice(4, 6), 16) || 0,
  ];
}

/**
 * 矢量路径渲染：挂钩、链子、任何手绘图形都从这里出。
 *
 * commands 是绘图指令序列（SVG 心智模型）：
 *   {op:"M", x,y} 落笔 / {op:"L", x,y} 直线 /
 *   {op:"C", x1,y1,x2,y2,x,y} 三次贝塞尔 / {op:"Q", x1,y1,x,y} 二次 /
 *   {op:"A", rx,ry,rot,large,sweep,x,y} 椭圆弧 / {op:"Z"} 闭合
 * stroke/fill 同 HTML 颜色；dash=[on,off] 虚线；画布自动按路径包围盒裁。
 */
/**
 * 把绘图指令采样成等距点列（taper 描边用）：M/L 直取、C/Q 按参数 t 采样、
 * A 按弧角采样。返回 [{x, y, t}]，t 为累计弧长占比 0–1。
 */
function sampleCommands(commands, step = 2) {
  const pts = [];
  let cur = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  const push = (x, y) => {
    const last = pts[pts.length - 1];
    const d = last ? Math.hypot(x - last.x, y - last.y) : 0;
    pts.push({ x, y, len: (last ? last.len : 0) + d });
  };
  push(0, 0);
  pts.length = 0;
  const cubic = (p0, p1, p2, p3, n = 24) => {
    for (let i = 1; i <= n; i += 1) {
      const t = i / n;
      const u = 1 - t;
      push(
        u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      );
    }
  };
  const quad = (p0, p1, p2, n = 20) => {
    for (let i = 1; i <= n; i += 1) {
      const t = i / n;
      const u = 1 - t;
      push(u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y);
    }
  };
  for (const c of commands) {
    if (c.op === "M") {
      cur = { x: c.x, y: c.y };
      start = cur;
      push(c.x, c.y);
    } else if (c.op === "L") {
      push(c.x, c.y);
      cur = { x: c.x, y: c.y };
    } else if (c.op === "C") {
      cubic(cur, { x: c.x1, y: c.y1 }, { x: c.x2, y: c.y2 }, { x: c.x, y: c.y });
      cur = { x: c.x, y: c.y };
    } else if (c.op === "Q") {
      quad(cur, { x: c.x1, y: c.y1 }, { x: c.x, y: c.y });
      cur = { x: c.x, y: c.y };
    } else if (c.op === "A") {
      // 椭圆弧：按起止角采样（rot 是椭圆整体旋转，先局部再旋转）
      const sweep = (c.sweep ?? 0) * Math.PI * 2;
      const large = c.large ?? 0;
      // 无真实起止角信息（指令只给终点），近似：从当前点绕到终点
      const n = Math.max(8, Math.round(Math.abs(c.rx) + Math.abs(c.ry)) / 2);
      const sx = cur.x;
      const sy = cur.y;
      const ex = c.x;
      const ey = c.y;
      for (let i = 1; i <= n; i += 1) {
        const t = i / n;
        push(sx + (ex - sx) * t, sy + (ey - sy) * t);
      }
      cur = { x: ex, y: ey };
      void sweep;
      void large;
    } else if (c.op === "Z") {
      push(start.x, start.y);
      cur = start;
    }
  }
  const total = pts.length > 1 ? pts[pts.length - 1].len : 0;
  if (total > 0) for (const p of pts) p.t = p.len / total;
  // 按 step 像素重采样，避免过密段拖慢描边
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i += 1) {
    if (pts[i].len - out[out.length - 1].len >= step) out.push(pts[i]);
  }
  if (pts.length > 1) out.push(pts[pts.length - 1]);
  return out;
}

export function renderPath({
  commands = [],
  stroke = "#ffffff",
  strokeWidth = 6,
  dash = null,
  fill = null,
  lineCap = "round",
  lineJoin = "round",
  taper = null,
} = {}) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (x, y) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const c of commands) {
    if (c.op === "M" || c.op === "L") visit(c.x, c.y);
    else if (c.op === "C") {
      visit(c.x1, c.y1);
      visit(c.x2, c.y2);
      visit(c.x, c.y);
    } else if (c.op === "Q") {
      visit(c.x1, c.y1);
      visit(c.x, c.y);
    } else if (c.op === "A") {
      visit(c.x - Math.abs(c.rx), c.y - Math.abs(c.ry));
      visit(c.x + Math.abs(c.rx), c.y + Math.abs(c.ry));
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 10;
    maxY = 10;
  }
  const pad = Math.ceil(strokeWidth) + 2;
  const w = Math.max(1, Math.ceil(maxX - minX) + pad * 2);
  const h = Math.max(1, Math.ceil(maxY - minY) + pad * 2);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const ox = -minX + pad;
  const oy = -minY + pad;
  ctx.lineWidth = Math.max(0.5, strokeWidth);
  ctx.strokeStyle = toCssColor(stroke);
  ctx.fillStyle = toCssColor(fill ?? "#00000000");
  ctx.lineCap = lineCap;
  ctx.lineJoin = lineJoin;
  if (dash && dash.length) ctx.setLineDash(dash);
  ctx.beginPath();
  for (const c of commands) {
    if (c.op === "M") ctx.moveTo(c.x + ox, c.y + oy);
    else if (c.op === "L") ctx.lineTo(c.x + ox, c.y + oy);
    else if (c.op === "C")
      ctx.bezierCurveTo(c.x1 + ox, c.y1 + oy, c.x2 + ox, c.y2 + oy, c.x + ox, c.y + oy);
    else if (c.op === "Q") ctx.quadraticCurveTo(c.x1 + ox, c.y1 + oy, c.x + ox, c.y + oy);
    else if (c.op === "A")
      ctx.ellipse(
        c.x + ox,
        c.y + oy,
        Math.abs(c.rx),
        Math.abs(c.ry),
        ((c.rot ?? 0) * Math.PI) / 180,
        0,
        Math.PI * 2,
      );
    else if (c.op === "Z") ctx.closePath();
  }
  if (fill) ctx.fill();
  if (strokeWidth > 0) {
    if (taper) {
      // 模拟压力（PS 描边路径勾选「模拟压力」）：笔画宽度沿弧长渐变，
      // both = 两端渐细（起落笔），start = 起笔渐入，end = 收笔渐出。
      const pts = sampleCommands(commands, 1.5);
      if (pts.length > 1) {
        ctx.setLineDash([]);
        const profile = (t) =>
          taper === "start" ? Math.min(1, t * 2.5)
          : taper === "end" ? Math.min(1, (1 - t) * 2.5)
          : Math.pow(Math.sin(Math.PI * t), 0.65);
        for (let i = 1; i < pts.length; i += 1) {
          const t = (pts[i - 1].t + pts[i].t) / 2;
          const lw = Math.max(0.35, strokeWidth * profile(t));
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(pts[i - 1].x + ox, pts[i - 1].y + oy);
          ctx.lineTo(pts[i].x + ox, pts[i].y + oy);
          ctx.stroke();
        }
      }
    } else {
      ctx.stroke();
    }
  }
  const out = readCanvas(canvas);
  // 原点信息：图层应摆放在「路径坐标系原点」的什么位置才能还原文档坐标。
  // 工具层用 x + originX / y + originY 定位，路径坐标就能直接写文档坐标。
  out.originX = minX - pad;
  out.originY = minY - pad;
  return out;
}

/**
 * 径向光晕（透明底）：加进文档就是一层「打光」。
 * 与 imageOps.radialGlow 的区别：它直接改底图像素，这个产出独立图层，
 * 可以用任何混合模式（screen/overlay/add）叠在文档任意高度。
 */
export function renderRadialGlow({
  width,
  height,
  cx,
  cy,
  radius,
  color = "#ffe0a0",
  strength = 0.5,
  falloff = 2,
}) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const [r, g, b] = toRgb(color);
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, radius));
  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const v = Math.pow(1 - t, falloff) * strength;
    grad.addColorStop(t, `rgba(${r},${g},${b},${Math.max(0, Math.min(1, v)).toFixed(4)})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  return readCanvas(canvas);
}

/**
 * 玻璃膜（明玻璃质感）：盖在全图最上面的那层。
 *
 * 三个视觉线索：整体极淡的冷色底（玻璃的体积感）、两三道斜向白色反光带
 * （光在玻璃面反射的「高光条」）、四边一圈更亮的边（玻璃厚度）。
 * 拿 screen / overlay 混合叠上去，下面内容透出来，上面浮着反光。
 */
export function renderGlass({
  width,
  height,
  tint = "#dceef8",
  strength = 0.22,
  streaks = 3,
} = {}) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  // 1) 冷色薄底
  const [tr, tg, tb] = toRgb(tint);
  ctx.fillStyle = `rgba(${tr},${tg},${tb},${(strength * 0.35).toFixed(3)})`;
  ctx.fillRect(0, 0, w, h);
  // 2) 斜向反光带（从左下到右上，宽窄不一）
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  const bands = [
    { p: 0.08, wd: 0.1, a: 0.07 },
    { p: 0.34, wd: 0.16, a: 0.05 },
    { p: 0.72, wd: 0.06, a: 0.08 },
  ].slice(0, Math.max(0, streaks));
  for (const bd of bands) {
    const cx = w * bd.p;
    ctx.strokeStyle = `rgba(255,255,255,${bd.a})`;
    ctx.lineWidth = w * bd.wd;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.25, h * 1.05);
    ctx.lineTo(cx + w * 0.55, -h * 0.05);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
  // 3) 四边玻璃厚度高光
  ctx.strokeStyle = `rgba(255,255,255,${(strength * 0.8).toFixed(3)})`;
  ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.004));
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  return readCanvas(canvas);
}

/**
 * 沿路径涂抹（真「推颜色」语义，不是模糊）：
 * 以笔刷圆为取样窗，沿点列逐小步把窗内颜色往前搬运 —— 与编辑器
 * engine/smudge.ts 的双缓冲思路一致，这里是 doc 会话的批量版。
 * points 是文档/图层局部坐标点列（两点即「由内向外拖一笔」）。
 * 返回涂抹后的 {width,height,data}。
 */
export function smudgeAlongPath({ width, height, data, points, radius = 24, strength = 0.8 }) {
  const W = Math.max(1, Math.ceil(width));
  const H = Math.max(1, Math.ceil(height));
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(W, H);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  const pts = (points ?? []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length >= 2 && radius > 0 && strength > 0) {
    const r = Math.max(2, radius);
    const a = Math.max(0.05, Math.min(1, strength));
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    for (let i = 1; i < pts.length; i += 1) {
      const x0 = pts[i - 1].x;
      const y0 = pts[i - 1].y;
      const x1 = pts[i].x;
      const y1 = pts[i].y;
      const seg = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(seg / Math.max(1, r * 0.2)));
      let px = x0;
      let py = y0;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const cx = x0 + (x1 - x0) * t;
        const cy = y0 + (y1 - y0) * t;
        // 当前窗 = 前一位置的圆，位移到当前点：把窗内颜色向前带
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.globalAlpha = a;
        ctx.drawImage(canvas, cx - px, cy - py);
        ctx.restore();
        px = cx;
        py = cy;
      }
    }
    ctx.restore();
  }
  return readCanvas(canvas);
}

/* ---------------------------------------------------------------- 沿路径排版文字 */

/**
 * 逐字沿路径落位并按切线旋转（与 UI「文字 > 沿路径排版文字」同一套语义）。
 * 路径点是文档坐标；start 是 0–1 的起点比例，upsideDown 把字翻到另一侧。
 */
export function renderPathText({
  text = "",
  points = [],
  size = 48,
  weight = 700,
  color = "#ffffff",
  font = null,
  letterSpacing = 0,
  start = 0,
  upsideDown = false,
  width = 0,
  height = 0,
}) {
  const pts = points
    .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: p.x, y: p.y }));
  if (pts.length < 2) throw new Error("沿路径排版至少需要两个路径点");
  const maxX = Math.max(...pts.map((p) => p.x));
  const maxY = Math.max(...pts.map((p) => p.y));
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const w = Math.max(1, Math.round(width || maxX + size * 2));
  const h = Math.max(1, Math.round(height || maxY + size * 2));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.font = `${weight} ${Math.max(1, Math.round(size))}px ${font || (hasChineseFont() ? ZH_STACK : EN_STACK)}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = cum[cum.length - 1];
  if (total <= 0) return readCanvas(canvas);

  const chars = Array.from(String(text).replace(/\s*\n\s*/g, " "));
  let cursor = Math.max(0, Math.min(1, Number(start))) * total;
  const at = (d) => {
    const dd = Math.max(0, Math.min(total, d));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= dd) lo = mid;
      else hi = mid;
    }
    const seg = cum[hi] - cum[lo];
    const t = seg > 1e-9 ? (dd - cum[lo]) / seg : 0;
    const a = pts[lo];
    const b = pts[hi];
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: Math.atan2(b.y - a.y, b.x - a.x) + (upsideDown ? Math.PI : 0),
    };
  };

  for (const ch of chars) {
    const cw = ctx.measureText(ch).width;
    const p = at(cursor + cw / 2);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
    cursor += cw + letterSpacing;
  }
  // 路径整体平移时不能把字甩出画布：这里按路径包围盒左上对齐，
  // 调用方用 x=minX / y=minY 的反向偏移把图层放回原位。
  return { ...readCanvas(canvas), offsetX: minX, offsetY: minY };
}
