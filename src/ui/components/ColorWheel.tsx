/**
 * PS 老拾色器：外圈色相环 + 内接三角（白 / 黑 / 当前色相三个顶点）。
 *
 * 和常见的「等边三角」不一样：这里三个顶点半径各自可调（白点稍靠里、黑点稍靠外），
 * 形成 PS 那种不标准的内接三角。三角内部不是叠两层渐变，而是**逐像素算重心坐标**
 * 再按 HSV(h, S, V) 上色：
 *   V = w + h,  S = h / (w + h)
 * 所以白角 S=0,V=1，黑角 V=0，色相角 S=1,V=1，中间完全连续，没有 gamma 误差。
 *
 * 几何（顶点位置、点在三角内的 (S,V) 换算）全部在 `colorWheelGeom.ts` 里，
 * 有单测盯着 pointToSV / svToPoint 互为逆运算 —— 拖哪儿颜色就在哪儿。
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { hexToHsv, hsvToHex, normalizeHex } from "../color-utils";
import {
  barycentric,
  hitZone as zoneOf,
  pointToHue,
  pointToSV,
  svToPoint,
  wheelGeom,
  type Pt,
} from "./colorWheelGeom";
import "./ColorWheel.css";

interface Props {
  hex: string;
  onChange: (hex: string) => void;
  size?: number;
  /** 三角取等边（三顶点同半径）—— 色域覆盖更均匀，适合习惯标准色轮的机器 */
  even?: boolean;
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

export default function ColorWheel({ hex, onChange, size = 196, even = false }: Props) {
  const ringRef = useRef<HTMLCanvasElement | null>(null);
  const triRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<"ring" | "tri" | null>(null);

  const norm = normalizeHex(hex) ?? "#000000";
  const hsv = hexToHsv(norm);

  /**
   * 色相由组件自己保管，**不再每帧从 hex 反推**。
   *
   * hex 只有 8 位整数 RGB：颜色越接近白或黑（S→0 或 V→0），色相越没有意义、
   * 舍入误差却越大。同一个"近白"颜色反推出来的 h 能在 0°/350° 之间跳，
   * 三角于是跟着整块旋转 —— 用户看到的就是"拖着拖着环自己转、指针被墙顶住"。
   *
   * 现在只有两条路能改色相：
   *   1) 用户拖色相环（applyRing 直接写）；
   *   2) 外部颜色本身明显带色相（S、V 都够大），且当前没在拖动。
   */
  const hueRef = useRef<number>(hsv.s > 0.001 && hsv.v > 0.001 ? hsv.h : 0);
  if (!dragRef.current && hsv.s > 0.08 && hsv.v > 0.08) {
    // 差 0.5° 以上才采纳，免得舍入抖动来回改
    const diff = Math.abs(((((hsv.h - hueRef.current) % 360) + 540) % 360) - 180);
    if (diff > 0.5) hueRef.current = hsv.h;
  }
  const hue = hueRef.current;
  const sat = hsv.s;
  const val = hsv.v;

  const g = wheelGeom(size, hue, even);
  const [hueUi, setHueUi] = useState(hue);
  useEffect(() => {
    // 环上的钉跟着真实色相走（拖环时即使颜色是纯黑也要动）
    setHueUi(hue);
  }, [hue]);

  const dpr = Math.min(2, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  const px = Math.round(size * dpr);

  /* 环只画一次（色相环本身不随选中的色相变化） */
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
      ctx.moveTo(g.c, g.c);
      ctx.arc(g.c, g.c, g.rOuter, (-d - 0.5) * D2R, (-d + 1.5) * D2R);
      ctx.closePath();
      ctx.fillStyle = `hsl(${d} 100% 50%)`;
      ctx.fill();
    }
    // 挖掉内圈，只留环带
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(g.c, g.c, g.rInner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }, [size, px, dpr, g.c, g.rOuter, g.rInner]);

  /**
   * 三角上色。
   *
   * 逐像素算重心坐标太贵，所以在**一半分辨率**的离屏画布上算一遍再平滑放大：
   * 三角本来就是连续渐变，放大看不出差别，循环量却少 4 倍 ——
   * 拖色相环时手感完全不同。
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
      const [w, k, h] = barycentric(p, g.white, g.black, g.hue);
      return w >= -0.001 && k >= -0.001 && h >= -0.001;
    };
    for (let y = 0; y < q; y += 1) {
      for (let x = 0; x < q; x += 1) {
        const p = { x: (x + 0.5) / scale, y: (y + 0.5) / scale };
        const [w, k, h] = barycentric(p, g.white, g.black, g.hue);
        // 边缘像素做 4 子采样：不然三角斜边会是硬邦邦的阶梯
        const edge = w < 0.035 || k < 0.035 || h < 0.035;
        let alpha = 255;
        if (edge) {
          let hit = 0;
          for (const dy of sub) {
            for (const dx of sub) {
              if (covered({ x: p.x + (dx - 0.5) / scale, y: p.y + (dy - 0.5) / scale })) hit += 1;
            }
          }
          alpha = Math.round((hit / 4) * 255);
          if (!hit) continue;
        } else if (w < -0.002 || k < -0.002 || h < -0.002) {
          continue;
        }
        const ww = Math.max(0, w);
        const kk = Math.max(0, k);
        const hh = Math.max(0, h);
        const sum = ww + kk + hh || 1;
        const v = Math.min(1, (ww + hh) / sum);
        const s = ww + hh > 0 ? Math.min(1, hh / (ww + hh)) : 0;
        const [r, gc, b] = hsvToRgb(hue, s, v);
        const o = (y * q + x) * 4;
        data[o] = r;
        data[o + 1] = gc;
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
    ctx.moveTo(g.white.x, g.white.y);
    ctx.lineTo(g.black.x, g.black.y);
    ctx.lineTo(g.hue.x, g.hue.y);
    ctx.closePath();
    ctx.stroke();
  }, [px, dpr, hue, g]);

  const applyRing = (p: Pt) => {
    const deg = pointToHue(g, p);
    // 拖环 = 用户明确指定色相，直接写进 ref；即使当前是纯黑/纯白也留住
    hueRef.current = deg;
    setHueUi(deg);
    onChange(hsvToHex(deg, sat, val));
  };

  const applyTri = (p: Pt) => {
    const next = pointToSV(g, p);
    // 颜色没变就别再往上层推一次（拖动时每次 pointermove 都改 state 会抖）
    if (Math.abs(next.s - sat) < 0.0005 && Math.abs(next.v - val) < 0.0005) return;
    onChange(hsvToHex(hue, next.s, next.v));
  };

  const apply = (p: Pt) => {
    if (dragRef.current === "ring") applyRing(p);
    else if (dragRef.current === "tri") applyTri(p);
  };

  const local = (e: RPointerEvent<HTMLDivElement>): Pt => {
    const el = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - el.left, y: e.clientY - el.top };
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const p = local(e);
    const zone = zoneOf(g, p);
    if (!zone) return; // 圆外（控件四角）：不抢这一下，颜色原地不动
    e.preventDefault();
    try {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    } catch {
      /* 合成事件 / 触控笔不支持捕获时照样能拖，忽略即可 */
    }
    // 按下即锁模式：之后无论指针飘到环带还是三角外，都只认这一种
    dragRef.current = zone;
    apply(p);
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.preventDefault();
    apply(local(e));
  };

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      /* 同上，没有捕获时忽略 */
    }
  };

  const marker = svToPoint(g, sat, val);

  return (
    <div
      className="cw-wrap"
      style={{ width: size, height: size }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
    >
      <canvas ref={ringRef} className="cw-ring" style={{ width: size, height: size }} />
      <canvas ref={triRef} className="cw-tri" style={{ width: size, height: size }} />
      <span
        className="cw-knob"
        style={{ left: `${(marker.x / size) * 100}%`, top: `${(marker.y / size) * 100}%` }}
      />
      <span
        className="cw-hue-pin"
        style={{
          left: `${50 + Math.cos(hueUi * D2R) * ((g.rInner + g.ringW / 2) / size) * 100}%`,
          top: `${50 - Math.sin(hueUi * D2R) * ((g.rInner + g.ringW / 2) / size) * 100}%`,
        }}
      />
    </div>
  );
}
