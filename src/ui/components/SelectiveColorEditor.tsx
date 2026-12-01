/**
 * 「可选颜色」专用编辑器，按 PS 截图还原：颜色下拉切换九个色域，
 * 每次只显示当前色域的青 / 洋红 / 黄 / 黑四滑块，方法下拉「相对 / 绝对」。
 * 参数键与内核 applySelectiveColor 完全一致（redsC / mode…），
 * 不做任何转译，所见即所得。
 */
import { zh } from "../../i18n";
import type { AdjustState } from "../../core/layer";
import RangeInput from "./RangeInput";
import "./SelectiveColorEditor.css";

const FAMILIES = [
  { key: "reds", label: "红色" },
  { key: "yellows", label: "黄色" },
  { key: "greens", label: "绿色" },
  { key: "cyans", label: "青色" },
  { key: "blues", label: "蓝色" },
  { key: "magentas", label: "洋红" },
  { key: "whites", label: "白色" },
  { key: "neutrals", label: "中性色" },
  { key: "blacks", label: "黑色" },
] as const;

const INKS = [
  { key: "C", label: "青色" },
  { key: "M", label: "洋红" },
  { key: "Y", label: "黄色" },
  { key: "K", label: "黑色" },
] as const;

export default function SelectiveColorEditor({
  st,
  setParam,
  commit,
}: {
  st: AdjustState;
  setParam: (id: string, value: number) => void;
  commit: () => void;
}) {
  const p = st.params;
  const color = Math.max(0, Math.min(8, Math.round(p.color ?? 0)));
  const method = (p.mode ?? 0) > 0.5 ? 1 : 0;
  const fam = FAMILIES[color];

  return (
    <div className="sc-editor">
      <div className="sc-row">
        <label className="sc-label">{zh.dialog.scColor}</label>
        <select
          className="sc-select"
          value={color}
          onChange={(e) => {
            setParam("color", Number(e.target.value));
            commit();
          }}
        >
          {FAMILIES.map((f, i) => (
            <option key={f.key} value={i}>{f.label}</option>
          ))}
        </select>
      </div>
      <div className="sc-row">
        <label className="sc-label">{zh.dialog.scMethod}</label>
        <select
          className="sc-select"
          value={method}
          onChange={(e) => {
            setParam("mode", Number(e.target.value));
            commit();
          }}
        >
          <option value={0}>{zh.dialog.scRelative}</option>
          <option value={1}>{zh.dialog.scAbsolute}</option>
        </select>
      </div>
      <div className="sc-inks">
        {INKS.map((ink) => {
          const key = `${fam.key}${ink.key}`;
          const v = typeof p[key] === "number" ? (p[key] as number) : 0;
          return (
            <div className="sc-row" key={key}>
              <label className="sc-label">{ink.label}</label>
              <RangeInput
                className="sc-range"
                min={-100}
                max={100}
                step={1}
                value={v}
                aria-label={ink.label}
                onChange={(nv) => setParam(key, nv)}
                onDragEnd={commit}
              />
              <span className="sc-val">{v.toFixed(0)}%</span>
            </div>
          );
        })}
      </div>
      <p className="sc-note">{zh.dialog.scHint}</p>
    </div>
  );
}
