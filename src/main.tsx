import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Splash from "./ui/Splash";
import { installContextMenuGuard } from "./ui/contextMenuGuard";
import "./styles/tokens.css";
import "./styles/themes.css";
import "./styles/global.css";
import "./styles/personal.css";
import "./styles/platform.css";
import "./styles/motion.css";

// 最先装守卫：从启动页开始，整个应用都不允许出现网页原生右键菜单。
// 需要右键的地方仍由 React 自己的自定义菜单接管。
installContextMenuGuard(window, document);

const container = document.getElementById("root");
if (!container) {
  throw new Error("找不到挂载节点 #root");
}

/**
 * 启动页（Splash）默认**不出现**。
 *
 * 理由：那几秒"正在准备样式令牌…"的进度是装饰，不是真实加载；真实加载早就在
 * 几十毫秒内结束了，用户看到的只是一块挡住工作区的假界面。要临时看回它：
 * 控制台执行 `localStorage.setItem("strata.splash","1")`，下次启动才会出现，
 * 再 `removeItem` 就恢复默认。代码留着，触发开关关掉。
 */
const SHOW_SPLASH = (() => {
  try {
    return window.localStorage.getItem("strata.splash") === "1";
  } catch {
    return false;
  }
})();

function Boot() {
  const [splash, setSplash] = useState(SHOW_SPLASH);
  return (
    <>
      <App />
      {SHOW_SPLASH && splash && <Splash onDone={() => setSplash(false)} />}
    </>
  );
}

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <Boot />
  </React.StrictMode>,
);
