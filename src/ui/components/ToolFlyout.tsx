/**
 * 工具二级面板（双击工具弹出）。
 *
 * 2026-12-10 重做：以前「填色 / 渐变 / 形状 / 文字」共用同一个「前景色 + 背景色」
 * 面板，四个工具点开长得一模一样 —— 用户会以为这些按钮是假的。现在面板内容
 * 直接取自顶栏选项条的同一份构造函数 `buildControls(tool, ctx)`：该工具有什么
 * 参数，面板里就是什么参数，一字不差，而且改哪个都立刻生效。
 *
 *  · 画笔 / 橡皮 —— 笔尖预览 + 该工具有的全部参数（大小、硬度、流量、间距…）；
 *  · 其余工具 —— 该工具的主参数 + 「更多」里的次要参数；
 *  · 移动 / 抓手 / 缩放 —— 额外给两个能立刻点动的视图命令。
 */
import { zh } from "../../i18n";
import { usesBrush, type ToolId } from "../../tools/catalog";
import { buildControls, stripNotes, type Ctx } from "./OptionsBar";
import { BrushTipPreview } from "./controls";
import "./OptionsBar.css";
import "./ToolFlyout.css";

interface Props {
  tool: ToolId;
  /** 与顶栏选项条完全同一份参数与回调，因此面板里没有装饰件 */
  ctx: Ctx;
  /** 视图：适应窗口 / 实际像素 */
  onFit: () => void;
  onActual: () => void;
}

export default function ToolFlyout({ tool, ctx, onFit, onActual }: Props) {
  const title = zh.tools[tool];
  const { main, extra } = buildControls(tool, ctx);
  const extraClean = extra ? stripNotes(extra) : extra;
  const hasExtra = Array.isArray(extraClean) ? extraClean.length > 0 : Boolean(extraClean);
  const brushy = usesBrush(tool);

  return (
    <>
      <header className="fly-head">
        <span className="fly-title">{title}</span>
        <span className="fly-sub">{brushy ? zh.tools.flyoutBrush : zh.tools.flyoutQuick}</span>
      </header>

      {brushy && (
        <div className="fly-tip">
          <BrushTipPreview brush={ctx.brush} isEraser={tool === "eraser"} size={64} />
          <div className="fly-tip-meta">
            <span className="fly-tip-size">{ctx.brush.size} px</span>
            <span className="fly-hint">
              {tool === "eraser" ? zh.options.eraserHint : zh.options.brushHint}
            </span>
          </div>
        </div>
      )}

      {main.length > 0 ? (
        <div className="fly-fields">{main}</div>
      ) : (
        <p className="fly-note">{zh.tools.flyoutHint}</p>
      )}

      {hasExtra ? (
        <details className="fly-more" open>
          <summary>{zh.options.more}</summary>
          <div className="fly-fields is-sub">{extraClean}</div>
        </details>
      ) : null}

      {(tool === "move" || tool === "hand" || tool === "zoom") && (
        <div className="fly-view">
          <button type="button" className="fly-btn is-wide" onClick={onFit}>
            {zh.tools.flyoutViewFit}
          </button>
          <button type="button" className="fly-btn is-wide" onClick={onActual}>
            {zh.tools.flyoutView100}
          </button>
        </div>
      )}
    </>
  );
}
