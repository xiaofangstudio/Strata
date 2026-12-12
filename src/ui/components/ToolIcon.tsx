/**
 * 工具图标。
 *
 * 全部是 24×24 线性图标，线宽、端点、圆角统一，只用 currentColor 上色 ——
 * 这样选中态只需要改文字色，不必维护两套图形。
 * 不引第三方图标库：图标数量少、形状简单，自己画反而更整齐。
 */
import type { ReactNode } from "react";
import type { ToolId } from "../../tools/catalog";

/** 工具图标之外，界面里偶尔还需要几个通用图标（如「设置」）。 */
export type IconId = ToolId | "gear";

interface Props {
  id: IconId;
  size?: number;
}

/** 统一的外层属性，避免每个图标各写一遍。 */
const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const PATHS: Record<IconId, ReactNode> = {
  // 标尺：斜置的尺身 + 刻度
  ruler: (
    <g {...stroke}>
      <rect x="2.6" y="8.2" width="18.8" height="7.6" rx="1.4" transform="rotate(-38 12 12)" />
      <path d="M7.6 9.6v2.6M10.6 7.9v2.6M13.6 6.2v2.6M16.6 4.5v2.6" />
    </g>
  ),
  // 计数：编号圆点 + 落点
  count: (
    <g {...stroke}>
      <circle cx="8.4" cy="8.6" r="3.4" />
      <circle cx="16.2" cy="15.8" r="3.4" />
      <path d="M6.9 8.6h3M15 15.4v3.2M13.9 17h2.2" />
    </g>
  ),
  // 四向箭头
  move: (
    <g {...stroke}>
      <path d="M12 3v18M3 12h18" />
      <path d="M12 3 9.5 5.8M12 3l2.5 2.8M12 21l-2.5-2.8M12 21l2.5-2.8" />
      <path d="M3 12l2.8-2.5M3 12l2.8 2.5M21 12l-2.8-2.5M21 12l-2.8 2.5" />
    </g>
  ),
  // 矩形选框
  marquee: (
    <g {...stroke} strokeDasharray="3.4 2.6">
      <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
    </g>
  ),
  // 椭圆选框
  ellipse: (
    <g {...stroke} strokeDasharray="3.4 2.6">
      <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />
    </g>
  ),
  // 套索
  lasso: (
    <g {...stroke}>
      <path d="M12 4.6c-4.6 0-8.3 2.6-8.3 5.9s3.7 5.9 8.3 5.9 8.3-2.6 8.3-5.9S16.6 4.6 12 4.6Z" />
      <path d="M9 16.3c-1 1-1.4 2.3-1 3.4" />
      <path d="M8 19.7c.6.9 2 .9 2.7.2" />
    </g>
  ),
  // 多边形套索：折线闭合 + 顶点圆点
  polyLasso: (
    <g {...stroke} strokeDasharray="3 2.4">
      <path d="M4.5 8 15 4.5l4.5 8.5-6.5 7-8.5-4.5Z" />
    </g>
  ),
  // 单行选框：横贯全宽的一根虚线选区，上下两个小箭头示意可拖
  singleRow: (
    <g {...stroke} strokeDasharray="3 2.4">
      <path d="M3.5 12h17" />
    </g>
  ),
  // 单列选框：纵贯全高
  singleColumn: (
    <g {...stroke} strokeDasharray="3 2.4">
      <path d="M12 3.5v17" />
    </g>
  ),
  // 魔棒
  wand: (
    <g {...stroke}>
      <path d="M5 19.4 15.2 9.2" />
      <path d="M14.6 8.6l1.9-1.9a1.5 1.5 0 0 0-2.1-2.1l-1.9 1.9" />
      <path d="M18.6 3.6v3.2M17 5.2h3.2M19.4 13.6v2.6M18.1 14.9h2.6" />
    </g>
  ),
  quickSelect: (
    <g {...stroke}>
      <path d="M5 19.4 15.2 9.2" />
      <path d="M14.6 8.6l1.9-1.9a1.5 1.5 0 0 0-2.1-2.1l-1.9 1.9" />
      <path d="M17.2 3.4v2.4M16 4.6h2.4" />
    </g>
  ),
  objectSelect: (
    <g {...stroke}>
      <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="4" strokeDasharray="3 2.2" />
      <circle cx="12" cy="12" r="2.6" />
    </g>
  ),
  magneticLasso: (
    <g {...stroke}>
      <path d="M5.2 16.8c-1.6-1.4-2.2-4.6.2-6.7 2.7-2.3 6.6-2 9.1-.4 2.4 1.5 4.9 4 3.4 6.7-1.4 2.6-4.9 2.2-6.6.7" />
      <circle cx="5.2" cy="16.8" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="11.3" cy="17.1" r="1.2" fill="currentColor" stroke="none" />
    </g>
  ),
  pathSelect: (
    <g {...stroke}>
      <path d="M4.4 17.6 10 6.8l6.4 7.2 3.2-4" strokeDasharray="2.6 2" />
      <circle cx="4.4" cy="17.6" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="10" cy="6.8" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="16.4" cy="14" r="1.7" fill="currentColor" stroke="none" />
    </g>
  ),
  directSelect: (
    <g {...stroke}>
      <path d="M4.4 17.6 10 6.8l6.4 7.2 3.2-4" strokeDasharray="2.6 2" />
      <circle cx="10" cy="6.8" r="1.7" />
      <path d="M16.4 11.6v3.2M14.8 13.2h3.2" />
    </g>
  ),
  freePen: (
    <g {...stroke}>
      <path d="M4.4 19.4c3.8-1 5-3.2 6.6-7.2 1.3-3.2 4.4-3.6 6.6-1.4" />
      <path d="m17.6 10.8 2.4-2.4" />
      <circle cx="4.4" cy="19.4" r="1.2" fill="currentColor" stroke="none" />
    </g>
  ),
  curvaturePen: (
    <g {...stroke}>
      <path d="M4.4 18.4c1-6.6 4.2-10 8-9.8 3 .2 3.6 2.8 2 4.2-1.4 1.2-3.4.4-3.2-1.4" />
      <circle cx="4.4" cy="18.4" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="17.6" cy="13" r="1.6" fill="currentColor" stroke="none" />
    </g>
  ),
  typeMask: (
    <g {...stroke}>
      <path d="M5.2 5.6h13.6M12 5.6v12.8M9.3 18.4h5.4" />
      <path d="M3.6 3.6h16.8v16.8H3.6z" strokeDasharray="3 2.4" />
    </g>
  ),
  slice: (
    <g {...stroke}>
      <path d="M4 8.4h16M4 15.6h16M8.4 4v16M15.6 4v16" strokeDasharray="3 2.2" />
    </g>
  ),
  sliceSelect: (
    <g {...stroke}>
      <path d="M4 8.4h16M4 15.6h16M8.4 4v16M15.6 4v16" strokeDasharray="3 2.2" />
      <path d="m14.8 14.8 3.8 1.4-1.6 1.2-1 1.8-1.2-4.4Z" fill="currentColor" stroke="none" />
    </g>
  ),
  colorSampler: (
    <g {...stroke}>
      <path d="M4.4 19.6 15 9l2 2L6.4 21.2H4.4Z" />
      <circle cx="17.4" cy="6.6" r="2.6" />
      <path d="M19 8.2 20.6 9.8" />
    </g>
  ),
  note: (
    <g {...stroke}>
      <path d="M4.4 4.4h15.2v11l-4.2 4.2H4.4Z" />
      <path d="M15.4 19.6v-4.2h4.2M7.4 8.4h9M7.4 11.8h6" />
    </g>
  ),
  roundedRect: (
    <g {...stroke}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="4.2" />
    </g>
  ),
  polygon: (
    <g {...stroke}>
      <path d="M12 3.4 20.2 9l-3.1 9.6H6.9L3.8 9Z" />
    </g>
  ),
  customShape: (
    <g {...stroke}>
      <path d="M12 3.4c2.4 2.4 4.6 3.2 8 3-.4 3.4.4 5.6 2 7.6-2.6 2-3.4 4.2-3 7.6-3.4-.2-5.6.6-7 3-1.4-2.4-3.6-3.2-7-3 .4-3.4-.4-5.6-2-7.6 1.6-2 2.4-4.2 2-7.6 3.4.2 5.6-.6 7-3Z" transform="translate(0 -1)" />
    </g>
  ),
  artboard: (
    <g {...stroke}>
      <rect x="6.4" y="6.4" width="11.2" height="11.2" rx="1" />
      <path d="M3 3h3.4M3 3v3.4M21 21h-3.4M21 21v-3.4" />
    </g>
  ),
  frame: (
    <g {...stroke}>
      <path d="M7 3.5v17M17 3.5v17M3.5 7h17M3.5 17h17" />
    </g>
  ),
  rotateView: (
    <g {...stroke}>
      <path d="M4.2 12a7.8 7.8 0 1 1 2.6 5.8" />
      <path d="M3.4 4.8v3.2h3.2" />
      <path d="M12 8.4v7.2M9.4 13.2 12 15.8l2.6-2.6" />
    </g>
  ),
  spotHeal: (
    <g {...stroke}>
      <circle cx="12" cy="12" r="7.4" />
      <path d="M12 4.6v3.2M12 16.2v3.2M4.6 12h3.2M16.2 12h3.2" />
      <circle cx="12" cy="12" r="2.4" />
    </g>
  ),
  patch: (
    <g {...stroke}>
      <path d="M5 8.4h14v9.2H5z" />
      <path d="M8 8.4V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2.4" />
      <path d="M9.4 12.6h5.2" />
    </g>
  ),
  contentMove: (
    <g {...stroke}>
      <rect x="4" y="4" width="8.4" height="8.4" rx="1" />
      <path d="M9.4 14.4v4.2h9.2v-9.2h-4.2" strokeDasharray="2.6 2" />
      <path d="M16 6.4v4M14 8.4h4" />
    </g>
  ),
  redEye: (
    <g {...stroke}>
      <path d="M2.8 12s3.4-5.2 9.2-5.2S21.2 12 21.2 12s-3.4 5.2-9.2 5.2S2.8 12 2.8 12Z" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
    </g>
  ),
  colorReplace: (
    <g {...stroke}>
      <path d="M4 19.2 15.4 7.8l2.8 2.8L6.8 22H4Z" />
      <path d="M16.4 3.4c1.2 1.2 2.4 2.6 2.4 4a2.4 2.4 0 0 1-4.8 0c0-1.4 1.2-2.8 2.4-4Z" />
    </g>
  ),
  patternStamp: (
    <g {...stroke}>
      <rect x="9.4" y="3.4" width="5.2" height="4.6" rx="1.1" />
      <path d="M7.2 8h9.6l2.4 4.4a1 1 0 0 1-.9 1.5H5.7a1 1 0 0 1-.9-1.5L7.2 8Z" />
      <path d="M5 17.6h14" strokeDasharray="2.4 2" />
    </g>
  ),
  artHistory: (
    <g {...stroke}>
      <path d="M4 17.5c1.6-.3 2.6-1.1 3.2-2.6l5.6-10" />
      <path d="M4.2 7.2a8 8 0 1 1-.6 5.4M3.4 4.6v2.9h2.9" />
      <path d="M17.6 15.2v2.4M16.4 16.4h2.4" />
    </g>
  ),
  backgroundEraser: (
    <g {...stroke}>
      <path d="M4.2 14.9l5.2-5.2a1.5 1.5 0 0 1 2.1 0l3.5 3.5a1.5 1.5 0 0 1 0 2.1l-3.7 3.7H7.9l-3.7-3.7a1.5 1.5 0 0 1 0-2.1Z" />
      <path d="M8.1 18.7h9.9" />
      <circle cx="17.8" cy="5.4" r="2" strokeDasharray="2 1.6" />
    </g>
  ),
  // 裁剪
  crop: (
    <g {...stroke}>
      <path d="M7 3.5v13.5h13.5" />
      <path d="M3.5 7H17v13.5" />
    </g>
  ),
  // 取色器（吸管）：细长的滴管 —— 顶端圆胶囊、中段细管、末端一个短尖嘴。
  // 在竖直坐标系里画好再整体斜置 45°，胶囊与管身天然对齐，不会浮空错位。
  // 关键特征是「窄」：最宽处只有胶囊那 5 个单位，与旁边宽扁的画笔轮廓截然不同。
  eyedropper: (
    <g {...stroke} transform="rotate(45 12 12)">
      <rect x="9.5" y="3.4" width="5" height="4.9" rx="2.5" />
      <path d="M10.7 8.3v6.1M13.3 8.3v6.1" />
      <path d="M10.7 14.4 12 20.4 13.3 14.4" />
    </g>
  ),
  // 画笔：宽扁的排笔 —— 细笔杆、宽金属箍、扇形张开的笔毫，收成平齐的软边。
  // 最宽处有 6.4 个单位、是吸管的一倍多，还带一道分毫线，
  // 轮廓上就与「细长带囊」的吸管分得很开，不会再被当成取色器。
  brush: (
    <g {...stroke} transform="rotate(45 12 12)">
      <rect x="10.9" y="2.2" width="2.2" height="5.4" rx="0.6" />
      <rect x="8.8" y="7.6" width="6.4" height="2.6" rx="0.6" />
      <path d="M8.8 10.2h6.4l-1 8.6a1.6 1.6 0 0 1-1.6 1.3h-1.2a1.6 1.6 0 0 1-1.6-1.3Z" />
      <path d="M12 10.2v9.9" />
    </g>
  ),
  // 混合器画笔：笔刷 + 两滴正在混合的颜料
  mixerBrush: (
    <g {...stroke}>
      <path d="M4 19.2 15.4 7.8l2.8 2.8L6.8 22H4Z" />
      <circle cx="18.4" cy="6.2" r="2.4" />
      <circle cx="15.1" cy="4.4" r="1.5" />
    </g>
  ),
  // 涂抹：指尖 + 三道推开的色痕，和排笔 / 橡皮一眼分得开
  smudge: (
    <g {...stroke}>
      <path d="M5.8 12.4c0-2.6 2.1-4.7 4.7-4.7s4.7 2.1 4.7 4.7c0 3.6-2.4 6.6-4.7 6.6s-4.7-3-4.7-6.6Z" />
      <path d="M16.6 7.2c1.6.6 2.7 2 2.9 3.7M17.2 13c1.3.8 2.1 2 2.3 3.4" />
    </g>
  ),
  // 调整画笔：笔尖 + 半黑半白的蒙版圆点（白 = 添加调整，黑 = 减去）
  adjustmentBrush: (
    <g {...stroke}>
      <path d="M4.6 19.4 15.8 8.2l2.6 2.6L7.2 22a1.6 1.6 0 0 1-2.6-2.6Z" />
      <circle cx="17.4" cy="6.4" r="3.6" />
      <path d="M17.4 2.8a3.6 3.6 0 0 1 0 7.2" fill="currentColor" stroke="none" />
    </g>
  ),
  // 橡皮
  eraser: (
    <g {...stroke}>
      <path d="M4.7 15.6l6-6a1.7 1.7 0 0 1 2.4 0l4 4a1.7 1.7 0 0 1 0 2.4l-4.2 4.2H9.1l-4.4-4.4a1.7 1.7 0 0 1 0-2.2Z" />
      <path d="M8.5 20.2h11.3" />
    </g>
  ),
  // 魔术橡皮：橡皮 + 魔棒闪光
  magicEraser: (
    <g {...stroke}>
      <path d="M4.2 14.9l5.2-5.2a1.5 1.5 0 0 1 2.1 0l3.5 3.5a1.5 1.5 0 0 1 0 2.1l-3.7 3.7H7.9l-3.7-3.7a1.5 1.5 0 0 1 0-2.1Z" />
      <path d="M8.1 18.7h9.9" />
      <path d="M16.6 3.4v3M15.1 4.9h3M20 9.2v2.4M18.8 10.4h2.4" />
    </g>
  ),
  // 铅笔：斜置的削尖铅笔
  pencil: (
    <g {...stroke} transform="rotate(45 12 12)">
      <path d="M10.6 3.4h2.8v3.4h-2.8z" />
      <path d="M10.6 6.8h2.8v9.6l-1.4 4-1.4-4Z" />
      <path d="M10.6 13h2.8" />
    </g>
  ),
  // 油漆桶
  bucket: (
    <g {...stroke}>
      <path d="M5.2 12.4 11.6 6l6.1 6.1-6.4 6.4a1.6 1.6 0 0 1-2.2 0l-3.9-3.9a1.6 1.6 0 0 1 0-2.2Z" />
      <path d="M9.2 4.4 7.1 6.5" />
      <path d="M19.6 15.2c0 1.1-.9 2-2 2s-2-.9-2-2 2-3.6 2-3.6 2 2.5 2 3.6Z" />
    </g>
  ),
  // 渐变
  gradient: (
    <g {...stroke}>
      <rect x="3.5" y="6.5" width="17" height="11" rx="1.5" />
      <path d="M7 9.5h2.6v5H7z" opacity="0.28" fill="currentColor" stroke="none" />
      <path d="M11 9.5h2.6v5H11z" opacity="0.55" fill="currentColor" stroke="none" />
      <path d="M15 9.5h2.6v5H15z" opacity="0.85" fill="currentColor" stroke="none" />
    </g>
  ),
  // 仿制图章：印章
  clone: (
    <g {...stroke}>
      <rect x="9.4" y="3.4" width="5.2" height="4.6" rx="1.1" />
      <path d="M7.2 8h9.6l2.4 4.4a1 1 0 0 1-.9 1.5H5.7a1 1 0 0 1-.9-1.5L7.2 8Z" />
      <path d="M5 17.6h14" />
    </g>
  ),
  // 修复画笔：创可贴
  heal: (
    <g {...stroke} transform="rotate(-45 12 12)">
      <rect x="3.2" y="8.5" width="17.6" height="7" rx="3.5" />
      <circle cx="12" cy="12" r="1.9" />
    </g>
  ),
  // 历史记录画笔：画笔 + 回转箭头（从历史取回像素）
  historyBrush: (
    <g {...stroke}>
      <path d="M4 17.5c1.6-.3 2.6-1.1 3.2-2.6l5.6-10" />
      <path d="M10.4 3.6a1.7 1.7 0 0 1 2.6.6l.7 1.4a1.7 1.7 0 0 1-.7 2.2L10.3 9" />
      <path d="M4.2 7.2a8 8 0 1 1-.6 5.4" />
      <path d="M3.4 4.6v2.9h2.9" />
    </g>
  ),
  // 模糊：水滴
  blur: (
    <g {...stroke}>
      <path d="M12 3.4c3.3 4 5.4 6.9 5.4 9.4a5.4 5.4 0 0 1-10.8 0c0-2.5 2.1-5.4 5.4-9.4Z" />
      <path d="M9.3 13.1a2.8 2.8 0 0 0 2.7 3.2" />
    </g>
  ),
  // 锐化：尖峰
  sharpen: (
    <g {...stroke}>
      <path d="M12 4.4 20.6 19.4H3.4L12 4.4Z" />
      <path d="M12 11.2v4.4" />
    </g>
  ),
  // 减淡：涂棒
  dodge: (
    <g {...stroke}>
      <circle cx="9.6" cy="9.6" r="5" />
      <path d="M13.3 13.3 20.4 20.4" />
    </g>
  ),
  // 加深：火苗
  burn: (
    <g {...stroke}>
      <path d="M12 3.6c.5 2.8 4.5 4.6 4.5 8.3a4.5 4.5 0 0 1-9 0c0-1.7.9-3.1 2.1-4.4.2 1 .6 1.8 1.4 2.3.3-2.3.7-4.2 1-6.2Z" />
    </g>
  ),
  // 海绵
  sponge: (
    <g {...stroke}>
      <path d="M4.6 9.4a2.4 2.4 0 0 1 2.4-2.4h10a2.4 2.4 0 0 1 2.4 2.4v3.4a4.4 4.4 0 0 1-4.4 4.4H9a4.4 4.4 0 0 1-4.4-4.4V9.4Z" />
      <circle cx="9.4" cy="12" r="1.1" />
      <circle cx="13.4" cy="10.8" r="0.85" />
      <circle cx="12.2" cy="14.6" r="0.85" />
    </g>
  ),

  // 矩形（形状工具）
  shapeRect: (
    <g {...stroke}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
    </g>
  ),
  // 椭圆（形状工具）
  shapeEllipse: (
    <g {...stroke}>
      <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />
    </g>
  ),
  // 直线（形状工具）
  shapeLine: (
    <g {...stroke}>
      <path d="M4.2 19.8 19.8 4.2" />
      <circle cx="4.2" cy="19.8" r="1.5" />
      <circle cx="19.8" cy="4.2" r="1.5" />
    </g>
  ),
  // 星形：五角轮廓，独立于多边形边数设置
  shapeStar: (
    <g {...stroke}>
      <path d="M12 3.2l2.6 5.7 6.2.7-4.7 4.1 1.4 6.1L12 16.9 6.5 19.8l1.4-6.1-4.7-4.1 6.2-.7L12 3.2Z" />
    </g>
  ),
  // 柳叶笔：两道弧围成的叶片 + 中脉，尾端收尖
  leafPen: (
    <g {...stroke}>
      <path d="M4.5 19.5C5.5 9 11 4 19.5 4.5c0 8.5-5 14-15 15Z" />
      <path d="M4.5 19.5 19.5 4.5" />
    </g>
  ),

  // 钢笔：折线路径 + 三个锚点，收尾带一支笔尖
  pen: (
    <g {...stroke}>
      <path d="M3.8 17.6 9.4 6.8l6.4 7.2 4.4-5.4" />
      <circle cx="3.8" cy="17.6" r="1.8" />
      <circle cx="9.4" cy="6.8" r="1.8" />
      <circle cx="15.8" cy="14" r="1.8" />
      <path d="m18.2 8.6 2.6-2.6 1 1-2.6 2.6-1.6.4.6-1.4Z" />
    </g>
  ),

  // 文字：带衬线的「T」，横杠两端与竖笔末端都收一个小横，一眼区别于直线工具
  text: (
    <g {...stroke}>
      <path d="M5.2 5.6h13.6" />
      <path d="M5.2 5.6v2.2M18.8 5.6v2.2" />
      <path d="M12 5.6v12.8" />
      <path d="M9.3 18.4h5.4" />
    </g>
  ),

  // 抓手
  hand: (
    <g {...stroke}>
      <path d="M8.2 12.4V6.6a1.5 1.5 0 0 1 3 0v4.3" />
      <path d="M11.2 10.9V5.4a1.5 1.5 0 0 1 3 0v5.5" />
      <path d="M14.2 11V7.4a1.5 1.5 0 0 1 3 0V15c0 3.4-2.4 6.1-5.7 6.1h-.7c-2.1 0-3.8-1-4.9-2.7l-2.3-3.6a1.6 1.6 0 0 1 2.5-1.9l1 1.2" />
    </g>
  ),
  // 缩放
  zoom: (
    <g {...stroke}>
      <circle cx="11" cy="11" r="6.8" />
      <path d="M20.4 20.4 16 16" />
      <path d="M8.3 11h5.4M11 8.3v5.4" />
    </g>
  ),

  // 齿轮（偏好设置）
  gear: (
    <g {...stroke}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.6v2.2M12 19.2v2.2M21.4 12h-2.2M4.8 12H2.6M18.6 5.4l-1.6 1.6M7 17l-1.6 1.6M18.6 18.6 17 17M7 7 5.4 5.4" />
      <circle cx="12" cy="12" r="7.4" />
    </g>
  ),
};

export default function ToolIcon({ id, size = 20 }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[id]}
    </svg>
  );
}
