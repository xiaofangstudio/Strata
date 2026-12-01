/**
 * 照片滤镜预设（PS 截图里的预设下拉）。每项给出滤镜色 0xRRGGBB 与默认浓度。
 * 选预设 = 同时写 filterColor 与 strength；「自定」用拾色器自己挑。
 */
export interface PhotoFilterPreset {
  id: string;
  label: string;
  color: number;
  strength: number;
  /** 是否保留明度（暖色滤镜 PS 默认勾，自定义色默认不勾） */
  preserve: number;
}

export const PHOTO_FILTER_PRESETS: readonly PhotoFilterPreset[] = [
  { id: "custom", label: "自定", color: 0, strength: 25, preserve: 100 },
  { id: "warming", label: "加温滤镜 (85)", color: 0xffb35c, strength: 50, preserve: 100 },
  { id: "cooling", label: "冷却滤镜 (80)", color: 0x4a90ff, strength: 50, preserve: 100 },
  { id: "red", label: "红", color: 0xff3b30, strength: 25, preserve: 100 },
  { id: "orange", label: "橙", color: 0xff9500, strength: 25, preserve: 100 },
  { id: "yellow", label: "黄", color: 0xffcc00, strength: 25, preserve: 100 },
  { id: "green", label: "绿", color: 0x34c759, strength: 25, preserve: 100 },
  { id: "cyan", label: "青", color: 0x00c7be, strength: 25, preserve: 100 },
  { id: "blue", label: "蓝", color: 0x007aff, strength: 25, preserve: 100 },
  { id: "magenta", label: "洋红", color: 0xaf52de, strength: 25, preserve: 100 },
];

export function photoFilterPreset(id: string): PhotoFilterPreset {
  return PHOTO_FILTER_PRESETS.find((p) => p.id === id) ?? PHOTO_FILTER_PRESETS[0];
}

/** 把预设写成 params 补丁。 */
export function photoFilterPatch(preset: PhotoFilterPreset): Record<string, number> {
  return {
    filterColor: preset.color,
    strength: preset.strength,
    preserve: preset.preserve,
  };
}
