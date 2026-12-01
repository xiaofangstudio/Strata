/**
 * 通道混合器的预设与「总计」计算。
 *
 * PS 通道混合器：输出通道（红/绿/蓝）+ 三个源通道（-200…200）+ 常数；
 * 「单色」勾选后三行输出用同一组源权重；「总计」是三个源通道之和，
 * 超过 100% 提示高光剪切。六款黑白滤镜预设正是三组源权重。
 */

export const MIXER_KEYS = ["r", "g", "b"] as const;
export type MixerTriple = readonly [number, number, number];

export interface MixerPreset {
  id: string;
  label: string;
  /** 单色权重（红/绿/蓝三个源通道），常数另计 */
  weights: MixerTriple;
  constant: number;
}

/** 六种黑白滤镜预设，权重照 PS 经典值。 */
export const MIXER_PRESETS: readonly MixerPreset[] = [
  { id: "infrared", label: "红外线", weights: [-70, 200, -30], constant: 0 },
  { id: "blue", label: "蓝色滤镜", weights: [-30, 0, 130], constant: 0 },
  { id: "green", label: "绿色滤镜", weights: [30, 110, -40], constant: 0 },
  { id: "orange", label: "橙色滤镜", weights: [20, 70, 10], constant: 0 },
  { id: "red", label: "红色滤镜", weights: [70, 30, 0], constant: 0 },
  { id: "yellow", label: "黄色滤镜", weights: [0, 50, 50], constant: 0 },
];

export function mixerPreset(id: string): MixerPreset {
  return MIXER_PRESETS.find((p) => p.id === id) ?? MIXER_PRESETS[0];
}

/** 把一组单色权重写进 12 个扁平滑杆（三行输出共用），并置 constant。 */
export function mixerMonoPatch(w: MixerTriple, constant: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const outKey of MIXER_KEYS) {
    for (let i = 0; i < 3; i += 1) {
      out[`${outKey}${MIXER_KEYS[i]}`] = w[i];
    }
    out[`${outKey}c`] = constant;
  }
  return out;
}

/**
 * 选输出通道时 PS 的行为：只把**目标输出行**重置为单位（该源=100，其余=0），
 * 常数保持原值；其他两行用户已经调过的参数必须原样留着，不能跟着清零。
 */
export function mixerOutputPatch(output: number, constant: number): Record<string, number> {
  const out: Record<string, number> = {};
  const outKey = MIXER_KEYS[output];
  for (let i = 0; i < 3; i += 1) {
    out[`${outKey}${MIXER_KEYS[i]}`] = MIXER_KEYS[i] === MIXER_KEYS[output] ? 100 : 0;
  }
  out[`${outKey}c`] = constant;
  return out;
}

/**
 * 四行 RGBA + 常数 → 4×5 feColorMatrix 行。
 * mono=true 时三行输出全部用「输出红」那一行的源权重。
 */
export function mixerMatrixRows(
  p: Record<string, number>,
  mono: boolean,
): number[] {
  const k = (key: string, def: number) =>
    typeof p[key] === "number" && Number.isFinite(p[key]) ? (p[key] as number) / 100 : def / 100;
  const row = (outKey: string, def: number): number[] => [
    k(`${outKey}r`, outKey === "r" ? def : 0),
    k(`${outKey}g`, outKey === "g" ? def : 0),
    k(`${outKey}b`, outKey === "b" ? def : 0),
    0,
    k(`${outKey}c`, 0),
  ];
  const r = row("r", mono ? 100 : 100);
  return [
    ...r,
    ...(mono ? r.slice(0, 4).concat([r[4]]) : row("g", 100)),
    ...(mono ? r.slice(0, 4).concat([r[4]]) : row("b", 100)),
    0, 0, 0, 1, 0,
  ];
}

/** 某个输出行的源通道总计（不含常数）。 */
export function mixerTotal(p: Record<string, number>, outKey: string): number {
  const k = (key: string) => (typeof p[key] === "number" ? (p[key] as number) : 0);
  return k(`${outKey}r`) + k(`${outKey}g`) + k(`${outKey}b`);
}

/** 三行总计里是否有超过 100 的（PS 在这里显示警告图标）。 */
export function mixerHasClipping(p: Record<string, number>): boolean {
  return MIXER_KEYS.some((key) => mixerTotal(p, key) > 100);
}
