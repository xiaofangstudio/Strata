import { useCallback, useEffect, useRef, useState } from "react";
import StartPage from "./ui/StartPage";
import EditorShell from "./ui/EditorShell";
import BootScreen from "./ui/components/BootScreen";
import DropletRunner from "./ui/components/DropletRunner";
import { loadScriptEvents } from "./ui/components/AutomationDialogs";
import { useTheme } from "./stores/theme";
import { loadAppInfo, type AppInfo } from "./core/appInfo";
import { applyEntry, captureDoc, History } from "./core/history";
import { zh, useLang, resolveLang } from "./i18n";
import { currentPrefs, usePrefs, UI_FONT_STACKS } from "./stores/prefs";
import { docFromBlank, type StrataDoc } from "./core/document";
import { useRecentFiles } from "./stores/recent";
import { openFileToDoc } from "./engine/openFile";
import { readFileBytes } from "./engine/image";
import {
  clearRecoverySessions,
  listRecoverySessions,
  readRecoverySession,
  writeRecoverySession,
  type SessionSummary,
} from "./engine/sessionRecovery";
import {
  parseRecipe,
  RECIPE_EXTENSION,
  runRecipeDocOps,
  type Recipe,
} from "./core/recipe";
import { extOf } from "./engine/image";
import {
  onExternalOpen,
  readLaunchIntent,
  type LaunchIntent,
} from "./core/launch";
import {
  fetchLatestRelease,
  isNewerVersion,
  markChecked,
  shouldAutoCheck,
  type UpdateInfo,
} from "./core/updateCheck";
import { APP_VERSION } from "./core/appVersion";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask } from "@tauri-apps/plugin-dialog";

/** 把 #rrggbb 解析成 0–255 的 RGB（磨砂色传给 Tauri Acrylic 用）。 */
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 61, g: 107, b: 255 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * 应用根组件。
 *
 * 启动先判意图（见 core/launch.ts）：带文件启动的直接进编辑壳，
 * 主动打开软件的才进开始页面。判定出结果之前只显示启动占位，
 * 不让欢迎页抢在前面一闪。
 *
 * 文档以多标签页并存，每一份各带一套撤销栈（History），互不干扰。
 * 全部文档关闭后回到开始页面 —— 程序不退出。
 */
export default function App() {
  const { skin, setTheme } = useTheme();
  const [docs, setDocs] = useState<StrataDoc[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** 撤销栈状态变更的计数器：History 是可变对象，靠它触发重渲染 */
  const [revision, setRevision] = useState(0);
  /**
   * 本次启动的意图。null 表示「还没判出来」，此时不渲染欢迎页。
   * 判定失败一律降级为 home —— 最多是让用户自己点，不能卡在空白屏。
   */
  const [launch, setLaunch] = useState<LaunchIntent | null>(null);
  /** 正在打开的文件路径（带文件启动时的进度提示）。 */
  const [bootPath, setBootPath] = useState<string | null>(null);
  /** 带文件启动但没打开成功时的原因。 */
  const [bootError, setBootError] = useState<string | null>(null);
  /** 启动时扫描仓库：有新版本就横幅提示（同一版本关掉后不再打扰） */
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState("");
  /**
   * 欢迎窗：启动时盖在工程页上的一张小卡片，不再单独占一整页。
   * true 就在编辑器上浮一层；用户点「×」或完成新建 / 打开即收起。
   */
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  /** 启动时先落下的那张空白草稿（有真实文件打开时会被替换掉）。 */
  const scratchRef = useRef<string | null>(null);
  const [updatePos, setUpdatePos] = useState<{ x: number; y: number } | null>(null);
  const updateDragRef = useRef<{ sx: number; sy: number; x: number; y: number; w: number; h: number } | null>(null);
  const bannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!shouldAutoCheck()) return;
    let alive = true;
    void (async () => {
      const info = await fetchLatestRelease();
      markChecked();
      if (alive && info && isNewerVersion(info.version, APP_VERSION)) {
        setUpdateInfo(info);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  /** 已装载的 Droplet 配方（双击 .strata-droplet 触发）。 */
  const [droplet, setDroplet] = useState<Recipe | null>(null);
  /** 原生解码提示：CR3 只取到内嵌预览、显影失败降级等，必须让用户看见。 */
  const [decodeNotice, setDecodeNotice] = useState<string | null>(null);
  /** 崩溃恢复稿：只在启动时探测一次，用户明确忽略或恢复后才消失。 */
  const [recovery, setRecovery] = useState<SessionSummary[]>([]);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const { push } = useRecentFiles();
  const stacks = useRef(new Map<string, History>());
  const activeRef = useRef<string | null>(null);
  const docsRef = useRef<StrataDoc[]>([]);
  activeRef.current = activeId;
  docsRef.current = docs;

  // 订阅界面语言：变化后整棵树重渲染，并从 zh 代理读到新语言。
  const lang = useLang();
  useEffect(() => {
    const code = resolveLang(lang);
    document.documentElement.dataset.lang = code;
    document.documentElement.lang = code;
  }, [lang]);

  // 订阅个性化偏好：背景图 / 磨砂 / 字体 / 缩放。
  const prefs = usePrefs();

  // 把个性化偏好写进 :root 的属性与 CSS 变量，CSS 侧据此切换外观。
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.globalFrost = prefs.globalFrost ? "on" : "off";
    root.dataset.windowFrost = prefs.windowFrost ? "on" : "off";
    root.dataset.motion = prefs.motion;
    root.dataset.glow = prefs.hoverGlow ? "on" : "off";
    root.dataset.density = prefs.density;
    // 平台标记：Mac 顶栏融合系统标题栏、Linux 玻璃降级、触控板手势系数都读它。
    const ua = navigator.userAgent;
    root.dataset.os = /Macintosh|Mac OS X/.test(ua)
      ? "macos"
      : /Linux/.test(ua) && !/Android/.test(ua)
        ? "linux"
        : "windows";
    root.style.setProperty("--frost-color", prefs.frostColor || "#e8edf5");
    root.style.setProperty("--app-bg-frost", String(prefs.bgFrost));
    root.style.setProperty("--ui-scale", String(prefs.uiScale / 100));
    const stack = UI_FONT_STACKS[prefs.uiFont ?? ""] ?? UI_FONT_STACKS[""];
    root.style.setProperty("--ui-font", stack);

    // 真毛玻璃：玻璃卡几乎无色，选色只留 0.08–0.14 的极淡均匀 tint。
    // pastel 把高饱和色混白，避免整卡被染成一块彩色（保留「整卡淡淡那个颜色」）。
    const c = hexToRgb(prefs.frostColor || "#e8edf5");
    const pastel = (n: number) => Math.round(n * 0.35 + 255 * 0.65);
    root.style.setProperty(
      "--glass-tint-rgb",
      `${pastel(c.r)}, ${pastel(c.g)}, ${pastel(c.b)}`,
    );
    // 把控件值映射到真玻璃观感（默认 18→0.10 tint、22→28px、165→180%），
    // 控件仍全程可调；卡片与 .glass-preview 共用这组变量，所见即所得。
    const tintAlpha = 0.08 + ((prefs.glassAlpha - 10) / 35) * 0.06;
    root.style.setProperty("--glass-alpha", tintAlpha.toFixed(3));
    root.style.setProperty("--glass-blur", `${prefs.glassBlur + 6}px`);
    root.style.setProperty("--glass-sat", `${prefs.glassSat + 15}%`);
    root.style.setProperty("--glass-sheen", String(prefs.glassSheen / 100));
  }, [
    prefs.globalFrost,
    prefs.windowFrost,
    prefs.hoverGlow,
    prefs.frostColor,
    prefs.bgFrost,
    prefs.uiFont,
    prefs.uiScale,
    prefs.glassAlpha,
    prefs.glassBlur,
    prefs.glassSat,
    prefs.glassSheen,
    prefs.motion,
    prefs.density,
  ]);

  // 背景图需要 Tauri 的 convertFileSrc；浏览器里拿不到就退化成无背景图。
  useEffect(() => {
    const root = document.documentElement;
    if (!prefs.bgImage) {
      root.style.setProperty("--app-bg-image", "none");
      return;
    }
    let alive = true;
    import("@tauri-apps/api/core")
      .then(({ convertFileSrc }) => {
        if (!alive) return;
        try {
          root.style.setProperty("--app-bg-image", `url("${convertFileSrc(prefs.bgImage!)}")`);
        } catch {
          root.style.setProperty("--app-bg-image", "none");
        }
      })
      .catch(() => {
        if (alive) root.style.setProperty("--app-bg-image", "none");
      });
    return () => {
      alive = false;
    };
  }, [prefs.bgImage]);

  // 窗口磨砂：系统级 vibrancy，三平台各走各的真实实现，不做「点了没反应」的假功能。
  //   Windows —— 走 Rust 命令 window_frost_acrylic：直接调系统 Acrylic 并把失败
  //              **真返回**。不能用 Tauri 的 setEffects：它内部丢弃 apply_acrylic
  //              的 Result 一律返回 Ok，且只认 effects 数组第一个（写 Mica 兜底无效）。
  //   macOS   —— NSVisualEffectView：UnderWindowBackground 透出桌面壁纸；
  //              state / radius 是 macOS 专属参数（@tauri-apps/api/window.d.ts）。
  //   Linux   —— 官方明确标注 Unsupported：不调用 API，直接降级并给出可见提示。
  //  非 Tauri（浏览器 dev）—— 同样降级。
  useEffect(() => {
    const root = document.documentElement;
    let cancelled = false;
    // 每轮重新判定：先清掉上一轮的降级标记，成功就不再提示。
    root.removeAttribute("data-window-frost-fallback");

    const fallback = (reason: string) => {
      if (!prefs.windowFrost || cancelled) return;
      root.dataset.windowFrostFallback = "on";
      console.info(`[Strata] 窗口磨砂不可用：${reason}，已降级`);
    };

    if (!("__TAURI_INTERNALS__" in window)) {
      fallback("非 Tauri 窗口环境，没有系统窗口效果");
      return;
    }
    // data-os 由上面的偏好 effect 写入（同一轮渲染里先行执行）。
    const os = root.dataset.os;
    if (os === "linux") {
      fallback("Linux 不支持系统级窗口效果");
      return;
    }

    (async () => {
      try {
        if (os === "macos") {
          const { getCurrentWindow, Effect, EffectState } =
            await import("@tauri-apps/api/window");
          const win = getCurrentWindow();
          if (!prefs.windowFrost) {
            await win.clearEffects();
          } else {
            await win.setEffects({
              effects: [Effect.UnderWindowBackground],
              state: EffectState.FollowsWindowActiveState,
              radius: 18,
            });
          }
        } else {
          const { invoke } = await import("@tauri-apps/api/core");
          const c = hexToRgb(prefs.frostColor || "#e8edf5");
          await invoke("window_frost_acrylic", {
            enabled: prefs.windowFrost,
            color: [c.r, c.g, c.b],
          });
        }
        if (cancelled) return;
        console.info(
          os === "macos"
            ? "[Strata] 窗口磨砂（NSVisualEffectView / UnderWindowBackground）已请求"
            : prefs.windowFrost
              ? "[Strata] 窗口磨砂（系统 Acrylic）已应用"
              : "[Strata] 窗口磨砂（系统 Acrylic）已清除",
        );
      } catch (err) {
        if (cancelled) return;
        // 失败不能静默：写降级标记，personal.css 据此浮出一条可见提示。
        if (prefs.windowFrost) root.dataset.windowFrostFallback = "on";
        console.info("[Strata] 窗口磨砂设置失败：", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prefs.windowFrost, prefs.frostColor]);

  /*
   * 开窗自适应。
   *
   * 为什么需要：配置里写死 1440×900，在 1080p + 150% 缩放的机器上，
   * 逻辑桌面只有 ~1067×667，窗口比桌面还宽还高，底边状态栏（内存、尺寸）
   * 直接被顶到屏幕外 —— 用户看到的"数值没变"其实就是没看见。
   * screen.avail* 给的是逻辑像素，正好和 Tauri 的 LogicalSize 对齐：
   * 先夹一遍尺寸，再把最小尺寸降到 860×520，小屏也能完整看到窗口。
   */
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let cancelled = false;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        if (cancelled) return;
        // 尺寸换算（显示器逻辑尺寸 / DPI 缩放 / 任务栏余量）全在 Rust 侧做，
        // 前端只负责在界面加载完之后戳一下。
        await invoke("fit_window_to_screen");
      } catch {
        /* 环境不支持：保持配置里的尺寸，不影响使用 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 沉浸光效：光标进入光效宿主时，把相对坐标写进 --mx/--my（rAF 合帧，光斑跟随不抖）。
  useEffect(() => {
    if (!prefs.hoverGlow) return;
    const SEL =
      ".toolrail .tool-btn, .menubar > button, .dock-panel, .pref-sec, .modal, .optbar-pop, .menu-pop";
    let raf = 0;
    let lx = 0;
    let ly = 0;
    let target: HTMLElement | null = null;
    const flush = () => {
      raf = 0;
      if (!target) return;
      const r = target.getBoundingClientRect();
      target.style.setProperty("--mx", `${lx - r.left}px`);
      target.style.setProperty("--my", `${ly - r.top}px`);
    };
    const onMove = (e: PointerEvent) => {
      lx = e.clientX;
      ly = e.clientY;
      const el = (e.target as Element | null)?.closest?.(SEL);
      target = el instanceof HTMLElement ? el : null;
      if (target && !raf) raf = requestAnimationFrame(flush);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [prefs.hoverGlow]);

  // 解码警告来自 Rust 侧的 source/warning，欢迎页 / 双击启动 / 编辑器内打开
  // 三条链路都会经过 loadImage，用全局事件统一兜住，不依赖某一条路径去消费。
  useEffect(() => {
    const onWarn = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) setDecodeNotice(detail);
    };
    window.addEventListener("strata:decode-warning", onWarn);
    return () => window.removeEventListener("strata:decode-warning", onWarn);
  }, []);

  useEffect(() => {
    if (!decodeNotice) return;
    const t = window.setTimeout(() => setDecodeNotice(null), 8000);
    return () => window.clearTimeout(t);
  }, [decodeNotice]);

  useEffect(() => {
    let alive = true;
    loadAppInfo().then((it) => {
      if (alive) setInfo(it);
    });
    return () => {
      alive = false;
    };
  }, []);

  /** 打开一份新文档：挂上它自己的撤销栈，并置为当前标签页。 */
  const openDoc = useCallback((doc: StrataDoc) => {
    // 脚本事件管理器：打开 / 新建事件上挂了配方就先执行。
    // 这是全应用唯一的文档入口漏斗，覆盖启动参数、拖入、最近文件等所有来路。
    let final = doc;
    try {
      const events = loadScriptEvents();
      const recipe = doc.sourcePath ? events.open : events.new;
      if (recipe) final = runRecipeDocOps(doc, recipe).doc;
    } catch {
      /* 事件配方失败不能拦住正常打开 */
    }
    const stack = new History(currentPrefs().historyLimit);
    stack.reset(captureDoc(final, zh.editor.open));
    stacks.current.set(final.id, stack);

    // 欢迎窗的空白草稿让位：整个会话只有它一张、而且一个像素都没改过，
    // 就直接换成用户真正要打开的这份，别在标签栏里留一个多余的空壳。
    const scratch = scratchRef.current;
    const onlyScratch =
      scratch !== null &&
      scratch !== final.id &&
      docsRef.current.length === 1 &&
      docsRef.current[0]?.id === scratch &&
      !docsRef.current[0]?.dirty;
    if (onlyScratch) {
      stacks.current.delete(scratch);
      scratchRef.current = null;
      setDocs([final]);
      setActiveId(final.id);
      setRevision((n) => n + 1);
      return;
    }

    setDocs((prev) => [...prev, final]);
    setActiveId(final.id);
    setRevision((n) => n + 1);
  }, []);

  /**
   * 启动即把工程页立起来（2026-12-10）。
   *
   * 以前开机先来一整屏「开始页」，要等用户点「创建画布」才进编辑器；
   * 现在反过来：先落一张 1920×1080 的空白草稿，工具栏、面板、菜单全部就位，
   * 欢迎窗只作为一张浮在工程页上的小卡片出现。带文件启动时这张草稿会被
   * 真实文档替换（见 openDoc 里的 scratch 让位逻辑），不会留下空标签。
   */
  useEffect(() => {
    if (scratchRef.current) return;
    const blank = docFromBlank(1920, 1080, "未命名-1", "white", 72);
    scratchRef.current = blank.id;
    openDoc(blank);
    setWelcomeOpen(true);
  }, [openDoc]);

  // 启动探测：恢复稿只在应用私有目录，不读用户工程目录。
  useEffect(() => {
    let alive = true;
    void listRecoverySessions().then((items) => {
      if (alive) setRecovery(items);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 自动恢复稿：每 20 秒最多写一份当前文档。编码 + IPC 都是异步，不挡绘画；
  // 失败静默（磁盘满 / 权限问题不该弹窗打断创作），下一轮再试。
  useEffect(() => {
    const timer = window.setInterval(() => {
      const id = activeRef.current;
      const d = id ? docsRef.current.find((x) => x.id === id) : null;
      if (!d || !d.dirty) return;
      // 绘画 / 拖动 / 调滑块时不做编码，免得后台序列化抢主线程造成顿挫。
      if (document.body.classList.contains("is-interacting")) return;
      if (document.body.classList.contains("is-tuning")) return;
      void writeRecoverySession(d);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const restoreLatest = useCallback(async () => {
    const latest = recovery[0];
    if (!latest || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const doc = await readRecoverySession(latest.key);
      if (doc) {
        openDoc(doc);
        setRecovery([]);
      }
    } finally {
      setRecoveryBusy(false);
    }
  }, [recovery, recoveryBusy, openDoc]);

  const ignoreRecovery = useCallback(async () => {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      await clearRecoverySessions();
      setRecovery([]);
    } finally {
      setRecoveryBusy(false);
    }
  }, [recoveryBusy]);

  /** 打开一个本地文件并进编辑器。开始页面与启动流程共用这一条通路。 */
  const handleOpenPath = useCallback(
    async (path: string) => {
      // Droplet 配方文件：不是文档，装载成批处理模式
      if (extOf(path) === RECIPE_EXTENSION) {
        try {
          const bytes = await readFileBytes(path);
          const recipe = parseRecipe(new TextDecoder().decode(bytes));
          if (!recipe) {
            setBootError(`${zh.error.openFailed}：这不是一份合法的 Strata Droplet 配方`);
            return;
          }
          setDroplet(recipe);
        } catch (e) {
          setBootError(`${zh.error.openFailed}：${e instanceof Error ? e.message : String(e)}`);
        }
        return;
      }
      setBootPath(path);
      try {
        const opened = await openFileToDoc(path);
        push(path, {
          thumb: opened.thumb,
          mtime: opened.mtime,
          size: opened.size,
        });
        openDoc(opened.doc);
        setWelcomeOpen(false);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        setBootError(`${zh.error.openFailed}：${why}`);
      } finally {
        setBootPath(null);
      }
    },
    [openDoc, push],
  );

  /**
   * 浮动窗口交接：主窗口把文档塞进 localStorage，新窗口用 `?float=<key>` 取回。
   *
   * 为什么用 localStorage 而不是 URL 参数：工程可能有几 MB，
   * 塞进 URL 会被长度限制截断；localStorage 容量够，且同源共享。
   */
  const takeFloatDoc = useCallback(
    async (key: string) => {
      try {
        const raw = localStorage.getItem(`strata.floatdoc.${key}`);
        if (!raw) {
          setLaunch({ kind: "home" });
          return;
        }
        localStorage.removeItem(`strata.floatdoc.${key}`);
        const bin = atob(raw);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const { decodeProject } = await import("./engine/project");
        openDoc(await decodeProject(bytes));
        setWelcomeOpen(false);
      } catch {
        /* 交接失败就当普通启动：回到欢迎页，而不是停在占位屏 */
        setLaunch({ kind: "home" });
      }
    },
    [openDoc],
  );

  // 启动意图判定：必须在第一帧界面出来之前跑完，
  // 否则「双击图片打开」会先闪一下欢迎页，看着就像没打开。
  useEffect(() => {
    let alive = true;
    void (async () => {
      const intent = await readLaunchIntent();
      if (!alive) return;
      setLaunch(intent);
      if (intent.kind === "file") {
        await handleOpenPath(intent.path);
      } else if (intent.kind === "float") {
        await takeFloatDoc(intent.key);
      }
    })();
    return () => {
      alive = false;
    };
  }, [handleOpenPath, takeFloatDoc]);

  // 单实例转发：Strata 已经在跑时再双击一张图，内核把路径转给本窗口，
  // 这里接着打开，不再新起一个进程。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void onExternalOpen((p) => {
      void handleOpenPath(p);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleOpenPath]);

  /** 关闭某份文档；关掉的是当前页时，焦点落到剩下的最后一份。 */
  const closeDoc = useCallback((id: string) => {
    const closing = docsRef.current.find((d) => d.id === id);
    const perform = () => {
      stacks.current.delete(id);
      const next = docsRef.current.filter((d) => d.id !== id);
      // 最后一份也关掉：补一张空白草稿并浮出欢迎窗，工程页始终不塌。
      if (next.length === 0) {
        const blank = docFromBlank(1920, 1080, "未命名-1", "white", 72);
        const stack = new History(currentPrefs().historyLimit);
        stack.reset(captureDoc(blank, zh.editor.open));
        stacks.current.set(blank.id, stack);
        scratchRef.current = blank.id;
        setDocs([blank]);
        setActiveId(blank.id);
        setRevision((n) => n + 1);
        setWelcomeOpen(true);
        return;
      }
      setDocs(next);
      if (activeRef.current === id) {
        setActiveId(next[next.length - 1].id);
      }
      setRevision((n) => n + 1);
    };
    if (closing?.dirty && currentPrefs().confirmClose) {
      void ask(`「${closing.name}」有未保存的改动，确定关闭吗？`, {
        title: "Strata",
        kind: "warning",
      })
        .then((ok) => {
          if (ok) perform();
        })
        .catch(() => perform());
      return;
    }
    perform();
  }, []);

  const selectDoc = useCallback((id: string) => setActiveId(id), []);

  /**
   * 关掉全部文档。
   *
   * 2026-12-10 起工程页是常驻的：清空标签之后立刻补一张空白草稿，
   * 把欢迎窗浮上来 —— 不再退回「开始页独占一整屏」的老形态。
   */
  const closeAll = useCallback(() => {
    const perform = () => {
      stacks.current.clear();
      const blank = docFromBlank(1920, 1080, "未命名-1", "white", 72);
      const stack = new History(currentPrefs().historyLimit);
      stack.reset(captureDoc(blank, zh.editor.open));
      stacks.current.set(blank.id, stack);
      scratchRef.current = blank.id;
      setDocs([blank]);
      setActiveId(blank.id);
      setRevision((n) => n + 1);
      setWelcomeOpen(true);
    };
    const dirtyCount = docsRef.current.filter((d) => d.dirty).length;
    if (dirtyCount > 0 && currentPrefs().confirmClose) {
      void ask(`有 ${dirtyCount} 份文档还没保存，确定全部关闭吗？`, {
        title: "Strata",
        kind: "warning",
      })
        .then((ok) => {
          if (ok) perform();
        })
        .catch(() => perform());
      return;
    }
    perform();
  }, []);

  /** 关闭最后一份文档时同样补一张空白草稿，工程页不塌回全屏欢迎页。 */

  /** 清理某份文档的历史记录（编辑 > 清理 > 历史记录）。当前状态成为新的起点。 */
  const clearHistory = useCallback((id: string) => {
    const stack = stacks.current.get(id);
    const d = docsRef.current.find((x) => x.id === id);
    if (stack && d) stack.reset(captureDoc(d, "清理历史记录"));
    setRevision((n) => n + 1);
  }, []);

  /** 落一步可撤销的改动：先入栈，再更新文档。 */
  const commit = useCallback((next: StrataDoc, label: string) => {
    const prev = docsRef.current.find((d) => d.id === next.id);
    // 图层数组没换 = 这一步没动像素（选区 / 参考线 / 切片 / 注释 / 激活层）。
    // 这种步骤不必复制整份 4K 画布，历史里只存选区与元信息。
    const layersUnchanged = !!prev && prev.layers === next.layers;
    stacks.current.get(next.id)?.commit(captureDoc(next, label, layersUnchanged));
    setDocs((prevDocs) => prevDocs.map((d) => (d.id === next.id ? next : d)));
    setRevision((n) => n + 1);
  }, []);

  /** 只改画面、不入栈（拖滑杆、切选中这类即时预览）。 */
  /**
   * "正在拖滑块"的全局标记。
   *
   * 弹窗里的参数滑块一按下，就把 body 标成 is-tuning ——
   * CSS 那边据此撤掉模态遮罩的虚化与压暗，让用户能一边拖一边看画面在变。
   * 用事件委托挂一次，不必给每个滑块加监听。
   */
  useEffect(() => {
    const mark = (on: boolean) => document.body.classList.toggle("is-tuning", on);
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('.rng-box, input[type="range"]')) mark(true);
    };
    const up = () => {
      mark(false);
      // 选项栏滑杆拖动期间画笔参数只存在 ref 上，松手统一提交一次。
      window.dispatchEvent(new Event("strata:tuning-commit"));
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      mark(false);
    };
  }, []);

  const preview = useCallback((next: StrataDoc) => {
    setDocs((prev) => prev.map((d) => (d.id === next.id ? next : d)));
  }, []);

  const step = useCallback((dir: "undo" | "redo") => {
    const id = activeRef.current;
    if (!id) return;
    const stack = stacks.current.get(id);
    const entry = dir === "undo" ? stack?.undo() : stack?.redo();
    if (!entry) return;
    setDocs((prev) => prev.map((d) => (d.id === id ? applyEntry(d, entry) : d)));
    setRevision((n) => n + 1);
  }, []);

  const undo = useCallback(() => step("undo"), [step]);
  const redo = useCallback(() => step("redo"), [step]);

  /**
   * 历史面板点某一步：不认方向，只认落点。
   * 越界或点的是当前这一步，jumpTo 返回 null，这里直接跳过，不做无谓重绘。
   */
  const jumpHistory = useCallback((index: number) => {
    const id = activeRef.current;
    if (!id) return;
    const entry = stacks.current.get(id)?.jumpTo(index);
    if (!entry) return;
    setDocs((prev) => prev.map((d) => (d.id === id ? applyEntry(d, entry) : d)));
    setRevision((n) => n + 1);
  }, []);

  /**
   * 只读地取「某个历史步骤的文档状态」，不移动撤销游标。
   * 编辑 > 渐隐 需要拿上一步当混合底图，所以必须有这条只读通道。
   */
  const peekHistory = useCallback((index: number): StrataDoc | null => {
    const id = activeRef.current;
    if (!id) return null;
    const base = docsRef.current.find((d) => d.id === id);
    const entry = stacks.current.get(id)?.peek(index);
    if (!base || !entry) return null;
    return applyEntry(base, entry);
  }, []);

  const doc = activeId === null ? null : docs.find((d) => d.id === activeId) ?? null;

  const recoveryBanner = recovery.length > 0 && (
    <div className="recovery-banner" role="status">
      <div className="recovery-banner__text">
        <b>{zh.recovery.title}</b>
        <span>{zh.recovery.hint}</span>
      </div>
      <button
        type="button"
        className="btn-primary btn-sm"
        disabled={recoveryBusy}
        onClick={() => void restoreLatest()}
      >
        {zh.recovery.restore}
      </button>
      <button
        type="button"
        className="btn-ghost btn-sm"
        disabled={recoveryBusy}
        onClick={() => void ignoreRecovery()}
      >
        {zh.recovery.ignore}
      </button>
    </div>
  );

  // 固定背景层：基色 + 背景图 + 磨砂，始终铺底；上方内容透明处即可透出。
  // 顺带承载全局解码提示（独立于任何页面，所有启动分支都能看到）。
  const bgLayer = (
    <>
      <div className="app-bg" aria-hidden="true">
        <div className="app-bg-img" />
      </div>
      {decodeNotice && (
        <div className="decode-notice" role="status">
          <span className="decode-notice__dot" aria-hidden="true" />
          <span>{decodeNotice}</span>
          <button
            type="button"
            className="decode-notice__x"
            aria-label="关闭提示"
            onClick={() => setDecodeNotice(null)}
          >
            ×
          </button>
        </div>
      )}
    </>
  );

  const updateBanner =
    updateInfo && updateDismissed !== updateInfo.version ? (
      <div
        ref={bannerRef}
        className="update-banner"
        role="status"
        style={updatePos ? { left: updatePos.x, top: updatePos.y, transform: "none" } : undefined}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          const r = bannerRef.current?.getBoundingClientRect();
          if (!r) return;
          updateDragRef.current = {
            sx: e.clientX,
            sy: e.clientY,
            x: r.left,
            y: r.top,
            w: r.width,
            h: r.height,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = updateDragRef.current;
          if (!d) return;
          const x = Math.max(0, Math.min(window.innerWidth - d.w, d.x + e.clientX - d.sx));
          const y = Math.max(0, Math.min(window.innerHeight - d.h, d.y + e.clientY - d.sy));
          setUpdatePos({ x, y });
        }}
        onPointerUp={() => {
          updateDragRef.current = null;
        }}
        onPointerCancel={() => {
          updateDragRef.current = null;
        }}
      >
        <span className="update-banner-text">
          {zh.dialog.updateAvailable.replace("{version}", updateInfo.version)}
        </span>
        <button
          type="button"
          className="update-banner-btn"
          onClick={() => {
            openUrl(updateInfo.url).catch(() => window.open(updateInfo.url, "_blank"));
          }}
        >
          {zh.dialog.updateOpen}
        </button>
        <button
          type="button"
          className="update-banner-close"
          aria-label={zh.dialog.close}
          onClick={() => setUpdateDismissed(updateInfo.version)}
        >
          ×
        </button>
      </div>
    ) : null;

  if (doc) {
    const stack = stacks.current.get(doc.id);
    return (
      <>
        {bgLayer}
        {recoveryBanner}
        {updateBanner}
        <EditorShell
          docs={docs}
          doc={doc}
          info={info}
          themeSkin={skin}
          onSetThemeId={setTheme}
          onSelectDoc={selectDoc}
          onCloseDoc={closeDoc}
          onCloseAll={closeAll}
          onClearHistory={clearHistory}
          onOpenDoc={openDoc}
          onCommit={commit}
          onPreview={preview}
          onUndo={undo}
          onRedo={redo}
          canUndo={Boolean(stack?.canUndo)}
          canRedo={Boolean(stack?.canRedo)}
          historyLabels={stack ? stack.labels() : []}
          historyIndex={stack ? stack.index : -1}
          onHistoryJump={jumpHistory}
          onPeekHistory={peekHistory}
          revision={revision}
          historyBytes={stack ? stack.bytes : 0}
        />
        {/* 欢迎窗：浮在工程页上的一张小卡片，不占页、不可拖动 */}
        {welcomeOpen && (
          <StartPage
            overlay
            info={info}
            onOpenDoc={(next) => {
              setWelcomeOpen(false);
              openDoc(next);
            }}
            onClose={() => setWelcomeOpen(false)}
          />
        )}
      </>
    );
  }

  // 带文件启动但没打开成：说清楚原因，并给一条回欢迎页的路。
  if (bootError) {
    return (
      <>
        {bgLayer}
        {updateBanner}
        <BootScreen
          error={bootError}
          path={launch?.kind === "file" ? launch.path : null}
          onBack={() => {
            setBootError(null);
            setLaunch({ kind: "home" });
          }}
        />
      </>
    );
  }

  // 正在打开（带文件启动 / 单实例转发）：只显示一行进度，不再铺满整屏假界面。
  if (bootPath) {
    return (
      <>
        {bgLayer}
        <span className="boot-toast">{`${zh.launch.opening}：${bootPath}`}</span>
      </>
    );
  }
  // 还在判启动意图：给一片干净底色，等下一帧直接进工程页（不放加载动画）。
  if (launch === null) return <>{bgLayer}</>;

  // Droplet 已装载：进入批处理界面，关掉即卸下配方回到普通启动。
  if (droplet) {
    return (
      <>
        {bgLayer}
        <DropletRunner
          recipe={droplet}
          onClose={() => {
            setDroplet(null);
            setLaunch({ kind: "home" });
          }}
        />
      </>
    );
  }

  return (
    <>
      {bgLayer}
      {recoveryBanner}
      <StartPage
        info={info}
        onOpenDoc={openDoc}
      />
    </>
  );
}
