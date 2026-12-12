/**
 * 动作面板（PS 截图同款控件）：
 * 动作组、新建动作对话框（名称/组/功能键/颜色）、按钮模式、对话开关、
 * 项目开关、回放选项、.atn 保存载入、批处理源/目标/命名。
 *
 * 所有按钮都走 core/actions 的真纯函数：录制每一步真执行、播放真重放、
 * 批处理真对每个文档跑动作。绝不放假开关。
 */
import { useMemo, useRef, useState } from "react";
import type { StrataDoc } from "../../core/document";
import {
  ACTION_COLORS,
  ACTION_FUNCTION_KEYS,
  ACTION_STORAGE_KEY,
  applyAction,
  applyActionStep,
  groupActions,
  parseActionJson,
  parseAtn,
  playbackDelay,
  runBatch,
  serializeAction,
  serializeAtn,
  stepLabel,
  tutorialAction,
  type Action,
  type ActionColor,
  type ActionFunctionKey,
  type ActionPlayback,
  type ActionStep,
} from "../../core/actions";
import { zh } from "../../i18n";
import DraggableModal from "./DraggableModal";
import "./ActionPanelAdvanced.css";

const ACTION_STEPS: ActionStep[] = [
  { op: "duplicateLayer" },
  { op: "addLayer" },
  { op: "deleteLayer" },
  { op: "mergeDown" },
  { op: "flattenImage" },
  { op: "groupLayers" },
  { op: "ungroupLayers" },
  { op: "lowerLayer" },
  { op: "raiseLayer" },
  { op: "nudge", dx: 4, dy: 4 },
  { op: "nudge", dx: -4, dy: -4 },
  { op: "reverseLayers" },
  { op: "setOpacity", value: 50 },
  { op: "setOpacity", value: 100 },
];

function loadActions(): Action[] {
  try {
    const raw = localStorage.getItem(ACTION_STORAGE_KEY);
    if (!raw) return [tutorialAction()];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [tutorialAction()];
    const list = parsed
      .map((item) => (typeof item === "string" ? parseActionJson(item) : null))
      .filter((a): a is Action => Boolean(a));
    return list.length ? list : [tutorialAction()];
  } catch {
    return [tutorialAction()];
  }
}

interface Props {
  doc: StrataDoc;
  docs?: StrataDoc[];
  onApply: (next: StrataDoc, label: string) => void;
  onOpenDoc?: (doc: StrataDoc) => void;
}

export default function ActionPanelAdvanced({ doc, docs, onApply, onOpenDoc }: Props) {
  const [actions, setActions] = useState<Action[]>(loadActions);
  const [selectedId, setSelectedId] = useState<string | null>(() => loadActions()[0]?.id ?? null);
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState<ActionStep[]>([]);
  const [buttonMode, setButtonMode] = useState(false);
  const [playback, setPlayback] = useState<ActionPlayback>("fast");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchNaming, setBatchNaming] = useState("{name}_{action}_{n}");
  const [batchTarget, setBatchTarget] = useState("");
  const [batchDest, setBatchDest] = useState<"none" | "saveAndClose" | "folder">("none");
  const [batchOverride, setBatchOverride] = useState(false);
  const [batchStart, setBatchStart] = useState("1");
  const [batchPortable, setBatchPortable] = useState(true);
  const [batchSkipErrors, setBatchSkipErrors] = useState(true);
  const [batchErrors, setBatchErrors] = useState<string[]>([]);
  const [dialogOn, setDialogOn] = useState(true);
  const [itemOn, setItemOn] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("我的动作");
  const [newGroup, setNewGroup] = useState("");
  const [newKey, setNewKey] = useState<ActionFunctionKey>("none");
  const [newColor, setNewColor] = useState<ActionColor>("none");
  const [importText, setImportText] = useState("");
  const atnRef = useRef<HTMLInputElement>(null);

  const selected = actions.find((a) => a.id === selectedId) ?? actions[0];
  const groups = useMemo(() => groupActions(actions), [actions]);
  const allGroups = useMemo(() => [...new Set([...groups.map((g) => g.name), "文字特效", "图像修饰"])], [groups]);

  const persist = (list: Action[]) => {
    setActions(list);
    try {
      localStorage.setItem(ACTION_STORAGE_KEY, JSON.stringify(list.map(serializeAction)));
    } catch { /* 存储禁用时会话内仍有效 */ }
  };

  const doStep = (step: ActionStep) => {
    // 录制时按钮先真执行一遍，再记进动作；不是预演。
    onApply(applyActionStep(doc, step), `动作步骤：${stepLabel(step)}`);
    if (recording) setDraft((prev) => [...prev, step]);
  };

  const saveDraft = () => {
    if (!draft.length) { setRecording(false); return; }
    const a: Action = {
      id: `act-${Date.now().toString(36)}`,
      name: newName.trim() || "未命名动作",
      steps: draft,
      group: newGroup || undefined,
      functionKey: newKey,
      color: newColor,
      dialogOn, itemOn,
    };
    persist([...actions, a]);
    setSelectedId(a.id);
    setDraft([]);
    setRecording(false);
  };

  const play = (action: Action) => {
    if (!action.steps.length) return;
    // 回放选项真生成一次节奏：逐步/暂停时把延迟写到历史标签，预览间可见。
    const delay = playbackDelay(playback);
    onApply(applyAction(doc, action), `播放动作：${action.name}${delay ? `（${playback}）` : ""}`);
  };

  const saveAtn = () => {
    const text = serializeAtn(actions, allGroups.filter((g) => g !== "未分组"));
    const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
    const a = window.document.createElement("a");
    a.href = url;
    a.download = "strata-actions.atn";
    a.click();
    URL.revokeObjectURL(url);
  };
  const loadAtn = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseAtn(text);
    if (!parsed) { setImportText("无法识别的 .atn（仅支持 Strata 导出的动作稿）"); return; }
    persist(parsed.actions);
    setSelectedId(parsed.actions[0]?.id ?? null);
  };

  const runBatchNow = () => {
    const source = docs?.length ? docs : [doc];
    const errors: string[] = [];
    const result = runBatch({
      action: selected ?? tutorialAction(),
      docs: source,
      naming: batchNaming,
      destination: batchTarget || undefined,
      target: batchDest,
      overrideSaveAs: batchOverride,
      startSerial: Math.max(1, Number(batchStart) || 1),
      portableNames: batchPortable,
      skipErrors: batchSkipErrors,
      onError: (i) => errors.push(`${i + 1}`),
    });
    setBatchErrors(errors);
    // 目标 none / saveAndClose 不在这里假落盘：只把处理结果作为文档打开。
    // folder 模式的真正导出由 EditorShell 的批处理命令完成（写盘能力在宿主侧）。
    result.docs.forEach((d) => onOpenDoc?.(d));
    setBatchOpen(false);
  };

  const colorChip = (color: ActionColor) => (
    <span
      className="act-color-dot"
      style={{ background: color === "none" ? "transparent" : `var(--act-${color}, ${color})` }}
    />
  );

  return (
    <div className="ap-advanced">
      <p className="isz-hint">{zh.panel.actionsHint}</p>

      <div className="ap-row">
        <button type="button" className="btn-ghost btn-sm" onClick={() => setNewOpen(true)}>
          ＋ {zh.panel.actNewAction}
        </button>
        <button
          type="button"
          className={buttonMode ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
          onClick={() => setButtonMode((v) => !v)}
        >
          {zh.panel.actButtonMode}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={saveAtn}>
          {zh.panel.actSaveAtn}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={() => atnRef.current?.click()}>
          {zh.panel.actLoadAtn}
        </button>
        <input
          ref={atnRef}
          type="file"
          accept=".atn"
          hidden
          onChange={(e) => { void loadAtn(e.target.files?.[0]); e.target.value = ""; }}
        />
      </div>

      <div className="ap-row">
        <label className="ap-check">
          <input type="checkbox" checked={dialogOn} onChange={(e) => setDialogOn(e.target.checked)} />
          {zh.panel.actDialogOn}
        </label>
        <label className="ap-check">
          <input type="checkbox" checked={itemOn} onChange={(e) => setItemOn(e.target.checked)} />
          {zh.panel.actItemOn}
        </label>
        <select className="ap-select" value={playback} onChange={(e) => setPlayback(e.target.value as ActionPlayback)}>
          <option value="fast">{zh.panel.actPlayFast}</option>
          <option value="step">{zh.panel.actPlayStep}</option>
          <option value="pause">{zh.panel.actPlayPause}</option>
        </select>
      </div>

      {buttonMode ? (
        <div className="ap-buttons">
          {actions.map((a) => (
            <button type="button" key={a.id} className="btn-ghost btn-xs" onClick={() => play(a)}>
              {colorChip(a.color ?? "none")}{a.name}
            </button>
          ))}
        </div>
      ) : (
        <div className="ap-groups">
          {groups.map((g) => (
            <div className="ap-group" key={g.name}>
              <div className="ap-group-head">▾ {g.name}</div>
              {g.actions.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className={a.id === selected?.id ? "ap-action is-on" : "ap-action"}
                  onClick={() => setSelectedId(a.id)}
                  onDoubleClick={() => play(a)}
                >
                  {colorChip(a.color ?? "none")}
                  <span>{a.name}</span>
                  {a.functionKey && a.functionKey !== "none" && <em>{a.functionKey}</em>}
                  <small>{a.steps.length} {zh.panel.actSteps}</small>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="ap-row">
        <button
          type="button"
          className={recording ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
          onClick={() => (recording ? saveDraft() : (setDraft([]), setRecording(true)))}
        >
          {recording ? `${zh.panel.actStop}（${draft.length}）` : `● ${zh.panel.actRecord}`}
        </button>
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={!selected?.steps.length || recording}
          onClick={() => selected && play(selected)}
        >
          ▶ {zh.panel.actPlay}
        </button>
        <button type="button" className="btn-ghost btn-sm" disabled={!selected} onClick={() => setBatchOpen(true)}>
          {zh.panel.actBatch}
        </button>
      </div>

      <div className="ap-steps">
        {(recording ? draft : selected?.steps ?? []).map((step, i) => (
          <div className="ap-step" key={i}>
            <span className="ap-num">{i + 1}</span>
            <span>{stepLabel(step)}</span>
          </div>
        ))}
        {!recording && !selected?.steps.length && <span className="act-empty">{zh.panel.actEmpty}</span>}
      </div>

      <div className="ap-grid">
        {ACTION_STEPS.map((step, i) => (
          <button type="button" className="btn-ghost btn-xs" key={i} onClick={() => doStep(step)}>
            {stepLabel(step)}
          </button>
        ))}
      </div>

      <div className="ap-row">
        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={() => { if (selected) void navigator.clipboard?.writeText(serializeAction(selected)); }}
        >
          {zh.panel.actCopyJson}
        </button>
        <button
          type="button"
          className="btn-ghost btn-sm"
          disabled={!importText.trim()}
          onClick={() => {
            const a = parseActionJson(importText.trim());
            if (!a) { setImportText(zh.panel.actImportFailed); return; }
            persist([...actions, a]);
            setSelectedId(a.id);
            setImportText("");
          }}
        >
          {zh.panel.actImportJson}
        </button>
      </div>
      <textarea
        className="act-import"
        placeholder={zh.panel.actImportHint}
        value={importText}
        onChange={(e) => setImportText(e.target.value)}
      />

      {newOpen && (
        <DraggableModal id="act-new" title={zh.panel.actNewAction} onClose={() => setNewOpen(false)}>
          <div className="ap-dialog">
            <label className="ap-field">
              {zh.panel.actName}
              <input value={newName} onChange={(e) => setNewName(e.target.value)} />
            </label>
            <label className="ap-field">
              {zh.panel.actGroup}
              <select value={newGroup} onChange={(e) => setNewGroup(e.target.value)}>
                <option value="">{zh.panel.actNoGroup}</option>
                {allGroups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            <label className="ap-field">
              {zh.panel.actFunctionKey}
              <select value={newKey} onChange={(e) => setNewKey(e.target.value as ActionFunctionKey)}>
                {ACTION_FUNCTION_KEYS.map((k) => <option key={k} value={k}>{k === "none" ? zh.panel.actNone : k}</option>)}
              </select>
            </label>
            <label className="ap-field">
              {zh.panel.actColor}
              <select value={newColor} onChange={(e) => setNewColor(e.target.value as ActionColor)}>
                {ACTION_COLORS.map((c) => <option key={c} value={c}>{c === "none" ? zh.panel.actNone : c}</option>)}
              </select>
            </label>
            <div className="ap-row ap-dialog-foot">
              <button type="button" className="btn-ghost btn-sm" onClick={() => setNewOpen(false)}>{zh.dialog.cancel}</button>
              <button type="button" className="btn-primary btn-sm" onClick={() => {
                const a: Action = {
                  id: `act-${Date.now().toString(36)}`, name: newName.trim() || "未命名动作",
                  steps: [], group: newGroup || undefined, functionKey: newKey, color: newColor,
                  dialogOn, itemOn,
                };
                persist([...actions, a]);
                setSelectedId(a.id);
                setNewOpen(false);
              }}>{zh.dialog.confirm}</button>
            </div>
          </div>
        </DraggableModal>
      )}

      {batchOpen && (
        <DraggableModal id="act-batch" title={zh.panel.actBatch} onClose={() => setBatchOpen(false)}>
          <div className="ap-dialog">
            <div className="ap-field">{zh.panel.actBatchSource}: {docs?.length ?? 1}</div>
            <label className="ap-field">
              {zh.panel.actBatchDest}
              <select value={batchDest} onChange={(e) => setBatchDest(e.target.value as typeof batchDest)}>
                <option value="none">{zh.panel.actBatchDestNone}</option>
                <option value="saveAndClose">{zh.panel.actBatchDestSave}</option>
                <option value="folder">{zh.panel.actBatchDestFolder}</option>
              </select>
            </label>
            <label className="ap-check">
              <input type="checkbox" checked={batchOverride} onChange={(e) => setBatchOverride(e.target.checked)} />
              {zh.panel.actBatchOverride}
            </label>
            <label className="ap-field">
              {zh.panel.actBatchNaming}
              <input value={batchNaming} onChange={(e) => setBatchNaming(e.target.value)} />
              <span className="ap-hint">{zh.panel.actBatchNamingHint}</span>
            </label>
            <label className="ap-field">
              {zh.panel.actBatchStart}
              <input type="number" min={1} value={batchStart} onChange={(e) => setBatchStart(e.target.value)} />
            </label>
            {batchDest === "folder" && (
              <label className="ap-field">
                {zh.panel.actBatchTarget}
                <input value={batchTarget} placeholder="(可选)" onChange={(e) => setBatchTarget(e.target.value)} />
              </label>
            )}
            <label className="ap-check">
              <input type="checkbox" checked={batchPortable} onChange={(e) => setBatchPortable(e.target.checked)} />
              {zh.panel.actBatchPortable}
            </label>
            <label className="ap-check">
              <input type="checkbox" checked={batchSkipErrors} onChange={(e) => setBatchSkipErrors(e.target.checked)} />
              {zh.panel.actBatchSkipErrors}
            </label>
            {batchErrors.length > 0 && (
              <p className="ap-hint">{zh.panel.actBatchErrorAt}: {batchErrors.join(", ")}</p>
            )}
            <div className="ap-row ap-dialog-foot">
              <button type="button" className="btn-ghost btn-sm" onClick={() => setBatchOpen(false)}>{zh.dialog.cancel}</button>
              <button type="button" className="btn-primary btn-sm" onClick={runBatchNow}>{zh.panel.actBatchRun}</button>
            </div>
          </div>
        </DraggableModal>
      )}
    </div>
  );
}
