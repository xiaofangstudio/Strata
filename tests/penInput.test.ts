import { describe, it, expect } from "vitest";
import {
  InputMeter,
  median,
  normalizePressure,
  parseRecording,
  toRecording,
  virtualTabletStream,
  sampleFromPointer,
} from "../src/engine/input/penInput";

describe("penInput", () => {
  it("压感死区以下归零，其余拉回 0–1", () => {
    expect(normalizePressure(0)).toBe(0);
    expect(normalizePressure(0.002)).toBe(0);
    expect(normalizePressure(0.5)).toBeCloseTo(0.498, 2);
    expect(normalizePressure(1)).toBe(1);
    expect(normalizePressure(Number.NaN)).toBe(0);
    expect(normalizePressure(2)).toBe(1);
    expect(normalizePressure(-1)).toBe(0);
  });

  it("中位数用于起笔去噪", () => {
    expect(median([0.5, 0.02, 0.4])).toBe(0.4);
    expect(median([0.9, 0.1])).toBe(0.5);
    expect(median([])).toBe(0);
  });

  it("虚拟板按 200Hz 生成 10 秒样本，序号连续", () => {
    const samples = [...virtualTabletStream({ hz: 200, durationMs: 10000, t0: 1000 })];
    expect(samples.length).toBe(2001);
    expect(samples[1].seq - samples[0].seq).toBe(1);
    expect(samples[samples.length - 1].timeMs - samples[0].timeMs).toBeCloseTo(10000, 0);
    for (const s of samples) {
      expect(s.pressure).toBeGreaterThanOrEqual(0);
      expect(s.pressure).toBeLessThanOrEqual(1);
      expect(s.source).toBe("virtual");
    }
  });

  it("InputMeter 能算出丢包与采样率", () => {
    const m = new InputMeter();
    for (let i = 0; i < 20; i += 1) {
      const s = sampleFromPointer({ clientX: i, clientY: i, pressure: 0.5 }, i, 1000 + i * 5);
      m.push(s, 1000 + i * 5);
    }
    expect(m.stats.samples).toBe(20);
    expect(m.stats.hz).toBeGreaterThan(150);
    expect(m.stats.gaps).toBe(0);
    const gap = sampleFromPointer({ clientX: 0, clientY: 0, pressure: 0 }, 25, 1200);
    m.push(gap, 1200);
    expect(m.stats.gaps).toBe(5);
  });

  it("录制文件能被自己解析回来，脏数据拒绝", () => {
    const samples = [...virtualTabletStream({ hz: 100, durationMs: 100 })];
    const rec = toRecording(samples, 100);
    const back = parseRecording(JSON.stringify(rec));
    expect(back?.samples.length).toBe(samples.length);
    expect(parseRecording("{}")).toBeNull();
    expect(parseRecording(JSON.stringify({ ...rec, version: 9 }))).toBeNull();
    expect(
      parseRecording(
        JSON.stringify({ ...rec, samples: [{ x: "a", y: 0, pressure: 0, timeMs: 0, seq: 0 }] }),
      ),
    ).toBeNull();
  });
});
