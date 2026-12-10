/**
 * PS 老拾色器：外圈色相环 + 内接三角（白 / 黑 / 当前色相三个顶点）。
 *
 * 和常见的「等边三角」不一样：这里三个顶点半径各自可调（白点稍靠里、黑点稍靠外），
 * 形成 PS 那种不标准的内接三角。三角内部不是叠两层渐变，而是**逐像素算重心坐标**
 * 再按 HSV(h, S, V) 上色：
 *   V = w + h,  S = h / (w + h)
 * 所以白角 S=0,V=1，黑角 V=0，色相角 S=1,V=1，中间完全连续，没有 gamma 误差。
 *
 * 拖动三角外面（但还在环内）时，投影到最近的一条边 —— 手指滑出去也不会跳色。
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { hexToHsv, hsvToHex, normalizeHex } from "../color-utils";
import "./ColorWheel.css";

interface Props {
  hex: string;
  onChange: (hex: string) => void;
  size?: number;
  /** 三角取等边（三顶点同半径）—— 色域覆盖更均匀，适合习惯标准色轮的机器 */
  even?: boolean;
}

interface Pt {
  x: number;
  y: number;
}

const D2R = Math.PI / 180;

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** 重心坐标：p 相对 (a,b,c) 的权重，三者相加为 1（可能为负 = 在外面）。 */
function barycentric(p: Pt, a: Pt, b: Pt, c: Pt): [number, number, number] {
  const v0 = { x: b.x - a.x, y: b.y - a.y };
  const v1 = { x: c.x - a.x, y: c.y - a.y };
  const v2 = { x: p.x - a.x, y: p.y - a.y };
  const d = v0.x * v1.y - v1.x * v0.y;
  if (Math.abs(d) < 1e-9) return [-1, -1, -1];
  const wb = (v2.x * v1.y - v1.x * v2.y) / d;
  const wc = (v0.x * v2.y - v2.x * v0.y) / d;
  return [1 - wb - wc, wb, wc];
}

/** 点到线段最近点的参数 t（已夹到 0..1）。 */
function nearestOnSegment(p: Pt, a: Pt, b: Pt): { t: number; d: number; pt: Pt } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2)) : 0;
  const pt = { x: a.x + abx * t, y: a.y + aby * t };
  return { t, d: Math.hypot(p.x - pt.x, p.y - pt.y), pt };
}

export default function ColorWheel({ hex, onChange, size = 196, even = false }: Props) {
  const ringRef = useRef<HTMLCanvasElement | null>(null);
  const triRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<"ring" | "tri" | null>(null);
  /** 灰色 / 黑色没有色相，拖动时用上一次的色相接着转 */
  const lastHueRef = useRef(0);

  const norm = normalizeHex(hex) ?? "#000000";
  const hsv = hexToHsv(norm);
  const hue = hsv.s > 0.001 && hsv.v > 0.001 ? hsv.h : lastHueRef.current;
  if (hsv.s > 0.001 && hsv.v > 0.001) lastHueRef.current = hsv.h;
  const sat = hsv.s;
  const val = hsv.v;
  const [hueUi, setHueUi] = useState(hue);

  const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  const px = Math.round(size * dpr);
  const c = size / 2;
  const ringW = Math.max(16, size * 0.088);
  const rOuter = size / 2 - 2;
  const rInner = rOuter - ringW;
  const rHue = rInner * (even ? 0.96 : 0.97);
  const rWhite = rInner * (even ? 0.96 : 0.88);
  const rBlack = rInner * (even ? 0.96 : 0.93);

  const dir = (deg: number, r: number): Pt => ({
    x: c + Math.cos(deg * D2R) * r,
    y: c - Math.sin(deg * D2R) * r,
  });

  /* 屏幕空间的三顶点（跟着色相转）——给选中点、色相钉用 */
  const ph = dir(hue, rHue);
  const pw = dir(hue + 120, rWhite);
  const pb = dir(hue + 240, rBlack);

  /**
   * 基准姿态（hue = 0）的三顶点。
   *
   * 关键优化：三角的「形状」不随色相变，只是整体绕中心转了一下 ——
   * 所以三角只需要按 hue=0 画一次，之后整块 canvas 用 CSS rotate(-hue) 转。
   * 原来每换一度色相就把 392×392 个像素重算一遍重心坐标，拖动时明显发粘。
   */
  const bph = dir(0, rHue);
  const bpw = dir(120, rWhite);
  const bpb = dir(240, rBlack);

  /** 屏幕坐标 → 基准姿态坐标（把 canvas 的 -hue 旋转反着转回去） */
  const toBase = (p: Pt): Pt => {
    const a = hue * D2R;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const dx = p.x - c;
    const dy = p.y - c;
    return { x: c + dx * cos - dy * sin, y: c + dx * sin + dy * cos };
  };

  /* 环只画一次（hue 不改变环） */
  useEffect(() => {
    const cv = ringRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    cv.width = px;
    cv.height = px;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    for (let d = 0; d < 360; d += 1) {
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, rOuter, (-d - 0.5) * D2R, (-d + 1.5) * D2R);
      ctx.closePath();
      ctx.fillStyle = `hsl(${d} 100% 50%)`;
      ctx.fill();
    }
    // 挖掉内圈，只留环带
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(c, c, rInner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }, [size, px, dpr, c, rOuter, rInner]);

  /**
   * 三角上色。
   *
   * 几何按「当前色相」的三顶点算（形状必须跟着环转，顶点颜色也必须是当前色相），
   * 但整块只在**一半分辨率**的离屏画布上逐像素算，再平滑放大贴回来：
   * 三角本来就是连续渐变，放大看不出差别，逐像素循环却少算 4 倍 ——
   * 拖动色相环时手感和原来完全不同（原来是每度数 20 万像素重心坐标）。
   */
  useEffect(() => {
    const cv = triRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    if (cv.width !== px || cv.height !== px) {
      cv.width = px;
      cv.height = px;
    }
    const q = Math.max(72, Math.round(px / 2));
    const off = document.createElement("canvas");
    off.width = q;
    off.height = q;
    const octx = off.getContext("2d");
    if (!octx) return;
    const img = octx.createImageData(q, q);
    const data = img.data;
    const scale = q / size;
    const sub = [0.25, 0.75];
    const covered = (p: Pt): boolean => {
      const [w, k, h] = barycentric(p, pw, pb, ph);
      return w >= -0.001 && k >= -0.001 && h >= -0.001;
    };
    for (let y = 0; y < q; y += 1) {
      for (let x = 0; x < q; x += 1) {
        const p = { x: (x + 0.5) / scale, y: (y + 0.5) / scale };
        const [w, k, h] = barycentric(p, pw, pb, ph);
        // 边缘像素做 4 子采样：不然三角斜边会是硬邦邦的阶梯
        const edge = w < 0.035 || k < 0.035 || h < 0.035;
        let alpha = 255;
        if (edge) {
          let hitCount = 0;
          for (const dy of sub) for (const dx of sub) {
            if (covered({ x: p.x + (dx - 0.5) / scale, y: p.y + (dy - 0.5) / scale })) hitCount += 1;
          }
          alpha = Math.round((hitCount / 4) * 255);
          if (!hitCount) continue;
        } else if (w < -0.002 || k < -0.002 || h < -0.002) {
          continue;
        }
        const ww = Math.max(0, w);
        const kk = Math.max(0, k);
        const hh = Math.max(0, h);
        const sum = ww + kk + hh || 1;
        const v = Math.min(1, (ww + hh) / sum);
        const s = ww + hh > 0 ? Math.min(1, hh / (ww + hh)) : 0;
        const [r, g, b] = hsvToRgb(hue, s, v);
        const o = (y * q + x) * 4;
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = alpha;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, 0, 0, px, px);
    // 三角描边（细、不抢色）
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pw.x, pw.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.lineTo(ph.x, ph.y);
    ctx.closePath();
    ctx.stroke();
  }, [px, dpr, hue, pw.x, pw.y, pb.x, pb.y, ph.x, ph.y]);

  /**
   * 三角取值：**只算三角，永远不碰色相**。
   *
   * 原来三角内部拖到边上（甚至只是手指抖出三角外一点点、落进环带）时，
   * 会重新判成「环」，于是色相开始跟着转 —— 用户看到的就是三角整体旋、
   * 手感像被墙挡住推不过去。所以三角/环一旦按下就锁死，全程只走一条路。
   */
  const triValue = (lx: number, ly: number): { s: number; v: number } => {
    const p = toBase({ x: lx, y: ly });
    let [w, k, h] = barycentric(p, bpw, bpb, bph);
    if (w < 0 || k < 0 || h < 0) {
      // 三角外沿：投影到最近边（xy 空间投影，再取那一点的重心）
      const edges: Array<[Pt, Pt]> = [
        [bpw, bpb],
        [bpb, bph],
        [bph, bpw],
      ];
      let best: { d: number; w: number; k: number; h: number } | null = null;
      for (const [a, b] of edges) {
        const near = nearestOnSegment(p, a, b);
        if (best && near.d >= best.d) continue;
        const t = near.t;
        const cand =
          a === bpw ? [1 - t, t, 0] : a === bpb ? [0, 1 - t, t] : [t, 0, 1 - t];
        best = { d: near.d, w: cand[0], k: cand[1], h: cand[2] };
      }
      if (!best) return { s: sat, v: val };
      w = best.w;
      k = best.k;
      h = best.h;
    }
    const sum = w + k + h || 1;
    const ww = Math.max(0, w) / sum;
    const hh = Math.max(0, h) / sum;
    return {
      s: ww + hh > 0 ? Math.min(1, hh / (ww + hh)) : 0,
      v: Math.min(1, ww + hh),
    };
  };

  /**
   * 按下那一刻判一次，之后全程锁死：
   *   · 环带 → 环；
   *   · 圆内（三角里 + 三角和环之间的那圈空档）→ 三角；
   *   · 圆外（元素的四个角）→ 什么都不做。
   *
   * 最后这条是之前漏的：控件是个正方形，圆外那四个角以前也算「三角」，
   * 在角上随手一点颜色就被甩到三角边缘去了 —— 取色器旁边误点一下颜色就飞。
   */
  const hitZone = (lx: number, ly: number): "ring" | "tri" | null => {
    const r = Math.hypot(lx - c, ly - c);
    if (r <= rInner) return "tri";
    if (r <= rOuter + 1) return "ring";
    return null;
  };

  const applyRing = (lx: number, ly: number) => {
    const dx = lx - c;
    const dy = ly - c;
    const deg = (Math.atan2(-dy, dx) / D2R + 360) % 360;
    lastHueRef.current = deg;
    setHueUi(deg);
    onChange(hsvToHex(deg, sat, val));
  };

  const applyTri = (lx: number, ly: number) => {
    const next = triValue(lx, ly);
    // 颜色没变就别再往上层推一次（拖动时每次 pointermove 都改 state 会抖）
    if (Math.abs(next.s - sat) < 0.0005 && Math.abs(next.v - val) < 0.0005) return;
    onChange(hsvToHex(hue, next.s, next.v));
  };

  const apply = (lx: number, ly: number) => {
    if (dragRef.current === "ring") applyRing(lx, ly);
    else if (dragRef.current === "tri") applyTri(lx, ly);
  };

  const local = (e: RPointerEvent<HTMLDivElement>): Pt => {
    const el = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - el.left, y: e.clientY - el.top };
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const p = local(e);
    const zone = hitZone(p.x, p.y);
    if (!zone) return; // 圆外（控件四角）：不抢这一下，颜色原地不动
    e.preventDefault();
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    // 按下即锁模式：之后无论手指飘到环带还是三角外，都只认这一种
    dragRef.current = zone;
    apply(p.x, p.y);
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.preventDefault();
    const p = local(e);
    apply(p.x, p.y);
  };

  const onUp = () => {
    dragRef.current = null;
  };

  /* 选中点：由 S/V 反推重心位置 */
  const marker = (() => {
    const ww = Math.max(0, 1 - sat) * Math.max(0, 1 - val);
    const hh = val > 0 ? sat * val : 0;
    const kk = Math.max(0, 1 - ww - hh);
    const sum = ww + hh + kk || 1;
    return {
      x: (ww * pw.x + kk * pb.x + hh * ph.x) / sum,
      y: (ww * pw.y + kk * pb.y + hh * ph.y) / sum,
    };
  })();

  return (
    <div
      className="cw-wrap"
      style={{ width: size, height: size }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <canvas ref={ringRef} className="cw-ring" style={{ width: size, height: size }} />
      <canvas
        ref={triRef}
        className="cw-tri"
        style={{ width: size, height: size }}
      />
      <span
        className="cw-knob"
        style={{ left: `${(marker.x / size) * 100}%`, top: `${(marker.y / size) * 100}%` }}
      />
      <span
        className="cw-hue-pin"
        style={{
          left: `${(50 + Math.cos(hueUi * D2R) * ((rInner + ringW / 2) / size) * 100) / 1}%`,
          top: `${(50 - Math.sin(hueUi * D2R) * ((rInner + ringW / 2) / size) * 100) / 1}%`,
        }}
      />
    </div>
  );
}
