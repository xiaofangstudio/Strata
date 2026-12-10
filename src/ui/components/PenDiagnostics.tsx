import { useEffect, useMemo, useRef, useState } from "react";
import {
  detectCapabilities,
  InputMeter,
  pickBackend,
  sampleFromPointer,
  toRecording,
  virtualTabletStream,
  type InputSample,
} from "../../engine/input/penInput";
import DraggableModal from "./DraggableModal";
import PressureCurveEditor from "./PressureCurveEditor";
import { curvePressure } from "../../engine/input/pressureCurve";
import {
  PEN_ACTION_LABELS,
  PenBarrelAction,
  readPenButtons,
  writePenButtons,
} from "../../engine/input/penButtons";
import "./PenDiagnostics.css";

import { probeWintab, scanPenDevices, type PenScanResult, type WintabInfo } from "../../engine/input/penDevices";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** 笔杆动作值 → 中文标签（诊断报告里用文字而不是英文枚举） */
const lbl = (v: PenBarrelAction): string =>
  PEN_ACTION_LABELS.find((x) => x.value === v)?.label ?? v;

/**
 * 数位板诊断：没有真板也能把「输入链」跑通并给出数字。
 * 面板自己监听指针事件（不碰画布），显示实时采样率 / 延迟 / 抖动 / 丢包，
 * 还能用虚拟数位板按 200Hz 灌 10 秒样本，导出成 JSON 录制文件供回放与回归。
 */
export function PenDiagnostics({ open, onClose }: Props) {
  const caps = useMemo(() => detectCapabilities(), []);
  const backend = useMemo(() => pickBackend(caps), [caps]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const meterRef = useRef(new InputMeter());
  const seqRef = useRef(0);
  const lastRef = useRef<InputSample | null>(null);
  const recRef = useRef<InputSample[]>([]);
  const [last, setLast] = useState<InputSample | null>(null);
  const [stats, setStats] = useState(meterRef.current.stats);
  const [running, setRunning] = useState(false);
  const [hasData, setHasData] = useState(false);
  const [penButtons, setPenButtons] = useState(readPenButtons);
  const [scan, setScan] = useState<PenScanResult | null>(null);
  const [wt, setWt] = useState<WintabInfo | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState("");
  const runningRef = useRef(false);

  /* 监听指针：rawupdate 有就用 rawupdate（否则 pointermove 会重复计数） */
  useEffect(() => {
    if (!open) return;
    const el = boxRef.current;
    if (!el) return;
    const onPointer = (ev: Event) => {
      const pe = ev as PointerEvent;
      seqRef.current += 1;
      const s = sampleFromPointer(pe, seqRef.current, performance.now());
      meterRef.current.push(s, performance.now());
      lastRef.current = s;
      recRef.current.push(s);
      if (recRef.current.length > 3000) recRef.current.shift();
      setHasData(true);
    };
    const raw = caps.rawUpdate;
    el.addEventListener(raw ? "pointerrawupdate" : "pointermove", onPointer as EventListener);
    el.addEventListener("pointerdown", onPointer);
    el.addEventListener("pointerup", onPointer);
    return () => {
      el.removeEventListener(raw ? "pointerrawupdate" : "pointermove", onPointer as EventListener);
      el.removeEventListener("pointerdown", onPointer);
      el.removeEventListener("pointerup", onPointer);
    };
  }, [open, caps.rawUpdate]);

  /* 250ms 刷一次 UI，绝不在 pointermove 里 setState */
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => {
      setStats(meterRef.current.stats);
      setLast(lastRef.current);
    }, 250);
    return () => window.clearInterval(id);
  }, [open]);

  const runScan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const [s, w] = await Promise.all([scanPenDevices(), probeWintab()]);
      setScan(s);
      setWt(w);
    } finally {
      setScanning(false);
    }
  };

  const runVirtual = () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    meterRef.current.reset();
    recRef.current = [];
    const hz = 200;
    const stepMs = 1000 / hz;
    const total = 2000; // 10 秒
    let i = 0;
    const t0 = performance.now();
    const stream = virtualTabletStream({ hz, durationMs: 10000, t0 });
    const timer = window.setInterval(() => {
      // 每拍补齐到「此刻应该到第几个样本」，慢帧也不会漏
      const due = Math.min(total, Math.floor((performance.now() - t0) / stepMs) + 1);
      while (i < due) {
        const next = stream.next();
        if (next.done) break;
        const s = { ...next.value, timeMs: performance.now(), seq: i };
        meterRef.current.push(s, performance.now());
        recRef.current.push(s);
        lastRef.current = s;
        i += 1;
      }
      if (i >= total) {
        window.clearInterval(timer);
        runningRef.current = false;
        setRunning(false);
        setHasData(true);
        setStats(meterRef.current.stats);
      }
    }, 5);
  };

  const exportRecording = () => {
    const data = recRef.current;
    if (!data.length) return;
    const rec = toRecording(data, meterRef.current.stats.hz || 200);
    const blob = new Blob([JSON.stringify(rec)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `strata-pen-${Date.now()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (!open) return null;
  const pct = Math.round((last?.pressure ?? 0) * 100);
  const mappedPct = last && last.pressure > 0
    ? Math.round(curvePressure(last.pressure) * 100)
    : null;

  return (
    <DraggableModal id="pen-diagnostics" title="数位板诊断" onClose={onClose} width={600} height={790}>
      <div className="pd-root" ref={boxRef}>
        <div className="pd-caps">
          <Cap ok={caps.rawUpdate} label="pointerrawupdate" hint="绕过 pointermove 的合并延迟" />
          <Cap ok={caps.coalesced} label="coalesced" hint="指针事件攒批回放" />
          <Cap ok={caps.pressure} label="pressure" hint="按感压程度" />
          <Cap ok={caps.tilt} label="tilt / twist" hint="倾斜与笔杆自转" />
        </div>

        <div className="pd-row">
          <span>当前后端</span>
          <b>{backend}</b>
          <span className="pd-dim">原生 Wintab / NSEvent / XInput2 下一刀接入</span>
        </div>

        <div className="pd-grid">
          <Metric label="采样率" value={`${stats.hz} Hz`} />
          <Metric label="延迟" value={`${stats.latencyMs} ms`} />
          <Metric label="抖动" value={`${stats.jitterMs} ms`} />
          <Metric label="丢包" value={`${stats.gaps}`} />
          <Metric label="样本" value={`${stats.samples}`} />
          <Metric label="压感" value={`${pct}%`} />
        </div>

        <div className="pd-bar">
          <i style={{ width: `${pct}%` }} />
          {mappedPct != null ? (
            <u style={{ width: `${mappedPct}%` }} title={`曲线映射后 ${mappedPct}%`} />
          ) : null}
        </div>

        <div className="pd-curve">
          <div className="pd-curve-head">
            <span>输入压力曲线</span>
            <span className="pd-dim">
              原始 {pct}% → 映射 {mappedPct ?? pct}%
            </span>
          </div>
          <PressureCurveEditor compact height={124} />
        </div>

        <div className="pd-devices">
          <div className="pd-devices-head">
            <span>设备扫描</span>
            <button className="pd-btn tiny" onClick={runScan} disabled={scanning}>
              {scanning ? "扫描中…" : "扫描数位板"}
            </button>
          </div>
          {wt ? (
            <p className="pd-wt">
              <b>Wintab</b>
              {wt.available
                ? ` 可用 · ${wt.device ?? "未命名设备"} · ${wt.pressureMax ?? "?"} 级压力 · ${wt.tilt ? "有倾斜" : "无倾斜"}`
                : ` 不可用${wt.error ? `（${wt.error}）` : ""}`}
            </p>
          ) : null}
          {scan ? (
            scan.devices.length === 0 ? (
              <p className="pd-dim">
                {scan.native
                  ? scan.error
                    ? `原生命令失败：${scan.error}`
                    : "系统 HID 里没有识别到数位板（没插板，或驱动没装）"
                  : "浏览器预览没有原生命令，请用桌面版 Strata 运行本页"}
              </p>
            ) : (
              <ul className="pd-dev-list">
                {scan.devices.map((d, i) => (
                  <li key={i}>
                    <b>{d.name}</b>
                    <span className="pd-dim">
                      {d.vendor ? `VID ${d.vendor}` : "VID ?"} · {d.product ? `PID ${d.product}` : "PID ?"} · {d.kind}
                    </span>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="pd-dim">点右上角「扫描数位板」读取系统 HID 设备表</p>
          )}
        </div>

        <div className="pd-buttons">
          <div className="pd-buttons-head">笔杆按键</div>
          {(
            [
              ["barrel", "侧键（下）"],
              ["barrel2", "侧键（上）"],
              ["eraserTip", "笔尾橡皮"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="pd-sel-row">
              <span>{label}</span>
              <select
                className="pd-sel"
                value={penButtons[key]}
                onChange={(e) => {
                  const next = { ...penButtons, [key]: e.target.value as PenBarrelAction };
                  setPenButtons(writePenButtons(next));
                }}
              >
                {PEN_ACTION_LABELS.map((a) => (
                  <option key={a.value} value={a.value}>{a.label}</option>
                ))}
              </select>
            </label>
          ))}
        </div>

        <div className="pd-meta">
          <span>来源 {last?.source ?? "—"}</span>
          <span>倾斜 {last ? `${Math.round(last.tiltX)}° / ${Math.round(last.tiltY)}°` : "—"}</span>
          <span>自转 {last ? `${Math.round(last.twist)}°` : "—"}</span>
          <span>按键 {last?.buttons ?? 0}</span>
        </div>

        <div className="pd-actions">
          <button className="pd-btn" onClick={runVirtual} disabled={running}>
            {running ? "虚拟板运行中…" : "跑 10 秒虚拟板（200Hz）"}
          </button>
          <button className="pd-btn ghost" onClick={exportRecording} disabled={!hasData}>
            导出录制 JSON
          </button>
          <button
            className="pd-btn ghost"
            title="把能力 / 采样率 / 设备 / Wintab 现状复制成一段文字，方便反馈"
            onClick={() => {
              void (async () => {
                const lines = [
                  `Strata 数位板诊断 · ${new Date().toLocaleString()}`,
                  `指针: rawupdate=${caps.rawUpdate} coalesced=${caps.coalesced} pressure=${caps.pressure} tilt=${caps.tilt}`,
                  `平台: ${typeof navigator !== "undefined" ? navigator.platform : "?"} · DPR ${typeof window !== "undefined" ? window.devicePixelRatio : 1}`,
                  `采样: ${stats.hz.toFixed(0)}Hz · 抖动 ${stats.jitterMs.toFixed(2)}ms · 丢包 ${stats.gaps} · 延迟 ${stats.latencyMs.toFixed(1)}ms`,
                  `按键映射: 侧键下=${lbl(penButtons.barrel)} 侧键上=${lbl(penButtons.barrel2)} 笔尾=${lbl(penButtons.eraserTip)}`,
                  `Wintab: ${wt ? (wt.available ? `可用 · 压力级 ${wt.pressureMax} · 倾斜 ${wt.tilt}` : `不可用${wt.error ? `（${wt.error}）` : ""}`) : "未探测"}`,
                  `设备: ${scan ? (scan.devices.length ? scan.devices.map((d) => `${d.name}${d.vendor ? ` (${d.vendor})` : ""}`).join("; ") : "未识别到数位板") : "未扫描"}`,
                ].join("\n");
                try {
                  await navigator.clipboard.writeText(lines);
                  setScanMsg("诊断信息已复制到剪贴板");
                } catch {
                  setScanMsg("剪贴板不可用");
                }
              })();
            }}
          >
            复制诊断信息
          </button>
          {scanMsg && <span className="pd-copy-msg">{scanMsg}</span>}
        </div>

        <p className="pd-note">
          没插板时先看采样率与抖动：鼠标一般 60–125Hz，笔应稳定 120Hz 以上。插板后按 Ctrl+Alt+P
          再看，压力应连续覆盖 0–100%，抬笔应回 0，倾斜与自转有数。
        </p>
      </div>
    </DraggableModal>
  );
}

function Cap({ ok, label, hint }: { ok: boolean; label: string; hint: string }) {
  return (
    <div className={`pd-cap ${ok ? "ok" : ""}`} title={hint}>
      <i />
      {label}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="pd-metric">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}
