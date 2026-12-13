/**
 * 形状工具（矩形 / 椭圆 / 直线）。
 *
 * 与画笔、修饰工具同一套范式：拖动过程只在浮层回显，抬笔才把结果落到
 * 图层上，一步可撤销。生成的像素先画在临时画布上，若文档有选区，就用
 * 选区遮罩做一次 destination-in 裁切再整体盖到图层表面 —— 与渐变、
 * 油漆桶处理选区的方式完全一致。
 */
import { mustCtx } from "./surface";
import { smoothLeafPoints, type LeafMode, type LeafPoint } from "../core/leafBrush";
import { DEFAULT_STAR_INNER, DEFAULT_STAR_POINTS, starVertices } from "../core/starShape";

export type ShapeKind =
  | "rect"
  | "roundedRect"
  | "ellipse"
  | "line"
  | "leaf"
  | "star"
  | "polygon"
  | "heart"
  | "triangle"
  | "diamond"
  | "arrow"
  | "cross"
  | "shield"
  | "frame";

export interface ShapeSettings {
  /** 用前景色铺满形状内部 */
  fill: boolean;
  /** 用背景色勾出轮廓 */
  stroke: boolean;
  /** 描边线宽（文档像素） */
  strokeWidth: number;
  /** 描边类型：0=实线 1=虚线 2=点线 */
  strokeType: number;
  /** 描边对齐：0=居中 1=内侧 2=外侧 */
  strokeAlign: number;
  /** 端点：0=平头 1=圆头 2=方头 */
  lineCap: number;
  /** 角点：0=斜接 1=圆角 2=斜角 */
  lineJoin: number;
  /** 虚线长度 / 间隙（文档像素） */
  dashLength: number;
  gapLength: number;
  /** 柳叶笔：实心覆盖 / 空心擦除 / 模糊 */
  leafMode: LeafMode;
  /** 柳叶笔轨迹平滑强度 0..1 */
  leafSmooth: number;
  /** 柳叶笔模糊半径（文档像素） */
  leafBlur: number;
  /** 星形点数（整数 3–20，独立于其它形状设置，默认 5） */
  starPoints: number;
  /** 星形内半径 / 外半径，越小越尖锐 */
  starInner: number;
}

export const DEFAULT_SHAPE: ShapeSettings = {
  fill: true,
  stroke: false,
  strokeWidth: 2,
  strokeType: 0,
  strokeAlign: 0,
  lineCap: 1,
  lineJoin: 1,
  dashLength: 12,
  gapLength: 8,
  leafMode: "solid",
  leafSmooth: 0.5,
  leafBlur: 12,
  starPoints: DEFAULT_STAR_POINTS,
  starInner: DEFAULT_STAR_INNER,
};

export interface ShapePaint {
  kind: ShapeKind;
  a: { x: number; y: number };
  b: { x: number; y: number };
  fill: boolean;
  stroke: boolean;
  strokeWidth: number;
  strokeType?: number;
  strokeAlign?: number;
  lineCap?: number;
  lineJoin?: number;
  dashLength?: number;
  gapLength?: number;
  fillColor: string;
  strokeColor: string;
  /** 柳叶笔：按下后拖出的轨迹；closePath 会自动补上「终点 → 起点」那条弦 */
  points?: readonly LeafPoint[];
  leafMode?: LeafMode;
  leafSmooth?: number;
  leafBlur?: number;
  /** 星形：点数与内外半径比 */
  starPoints?: number;
  starInner?: number;
  /** 圆角矩形：圆角半径（文档像素） */
  cornerRadius?: number;
  /** 多边形：边数 3–24 */
  polygonSides?: number;
}

export interface ShapeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 拖动两端的包围盒（文档坐标）。 */
export function shapeBounds(s: ShapePaint): ShapeBounds {
  return {
    x: Math.min(s.a.x, s.b.x),
    y: Math.min(s.a.y, s.b.y),
    width: Math.abs(s.b.x - s.a.x),
    height: Math.abs(s.b.y - s.a.y),
  };
}

/** 把形状的路径放进上下文；太小画不出东西时返回 false。 */
function pathOf(c: CanvasRenderingContext2D, s: ShapePaint, reset = true): boolean {
  if (reset) c.beginPath();
  if (s.kind === "leaf") {
    const src = s.points ?? [];
    if (src.length < 3) return false;
    const p = smoothLeafPoints(src, s.leafSmooth ?? 0.5);
    c.moveTo(p[0].x, p[0].y);
    // 中间点走二次贝塞尔控制点，落到相邻点中点；轨迹平滑但保留手腕的方向感
    for (let i = 1; i < p.length - 1; i += 1) {
      const cur = p[i];
      const next = p[i + 1];
      c.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) / 2, (cur.y + next.y) / 2);
    }
    const last = p[p.length - 1];
    c.lineTo(last.x, last.y);
    // 柳叶形的关键：自动把终点连回起点，围出闭合区域再填充
    c.closePath();
    return true;
  }
  if (s.kind === "line") {
    c.moveTo(s.a.x, s.a.y);
    c.lineTo(s.b.x, s.b.y);
    return true;
  }
  const b = shapeBounds(s);
  if (b.width < 1 || b.height < 1) return false;
  if (s.kind === "star") {
    const vs = starVertices(s.a, s.b, s.starPoints ?? DEFAULT_STAR_POINTS, s.starInner ?? DEFAULT_STAR_INNER);
    c.moveTo(vs[0].x, vs[0].y);
    for (let i = 1; i < vs.length; i += 1) c.lineTo(vs[i].x, vs[i].y);
    c.closePath();
    return true;
  }
  if (s.kind === "roundedRect" || s.kind === "frame") {
    const r = Math.max(0, Math.min(s.cornerRadius ?? 18, Math.min(b.width, b.height) / 2));
    c.moveTo(b.x + r, b.y);
    c.lineTo(b.x + b.width - r, b.y);
    c.quadraticCurveTo(b.x + b.width, b.y, b.x + b.width, b.y + r);
    c.lineTo(b.x + b.width, b.y + b.height - r);
    c.quadraticCurveTo(b.x + b.width, b.y + b.height, b.x + b.width - r, b.y + b.height);
    c.lineTo(b.x + r, b.y + b.height);
    c.quadraticCurveTo(b.x, b.y + b.height, b.x, b.y + b.height - r);
    c.lineTo(b.x, b.y + r);
    c.quadraticCurveTo(b.x, b.y, b.x + r, b.y);
    c.closePath();
    return true;
  }
  if (s.kind === "polygon") {
    const n = Math.max(3, Math.min(24, Math.round(s.polygonSides ?? 5)));
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const px = cx + Math.cos(a) * (b.width / 2);
      const py = cy + Math.sin(a) * (b.height / 2);
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
    return true;
  }
  if (s.kind === "heart") {
    const cx = b.x + b.width / 2;
    const top = b.y + b.height * 0.28;
    c.moveTo(cx, b.y + b.height * 0.96);
    c.bezierCurveTo(
      b.x - b.width * 0.06, b.y + b.height * 0.62,
      b.x + b.width * 0.06, b.y + b.height * 0.02,
      cx, top,
    );
    c.bezierCurveTo(
      b.x + b.width * 0.94, b.y + b.height * 0.02,
      b.x + b.width * 1.06, b.y + b.height * 0.62,
      cx, b.y + b.height * 0.96,
    );
    c.closePath();
    return true;
  }
  if (s.kind === "triangle") {
    c.moveTo(b.x + b.width / 2, b.y);
    c.lineTo(b.x + b.width, b.y + b.height);
    c.lineTo(b.x, b.y + b.height);
    c.closePath();
    return true;
  }
  if (s.kind === "diamond") {
    c.moveTo(b.x + b.width / 2, b.y);
    c.lineTo(b.x + b.width, b.y + b.height / 2);
    c.lineTo(b.x + b.width / 2, b.y + b.height);
    c.lineTo(b.x, b.y + b.height / 2);
    c.closePath();
    return true;
  }
  if (s.kind === "arrow") {
    // 竖向箭头：杆占中间 30%，箭头占下半 45%，整体永远落在拖出的框里
    const x0 = b.x + b.width * 0.34;
    const x1 = b.x + b.width * 0.66;
    const y0 = b.y + b.height * 0.06;
    const y1 = b.y + b.height * 0.58;
    const y2 = b.y + b.height * 0.94;
    c.moveTo(x0, y0);
    c.lineTo(x1, y0);
    c.lineTo(x1, y1);
    c.lineTo(b.x + b.width * 0.96, y1);
    c.lineTo(b.x + b.width / 2, y2);
    c.lineTo(b.x + b.width * 0.04, y1);
    c.lineTo(x0, y1);
    c.closePath();
    return true;
  }
  if (s.kind === "cross") {
    // 十字：横竖各 34% 宽，比例与 PS 的自定十字近似
    const t = 0.33;
    const l = b.x + b.width * (0.5 - t / 2);
    const r = b.x + b.width * (0.5 + t / 2);
    const tp = b.y + b.height * (0.5 - t / 2);
    const bt = b.y + b.height * (0.5 + t / 2);
    c.moveTo(l, b.y);
    c.lineTo(r, b.y);
    c.lineTo(r, tp);
    c.lineTo(b.x + b.width, tp);
    c.lineTo(b.x + b.width, bt);
    c.lineTo(r, bt);
    c.lineTo(r, b.y + b.height);
    c.lineTo(l, b.y + b.height);
    c.lineTo(l, bt);
    c.lineTo(b.x, bt);
    c.lineTo(b.x, tp);
    c.lineTo(l, tp);
    c.closePath();
    return true;
  }
  if (s.kind === "shield") {
    c.moveTo(b.x + b.width / 2, b.y);
    c.bezierCurveTo(
      b.x + b.width * 0.78,
      b.y + b.height * 0.06,
      b.x + b.width * 0.98,
      b.y + b.height * 0.1,
      b.x + b.width * 0.98,
      b.y + b.height * 0.34,
    );
    c.bezierCurveTo(
      b.x + b.width * 0.98,
      b.y + b.height * 0.66,
      b.x + b.width * 0.74,
      b.y + b.height * 0.88,
      b.x + b.width / 2,
      b.y + b.height,
    );
    c.bezierCurveTo(
      b.x + b.width * 0.26,
      b.y + b.height * 0.88,
      b.x + b.width * 0.02,
      b.y + b.height * 0.66,
      b.x + b.width * 0.02,
      b.y + b.height * 0.34,
    );
    c.bezierCurveTo(
      b.x + b.width * 0.02,
      b.y + b.height * 0.1,
      b.x + b.width * 0.22,
      b.y + b.height * 0.06,
      b.x + b.width / 2,
      b.y,
    );
    c.closePath();
    return true;
  }
  if (s.kind === "ellipse") {
    c.ellipse(
      b.x + b.width / 2,
      b.y + b.height / 2,
      b.width / 2,
      b.height / 2,
      0,
      0,
      Math.PI * 2,
    );
  } else {
    c.rect(b.x, b.y, b.width, b.height);
  }
  return true;
}

/** 按住 Shift 时的约束：矩形 / 椭圆取正方，直线吸附到 45° 方向。 */
export function constrainEnd(s: ShapePaint, shift: boolean): { x: number; y: number } {
  if (!shift) return s.b;
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  if (s.kind === "line") {
    const len = Math.hypot(dx, dy);
    const step = Math.PI / 4;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: s.a.x + Math.cos(ang) * len, y: s.a.y + Math.sin(ang) * len };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: s.a.x + (dx < 0 ? -size : size),
    y: s.a.y + (dy < 0 ? -size : size),
  };
}

/** 把 PS 形状描边选项（实线 / 虚线 / 点线、端点、角点）写进画布状态。 */
function applyStrokeStyle(c: CanvasRenderingContext2D, s: ShapePaint): void {
  const cap = s.lineCap ?? 1;
  c.lineCap = cap === 0 ? "butt" : cap === 2 ? "square" : "round";
  const join = s.lineJoin ?? 1;
  c.lineJoin = join === 0 ? "miter" : join === 2 ? "bevel" : "round";
  const type = s.strokeType ?? 0;
  const width = Math.max(0.1, s.strokeWidth);
  if (type === 1) {
    c.setLineDash([Math.max(1, s.dashLength ?? 12), Math.max(1, s.gapLength ?? 8)]);
  } else if (type === 2) {
    c.setLineDash([Math.min(width * 0.2, 2), Math.max(2, s.gapLength ?? 8)]);
  } else {
    c.setLineDash([]);
  }
}

/** 在目标画布上就地画一个形状；返回是否真的落下了像素。 */
export function drawShape(target: HTMLCanvasElement, s: ShapePaint): boolean {
  // 柳叶笔生来就是填充工具，不受「填充 / 描边」两个复选框影响
  const wantsFill = s.kind === "leaf" || (s.kind !== "line" && s.fill);
  const wantsStroke = s.kind !== "leaf" && s.stroke && s.strokeWidth > 0;
  if (!wantsFill && !wantsStroke) return false;

  const c = mustCtx(target);
  c.save();
  if (!pathOf(c, s)) {
    c.restore();
    return false;
  }
  // 模糊柳叶笔不改颜色而是柔化覆盖区域，预览用蓝色虚线与实心模式区分
  if (s.kind === "leaf" && s.leafMode === "blur") {
    c.fillStyle = "rgba(96, 165, 250, 0.24)";
    c.fill();
    c.strokeStyle = "rgba(96, 165, 250, 0.95)";
    c.lineWidth = 1.5;
    c.setLineDash([6, 4]);
    c.stroke();
    c.restore();
    return true;
  }
  // 空心柳叶笔会把覆盖区域的颜色减掉，预览用红白虚线提示「这里是擦除」
  if (s.kind === "leaf" && s.leafMode === "hollow") {
    c.fillStyle = "rgba(255, 92, 92, 0.30)";
    c.fill();
    c.strokeStyle = "rgba(255, 92, 92, 0.95)";
    c.lineWidth = 1.5;
    c.setLineDash([6, 4]);
    c.stroke();
    c.restore();
    return true;
  }
  if (wantsFill) {
    c.fillStyle = s.fillColor;
    c.fill();
  }
  if (wantsStroke) {
    c.strokeStyle = s.strokeColor;
    const align = s.strokeAlign ?? 0;
    // 内侧 / 外侧：先把描边加宽一倍，再用路径裁掉不要的那一半 —— 与 PS 的
    // 「对齐：内侧 / 居中 / 外侧」语义一致；开放直线只有居中一种画法。
    if (s.kind !== "line" && align !== 0) {
      c.save();
      if (align === 1) {
        pathOf(c, s, false);
        c.clip();
      } else {
        c.beginPath();
        c.rect(0, 0, target.width, target.height);
        pathOf(c, s, false);
        c.clip("evenodd");
      }
      c.lineWidth = s.strokeWidth * 2;
      applyStrokeStyle(c, s);
      pathOf(c, s);
      c.stroke();
      c.restore();
    } else {
      c.lineWidth = s.strokeWidth;
      applyStrokeStyle(c, s);
      c.stroke();
    }
  }
  c.restore();
  return true;
}
