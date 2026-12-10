/**
 * 状态栏（立项规划书 §7.2 的保留项）。
 *
 * 底边一条：当前工具、缩放比例、文档尺寸、色彩空间、图层数、内存占用。
 * 数值一律用等宽数字，滚动画布时不会左右抖动。
 */
import { zh } from "../../i18n";
import { useEffect, useState } from "react";
import type { StrataDoc } from "../../core/document";
import type { ToolId } from "../../tools/catalog";
import "./StatusBar.css";

interface Props {
  doc: StrataDoc;
  /** 当前缩放比例，1 表示 100% */
  scale: number;
  tool: ToolId;
  /** 视图旋转角度（度，0–359）；非 0 时状态栏显示并可一键转正 */
  rotation?: number;
  onRotateReset?: () => void;
  /** 点击尺寸 → 改图像大小（打印店那种改像素直接开打） */
  onSizeClick?: () => void;
  /** 右键尺寸 → 改画布大小（不改内容、只扩/裁画布） */
  onCanvasClick?: () => void;
  /** 撤销栈当前占用的字节数（真实快照体积，由 History.bytes 给） */
  historyBytes?: number;
}

export default function StatusBar({ doc, scale, tool, rotation = 0, onRotateReset, onSizeClick, onCanvasClick, historyBytes = 0 }: Props) {
  /*
   * 「内存」以前是拿 宽×高×4×(层数+1) 算的死数 —— 只要不改画布尺寸就永远是
   * 15.8 MB，用户一眼看穿是假的。现在改成真正会动的三个来源：
   *   · 画布：每层的像素缓冲 + 蒙版 + 合成结果 + 选区（都是真实分配）
   *   · 历史：撤销栈里所有快照的像素总量
   *   · JS 堆：WebView 报的 usedJSHeapSize（Chromium 系才有）
   * 定时重采样而不是每帧算 —— 这一行要的是"量级对不对"，不是动画。
   */
  const [mem, setMem] = useState(() => sampleMemory(doc, historyBytes));
  useEffect(() => {
    setMem(sampleMemory(doc, historyBytes));
    const t = window.setInterval(() => setMem(sampleMemory(doc, historyBytes)), 1500);
    return () => window.clearInterval(t);
  }, [doc, historyBytes]);

  return (
    <footer className="statusbar">
      <span className="st-item">
        <span className="st-key">{zh.status.tool}</span>
        <span className="st-val">{zh.tools[tool]}</span>
      </span>

      <span className="st-item">
        <span className="st-key">{zh.status.zoom}</span>
        <span className="st-val">{formatZoom(scale)}</span>
      </span>

      {rotation !== 0 && (
        <span className="st-item">
          <span className="st-key">{zh.status.rotate}</span>
          <button
            type="button"
            className="st-size-edit"
            onClick={onRotateReset}
            title={zh.status.rotateResetHint}
          >
            {formatAngle(rotation)}
          </button>
        </span>
      )}

      <span className="st-item">
        <span className="st-key">{zh.status.size}</span>
        <button
          type="button"
          className="st-size-edit"
          onClick={onSizeClick}
          onContextMenu={(e) => {
            e.preventDefault();
            onCanvasClick?.();
          }}
          title={`${zh.dialog.imageSizeTitle} / ${zh.dialog.canvasSizeTitle}`}
        >
          {doc.width} × {doc.height}
        </button>
      </span>

      <span className="st-item">
        <span className="st-val">{zh.editor.colorMode}</span>
      </span>

      <span className="st-item">
        <span className="st-key">{zh.status.layers}</span>
        <span className="st-val">{doc.layers.length}</span>
      </span>

      {/*
        慢帧读数：只在单帧超过 30ms 时由渲染循环直接写进来。
        走 DOM 而不走 props —— 否则"显示卡不卡"这件事本身就会触发重渲染。
      */}
      <span className="st-perf" id="st-perf" hidden />

      <span className="st-gap" />

      <span className="st-item" title={mem.detail}>
        <span className="st-key">{zh.status.memory}</span>
        <span className="st-val">{formatBytes(mem.total)}</span>
      </span>
    </footer>
  );
}

/** 0.02 → 2%，1 → 100%。小于 10% 时给一位小数，否则取整。 */
function formatAngle(deg: number): string {
  const d = ((Math.round(deg) % 360) + 360) % 360;
  return `${d}°`;
}

function formatZoom(scale: number): string {
  const pct = scale * 100;
  return pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
}

/**
 * 内存占用采样（真实值，会随操作变化）。
 *
 * 三块相加：
 *   canvas —— 每层 surface（含智能滤镜基准副本）+ 蒙版 + 文档选区，按 4 字节/像素
 *   history —— 撤销栈全部快照的像素量（History.bytes）
 *   heap    —— WebView 的 JS 堆（Chromium 专有 API，拿不到就当 0）
 *
 * 只统计"我们真正持有像素"的那部分，所以它跟任务管理器里的进程 RSS 不是一回事：
 * RSS 还包含 WebView 框架、GPU 缓冲、代码段，那些不是文档吃掉的。
 * 真要显示系统级内存得走 Tauri 命令，这里先给一个用户能对照的、会动的数字。
 */
interface MemSample {
  total: number;
  canvas: number;
  history: number;
  heap: number;
  detail: string;
}

function surfaceBytes(c: unknown): number {
  return c instanceof HTMLCanvasElement ? c.width * c.height * 4 : 0;
}

export function sampleMemory(doc: StrataDoc, historyBytes: number): MemSample {
  let canvas = 0;
  for (const raw of doc.layers) {
    // 智能滤镜层多一份基准副本，调整层只有 1×1 占位，都按实际画布量算
    const l = raw as unknown as {
      surface?: HTMLCanvasElement;
      mask?: HTMLCanvasElement | null;
      smartBase?: HTMLCanvasElement;
    };
    canvas += surfaceBytes(l.surface);
    canvas += surfaceBytes(l.mask);
    canvas += surfaceBytes(l.smartBase);
  }
  // 合成结果那张离屏画布
  canvas += doc.width * doc.height * 4;
  canvas += surfaceBytes(doc.selection);

  const perf = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
  const heap = perf?.usedJSHeapSize ?? 0;

  const total = canvas + historyBytes + heap;
  return {
    total,
    canvas,
    history: historyBytes,
    heap,
    detail:
      `${zh.status.memory}：${formatBytes(total)}\n` +
      `画布 ${formatBytes(canvas)} · 历史 ${formatBytes(historyBytes)} · JS 堆 ${formatBytes(heap)}`,
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return mb < 100 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
