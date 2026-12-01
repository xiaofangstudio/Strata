import { describe, it, expect } from "vitest";
import {
  PHOTO_FILTER_PRESETS,
  photoFilterPreset,
  photoFilterPatch,
} from "../../src/core/photoFilterPresets";

describe("照片滤镜预设", () => {
  it("十项预设：自定 + 加温/冷却 + 八色", () => {
    expect(PHOTO_FILTER_PRESETS.length).toBe(10);
    expect(PHOTO_FILTER_PRESETS[0].id).toBe("custom");
    expect(photoFilterPreset("不存在").id).toBe("custom");
  });

  it("加温是暖色、冷却是冷色", () => {
    const warm = photoFilterPreset("warming");
    const cool = photoFilterPreset("cooling");
    expect((warm.color >> 16) & 255).toBeGreaterThan(warm.color & 255); // R > B
    expect((cool.color & 255)).toBeGreaterThan((cool.color >> 16) & 255); // B > R
  });

  it("预设补丁写 filterColor / strength / preserve 三个真参数键", () => {
    const patch = photoFilterPatch(photoFilterPreset("red"));
    expect(patch.filterColor).toBe(0xff3b30);
    expect(typeof patch.strength).toBe("number");
    expect(patch.preserve).toBe(100);
    expect("color" in patch).toBe(false);
  });

  it("每个预设颜色都在 24 位色域内", () => {
    for (const item of PHOTO_FILTER_PRESETS) {
      expect(item.color).toBeGreaterThanOrEqual(0);
      expect(item.color).toBeLessThanOrEqual(0xffffff);
    }
  });
});
