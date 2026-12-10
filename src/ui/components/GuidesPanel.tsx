import "./GuidesPanel.css";

interface Props {
  /** 现有参考线（文档坐标，单位 px） */
  guides: { x: number[]; y: number[] };
  /** 当前文档宽高，用来给「超界参考线」上红标 */
  width: number;
  height: number;
  show: boolean;
  locked: boolean;
  snap: boolean;
  onShow: (v: boolean) => void;
  onLock: (v: boolean) => void;
  onSnap: (v: boolean) => void;
  /** 删掉某条（axis 决定是水平还是垂直） */
  onRemove: (axis: "x" | "y", index: number) => void;
  onClear: () => void;
  /** 打开「新建参考线」对话框 */
  onNew: (axis: "x" | "y") => void;
  /** 选中一条 → 画布上闪一下（没有选中态就只做提示） */
  onFocus?: (axis: "x" | "y", pos: number) => void;
}

/**
 * 参考线面板（PS 的「View > Guides」体系可视化版）。
 *
 * 之前只有拖标尺建线、拖线删除，桌面端做精修时很难知道「到底有几条、在哪」。
 * 这个面板把每条线的像素位置列出来，能单独删、能一键清空、能把显示 / 锁定 /
 * 吸附三个开关放在手边 —— 都属于桌面专业流程里天天要点的东西。
 */
export default function GuidesPanel({
  guides,
  width,
  height,
  show,
  locked,
  snap,
  onShow,
  onLock,
  onSnap,
  onRemove,
  onClear,
  onNew,
  onFocus,
}: Props) {
  const rows: { axis: "x" | "y"; index: number; pos: number; out: boolean }[] = [
    ...guides.y.map((pos, index) => ({ axis: "y" as const, index, pos, out: pos > width })),
    ...guides.x.map((pos, index) => ({ axis: "x" as const, index, pos, out: pos > height })),
  ].sort((a, b) => (a.axis === b.axis ? a.pos - b.pos : a.axis < b.axis ? -1 : 1));

  return (
    <div className="gpd-root">
      <div className="gpd-toggles">
        <label className="gpd-sw">
          <input type="checkbox" checked={show} onChange={(e) => onShow(e.target.checked)} />
          显示
        </label>
        <label className="gpd-sw">
          <input type="checkbox" checked={locked} onChange={(e) => onLock(e.target.checked)} />
          锁定
        </label>
        <label className="gpd-sw">
          <input type="checkbox" checked={snap} onChange={(e) => onSnap(e.target.checked)} />
          吸附
        </label>
      </div>

      <div className="gpd-actions">
        <button type="button" onClick={() => onNew("y")}>+ 垂直</button>
        <button type="button" onClick={() => onNew("x")}>+ 水平</button>
        <button type="button" className="ghost" onClick={onClear} disabled={rows.length === 0}>
          全部清除
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="gpd-empty">还没有参考线。从标尺拖出来，或点上面的「+ 垂直 / + 水平」输入位置。</p>
      ) : (
        <ul className="gpd-list">
          {rows.map((r) => (
            <li key={`${r.axis}-${r.index}`}>
              <button
                type="button"
                className="gpd-jump"
                title="在画布上高亮这条线"
                onClick={() => onFocus?.(r.axis, r.pos)}
              >
                <i className={`gpd-axis ${r.axis}`}>{r.axis === "y" ? "V" : "H"}</i>
                <b className={r.out ? "out" : ""}>{Math.round(r.pos)} px</b>
                {r.out ? <span className="gpd-out">超界</span> : null}
              </button>
              <button
                type="button"
                className="gpd-del"
                title="删除这条参考线"
                onClick={() => onRemove(r.axis, r.index)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="gpd-note">
        文档 {width} × {height} · 共 {rows.length} 条；锁定时画布上拖不动也删不掉。
      </p>
    </div>
  );
}
