/**
 * 信息面板（PS 的「信息」面板）。
 *
 * 只在需要时读：面板自己按 200ms 轮询宿主给的回调，不把鼠标移动灌进 React 状态。
 * 显示的东西都是修图时真正要看的：文档尺寸、缩放 / 旋转、光标坐标、
 * 光标下颜色（HEX + RGB + HSV）、当前图层、选区范围。
 */
import { useEffect, useState } from "react";
import "./InfoPanel.css";

export interface InfoSnapshot {
  w: number;
  h: number;
  zoom: number;
  rotation: number;
  /** 光标在文档里的坐标（不在画布上时为 null） */
  x: number | null;
  y: number | null;
  hex: string | null;
  layer: string;
  hasSelection: boolean;
  selW: number;
  selH: number;
}

export const EMPTY_INFO: InfoSnapshot = {
  w: 0,
  h: 0,
  zoom: 1,
  rotation: 0,
  x: null,
  y: null,
  hex: null,
  layer: "—",
  hasSelection: false,
  selW: 0,
  selH: 0,
};

export function hexToHsvText(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "—";
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return `${Math.round(h)}° ${Math.round(s * 100)}% ${Math.round(max * 100)}%`;
}

export default function InfoPanel({ read }: { read: () => InfoSnapshot }) {
  const [info, setInfo] = useState<InfoSnapshot>(EMPTY_INFO);

  useEffect(() => {
    const id = window.setInterval(() => {
      try {
        setInfo(read());
      } catch {
        /* 文档切换的瞬间读不到就算了，下一拍会回来 */
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [read]);

  const x = info.x == null ? "—" : `${Math.round(info.x)}, ${Math.round(info.y ?? 0)}`;
  const zoom = `${Math.round(info.zoom * 100)}%`;
  const rot = `${Math.round(info.rotation)}°`;

  return (
    <div className="dock-panel inf-panel" aria-label="信息">
      <div className="dock-head">
        信息
        <span className="dock-head-count">{zoom}</span>
      </div>
      <div className="dock-scroll inf-body">
        <div className="inf-sec">
          <Row k="文档" v={`${info.w} × ${info.h}`} />
          <Row k="缩放" v={zoom} />
          <Row k="旋转" v={rot} />
          <Row k="图层" v={info.layer} />
        </div>

        <div className="inf-sec">
          <Row k="坐标" v={x} mono />
          <Row
            k="选区"
            v={info.hasSelection ? `${Math.round(info.selW)} × ${Math.round(info.selH)}` : "无"}
            mono
          />
        </div>

        <div className="inf-color">
          <span className="inf-swatch" style={{ background: info.hex ?? "transparent" }} />
          <div className="inf-color-txt">
            <b>{info.hex ? info.hex.toUpperCase() : "—"}</b>
            <small>{info.hex ? hexToHsvText(info.hex) : "把光标移到画布上看颜色"}</small>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="inf-row">
      <span>{k}</span>
      <b className={mono ? "is-mono" : ""}>{v}</b>
    </div>
  );
}
