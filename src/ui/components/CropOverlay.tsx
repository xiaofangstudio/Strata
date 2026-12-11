/**
 * 裁剪框覆盖层（PS 式：松手不裁，留框继续调，Enter 才落库）。
 *
 * 为什么用 SVG 而不是画在浮层 canvas 上：
 *   · 浮层 canvas 由一条 rAF 循环驱动，静止时不一定还在跑，
 *     裁剪框是「静止也要一直看得见」的东西，压在 rAF 上会闪没；
 *   · SVG 放进 `.editor-stage` 就自动跟着缩放 / 平移 / 旋转，
 *     坐标直接用文档坐标，不用每处手算 scale；
 *   · 手柄尺寸按 1/scale 折算，屏幕上恒定 9px，缩到 15% 也抓得住。
 */
import { useSyncExternalStore } from "react";
import "./CropOverlay.css";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 裁剪框的小仓库。
 *
 * 拖手柄时每一下都要刷新框，如果走编辑壳的 state，整座 1.6 万行的壳都会重渲染
 * 一次（这个项目一直是为了跟手才把拖动塞进 ref 的）。所以框单独放这里，
 * 只有覆盖层自己订阅、自己重渲染。
 */
let snapshot: Box | null = null;
const subs = new Set<() => void>();

export function setCropOverlayBox(b: Box | null): void {
  if (b && snapshot && b.x === snapshot.x && b.y === snapshot.y && b.w === snapshot.w && b.h === snapshot.h) {
    return;
  }
  if (!b && !snapshot) return;
  snapshot = b ? { ...b } : null;
  for (const fn of subs) fn();
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

function getSnapshot(): Box | null {
  return snapshot;
}

/** 给别处（选项条）读当前裁剪框尺寸用；订阅式，框变了会重渲染 */
export function useCropOverlayBox(): Box | null {
  return useSyncExternalStore(subscribe, getSnapshot);
}

interface Props {
  docW: number;
  docH: number;
  /** 当前视图缩放：手柄 / 线宽按它折算，保证屏幕上恒定 */
  scale: number;
}

/** 八个手柄的锚点比例（左上 → 上 → 右上 → 右 → 右下 → 下 → 左下 → 左） */
const HX = [0, 0.5, 1, 1, 1, 0.5, 0, 0];
const HY = [0, 0, 0, 0.5, 1, 1, 1, 0.5];

export default function CropOverlay({ docW, docH, scale }: Props) {
  const box = useSyncExternalStore(subscribe, getSnapshot);
  if (!box || box.w <= 0 || box.h <= 0) return null;
  const u = 1 / Math.max(scale, 0.01);
  const half = 4.5 * u;
  const x1 = box.x + box.w;
  const y1 = box.y + box.h;

  // 框外压暗：外框顺时针 + 内框逆时针，evenodd 挖洞
  const dim = `M0 0H${docW}V${docH}H0Z M${box.x} ${box.y}H${x1}V${y1}H${box.x}Z`;

  return (
    <svg
      className="crop-overlay"
      viewBox={`0 0 ${docW} ${docH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={dim} fill="rgba(0, 0, 0, 0.5)" fillRule="evenodd" />
      {/* 三分线：PS 靠它对齐构图 */}
      <path
        className="crop-line"
        d={
          `M${box.x + box.w / 3} ${box.y}V${y1} M${box.x + (box.w * 2) / 3} ${box.y}V${y1}` +
          ` M${box.x} ${box.y + box.h / 3}H${x1} M${box.x} ${box.y + (box.h * 2) / 3}H${x1}`
        }
        stroke="rgba(255, 255, 255, 0.45)"
        strokeWidth={u}
        fill="none"
      />
      <rect
        className="crop-line"
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        fill="none"
        stroke="#ffffff"
        strokeWidth={u}
      />
      {HX.map((fx, i) => (
        <rect
          key={i}
          x={box.x + box.w * fx - half}
          y={box.y + box.h * HY[i] - half}
          width={half * 2}
          height={half * 2}
          fill="#ffffff"
          stroke="rgba(0, 0, 0, 0.75)"
          strokeWidth={u}
        />
      ))}
    </svg>
  );
}
