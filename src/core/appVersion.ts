/**
 * 应用版本号的 UI 侧事实来源。
 *
 * package.json / tauri.conf.json / Cargo.toml 是构建元数据；界面里显示版本、
 * 检查更新对比的是这一份常量。tests/unit/update-check.test.ts 会读 package.json
 * 钉死两边一致 —— 改版本号时只改四处，漏一处测试直接红。
 */
export const APP_VERSION = "3.0.40";
