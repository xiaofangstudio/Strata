/**
 * 更新检查真值测试：版本比较、GitHub 载荷解析、频控。
 * 进入应用时扫仓库提示新版本 —— 这条链路不许假。
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isNewerVersion,
  markChecked,
  parseRelease,
  shouldAutoCheck,
} from "../../src/core/updateCheck";
import { APP_VERSION } from "../../src/core/appVersion";

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: () => null,
    removeItem: (k: string) => map.delete(k),
    setItem: (k: string, v: string) => map.set(k, v),
  } as unknown as Storage;
}

describe("版本比较", () => {
  it("语义化比较：补零对齐，前缀 v 忽略，预发布后缀不影响主版本比较", () => {
    expect(isNewerVersion("2.8.1", "2.8.0")).toBe(true);
    expect(isNewerVersion("2.9", "2.8.9")).toBe(true);
    expect(isNewerVersion("2.8.0", "2.8.0")).toBe(false);
    expect(isNewerVersion("2.8", "2.8.0")).toBe(false);
    expect(isNewerVersion("v2.9.0", "2.8.5")).toBe(true);
    expect(isNewerVersion("2.8.0-beta.1", "2.8.0")).toBe(false);
    expect(isNewerVersion("2.7.9", "2.8.0")).toBe(false);
    expect(isNewerVersion("garbage", "2.8.0")).toBe(false);
    expect(isNewerVersion("2.8.0", "")).toBe(false);
  });
});

describe("GitHub Releases 载荷解析", () => {
  it("tag 去 v 前缀，取 html_url 与 body", () => {
    const info = parseRelease({
      tag_name: "v2.8.1",
      html_url: "https://github.com/xiaofangstudio/starta/releases/tag/v2.8.1",
      body: "修复 PSD 打开",
      draft: false,
    });
    expect(info?.version).toBe("2.8.1");
    expect(info?.notes).toContain("PSD");
  });

  it("草稿 / 缺链接 / 坏 tag 一律不认", () => {
    expect(parseRelease({ tag_name: "v2.9", html_url: "https://x", draft: true })).toBeNull();
    expect(parseRelease({ tag_name: "v2.9" })).toBeNull();
    expect(parseRelease({ html_url: "https://x" })).toBeNull();
    expect(parseRelease({ tag_name: "release-2026", html_url: "https://x" })).toBeNull();
    expect(parseRelease(null)).toBeNull();
    expect(parseRelease("v2.9")).toBeNull();
  });
});

describe("自动检查频控", () => {
  it("首次必查，记录后 24 小时内不再查", () => {
    const st = memStorage();
    expect(shouldAutoCheck(st)).toBe(true);
    markChecked(st);
    expect(shouldAutoCheck(st)).toBe(false);
  });

  it("脏时间戳视为该查，不抛错", () => {
    const st = memStorage();
    st.setItem("strata.update.lastCheck", "not-a-number");
    expect(shouldAutoCheck(st)).toBe(true);
  });
});

describe("版本号一致性", () => {
  it("UI 常量与 package.json 保持一致，改版本号漏一处测试直接红", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});
