/**
 * 导出格式的纯逻辑测试。
 *
 * encodeCanvas 要碰 canvas，按项目约定不在这里测（测试不依赖真实浏览器 API）；
 * 但「文件名怎么替换扩展名」「格式表对不对」是可以离线断言的部分，
 * 也正是最容易写错的地方（比如把 a.png 存成 a.png.jpg）。
 */
import { describe, expect, it } from "vitest";
import { EXPORT_FORMATS, formatSpec, suggestFileName } from "../../src/engine/exportImage";

describe("导出格式表", () => {
  it("三种格式都有扩展名与 MIME", () => {
    for (const f of EXPORT_FORMATS) {
      expect(f.ext.length).toBeGreaterThan(0);
      expect(f.mime).toMatch(/^image\//);
    }
  });

  it("无损格式是 PNG / TIFF16 / PSD，有损的是 JPEG/WebP", () => {
    expect(EXPORT_FORMATS.filter((f) => !f.lossy).map((f) => f.id)).toEqual(["png", "tiff16", "psd"]);
    expect(EXPORT_FORMATS.filter((f) => f.lossy).map((f) => f.id)).toEqual(["jpeg", "webp"]);
  });

  it("TIFF16 的扩展名是 tif，mime 是 image/tiff", () => {
    expect(formatSpec("tiff16").ext).toBe("tif");
    expect(formatSpec("tiff16").mime).toBe("image/tiff");
  });

  it("PSD 在导出格式表里，扩展名 psd、mime 是 Photoshop", () => {
    const psd = formatSpec("psd");
    expect(psd.ext).toBe("psd");
    expect(psd.mime).toBe("image/vnd.adobe.photoshop");
    expect(psd.lossy).toBe(false);
  });

  it("packBits（PSD RLE）：重复段压缩、字面量段直存，解码可还原", async () => {
    const { packBits } = await import("../../src/engine/exportImage");
    // 全重复：3 字节以上压成 (1-run) + 值
    const runs = packBits(new Uint8Array([7, 7, 7, 7, 7]));
    expect(runs[0]).toBe(257 - 5);
    expect(runs[1]).toBe(7);
    // 解码验证
    const decode = (enc: Uint8Array): Uint8Array => {
      const out: number[] = [];
      let i = 0;
      while (i < enc.length) {
        const head = enc[i] as number;
        i += 1;
        if (head >= 128) {
          const v = enc[i];
          i += 1;
          for (let k = 0; k < 257 - head; k += 1) out.push(v);
        } else {
          for (let k = 0; k < head + 1; k += 1) out.push(enc[i + k]);
          i += head + 1;
        }
      }
      return new Uint8Array(out);
    };
    expect(decode(runs)).toEqual(new Uint8Array([7, 7, 7, 7, 7]));
    // 混合行：字面量 + 重复 + 字面量
    const mixed = new Uint8Array([1, 2, 3, 3, 3, 4]);
    expect(decode(packBits(mixed))).toEqual(mixed);
    // 空行不炸
    expect(packBits(new Uint8Array(0)).length).toBe(0);
  });

  it("JPEG 的扩展名是 jpg，不是 jpeg", () => {
    expect(formatSpec("jpeg").ext).toBe("jpg");
  });

  it("不认识的格式回落到 PNG", () => {
    // @ts-expect-error 故意传非法值
    expect(formatSpec("avif").id).toBe("png");
  });
});

describe("建议文件名", () => {
  it("替换已有的图片扩展名", () => {
    expect(suggestFileName("猫.png", "jpeg")).toBe("猫.jpg");
    expect(suggestFileName("cat.JPG", "webp")).toBe("cat.webp");
  });

  it("工程扩展名也一并替换", () => {
    expect(suggestFileName("海报.strata", "png")).toBe("海报.png");
    expect(suggestFileName("design.psd", "jpeg")).toBe("design.jpg");
  });

  it("没有扩展名时补上，而不是叠两遍", () => {
    expect(suggestFileName("未命名", "png")).toBe("未命名.png");
    expect(suggestFileName("未命名", "jpeg")).toBe("未命名.jpg");
  });

  it("名字里有点但不是扩展名时不动", () => {
    expect(suggestFileName("v1.2 草图", "png")).toBe("v1.2 草图.png");
  });
});
